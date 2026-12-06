// Produktdaten-Abruf über die kostenlose Open Food Facts API.
// Gefundene Produkte werden lokal gemerkt, damit derselbe Barcode
// später auch im Keller ohne Netz erkannt wird.

import * as db from './db.js';
import { parseNumber } from './utils.js';

const API = 'https://world.openfoodfacts.org/api/v2/product/';
const FIELDS = 'product_name,product_name_de,generic_name_de,brands,quantity,categories_tags,image_front_small_url';
const TIMEOUT_MS = 6000;
const CACHE_KEY = 'productCache';

/**
 * Liefert { found, source: 'cache'|'online'|'offline'|'error', product? }.
 * product: { name, brand, category, unit, quantity, imageUrl }
 */
export async function lookupBarcode(barcode, { skipCache = false } = {}) {
  const code = String(barcode).replace(/\D/g, '');
  if (!code) return { found: false, source: 'error' };

  const cache = (await db.getMeta(CACHE_KEY, {})) || {};
  if (!skipCache && cache[code]) return { found: true, source: 'cache', product: cache[code] };

  if (!navigator.onLine) return { found: false, source: 'offline' };

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${API}${encodeURIComponent(code)}.json?fields=${FIELDS}&lc=de`, {
      signal: ctrl.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok && res.status !== 404) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data.status !== 1 || !data.product) return { found: false, source: 'online' };

    const product = mapProduct(data.product);
    cache[code] = { ...product, ...(cache[code] || {}) }; // eigene Angaben haben Vorrang
    await db.setMeta(CACHE_KEY, cache);
    return { found: true, source: 'online', product };
  } catch (err) {
    console.warn('Open Food Facts nicht erreichbar:', err);
    return { found: false, source: err.name === 'AbortError' ? 'offline' : 'error' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Produkt-Gedächtnis: merkt sich zu jedem Strichcode, was gespeichert wurde
 * (Name, Marke, Art, Einheit, Ort, Mindestmenge). Beim nächsten Scan wird
 * damit sofort ausgefüllt, auch ohne Internet.
 */
export async function rememberProduct(barcode, item, placeholder = '') {
  const code = String(barcode || '').replace(/\D/g, '');
  if (!code || !item.name || item.name === placeholder) return;
  const cache = (await db.getMeta(CACHE_KEY, {})) || {};
  cache[code] = {
    ...(cache[code] || {}),
    name: item.name, brand: item.brand, category: item.category, unit: item.unit,
    location: item.location, area: item.area, minStock: item.minStock,
  };
  await db.setMeta(CACHE_KEY, cache);
}

function mapProduct(p) {
  const name = (p.product_name_de || p.product_name || p.generic_name_de || '').trim();
  const brand = (p.brands || '').split(',')[0].trim();
  const { unit } = parsePackageQuantity(p.quantity);
  return {
    name: name || 'Unbekanntes Produkt',
    brand,
    category: mapCategory(p.categories_tags || []),
    unit,
    packageSize: p.quantity || '',
    imageUrl: p.image_front_small_url || '',
  };
}

function mapCategory(tags) {
  const t = tags.join(' ');
  if (/frozen|surgel|tiefk/.test(t)) return 'Tiefkühl';
  if (/beverage|drinks|waters|juices|getr/.test(t)) return 'Getränke';
  if (/canned|konserv|preserved|tomato-sauces|tomato-purees/.test(t)) return 'Konserven';
  if (/pasta|rice|cereals|flour|legumes|dried|breakfast|grains|nudeln|mehl/.test(t)) return 'Trockenwaren';
  return 'Sonstiges';
}

/** "1,5 l" -> Liter, "500 g" -> Packung, "1 kg" -> kg. Menge im Vorrat bleibt 1. */
function parsePackageQuantity(q) {
  const s = String(q || '').toLowerCase();
  const m = s.match(/([\d.,]+)\s*(kg|g|l|cl|ml)\b/);
  if (!m) return { unit: 'Stück' };
  const unit = m[2];
  const val = parseNumber(m[1], 0);
  if (unit === 'kg' && val >= 1) return { unit: 'kg' };
  if (unit === 'l' && val >= 1) return { unit: 'Flasche' };
  if (unit === 'l' || unit === 'cl' || unit === 'ml') return { unit: 'Flasche' };
  return { unit: 'Packung' };
}
