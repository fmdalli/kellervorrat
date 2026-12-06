// Fachlogik: Artikel anlegen, MHD-Status, Sortierung, Filter, Einkaufsliste.

import { uid, daysUntil, normalize, parseNumber } from './utils.js';

export const CATEGORIES = ['Getränke', 'Konserven', 'Trockenwaren', 'Tiefkühl', 'Sonstiges'];
export const UNITS = ['Stück', 'Packung', 'Flasche', 'Dose', 'Glas', 'Liter', 'kg'];
const PLURAL = { Packung: 'Packungen', Flasche: 'Flaschen', Dose: 'Dosen', Glas: 'Gläser' };

/** "1 Packung", "3 Packungen" */
export function unitLabel(quantity, unit) {
  return quantity === 1 ? unit : (PLURAL[unit] || unit);
}
export const DEFAULT_LOCATIONS = [
  { location: 'Keller', area: 'Regal 1' },
  { location: 'Keller', area: 'Regal 2' },
  { location: 'Keller', area: 'Getränkekisten' },
  { location: 'Keller', area: 'Gefriertruhe' },
];

export const EXPIRY_RED_DAYS = 7;
export const EXPIRY_YELLOW_DAYS = 30;

/** Baut einen vollständigen, bereinigten Artikel aus (Teil-)Daten. */
export function createItem(data = {}) {
  const now = new Date().toISOString();
  const minStock = data.minStock === '' || data.minStock === null || data.minStock === undefined
    ? null
    : Math.max(0, parseNumber(data.minStock, 0));
  return {
    id: data.id || uid(),
    name: String(data.name || '').trim(),
    brand: String(data.brand || '').trim(),
    barcode: String(data.barcode || '').trim(),
    category: CATEGORIES.includes(data.category) ? data.category : 'Sonstiges',
    quantity: Math.max(0, parseNumber(data.quantity, 1)),
    unit: String(data.unit || 'Stück').trim() || 'Stück',
    mhd: /^\d{4}-\d{2}-\d{2}$/.test(data.mhd || '') ? data.mhd : '',
    location: String(data.location || 'Keller').trim() || 'Keller',
    area: String(data.area || '').trim(),
    minStock,
    notes: String(data.notes || '').trim(),
    sample: !!data.sample,
    needsLookup: !!data.needsLookup,
    createdAt: data.createdAt || now,
    updatedAt: now,
  };
}

/**
 * MHD-Status für Farbe und Text.
 * red = abgelaufen oder < 7 Tage, yellow = < 30 Tage, green = länger, none = kein MHD.
 */
export function expiryStatus(item) {
  const days = daysUntil(item.mhd);
  if (days === null) return { level: 'none', days: null, word: 'Ohne Datum', detail: '' };
  if (days < 0) {
    const n = -days;
    return { level: 'red', days, word: 'Abgelaufen', detail: `seit ${n} ${n === 1 ? 'Tag' : 'Tagen'}` };
  }
  if (days === 0) return { level: 'red', days, word: 'Heute aufbrauchen', detail: 'läuft heute ab' };
  if (days < EXPIRY_RED_DAYS) {
    return { level: 'red', days, word: 'Schnell aufbrauchen', detail: days === 1 ? 'noch 1 Tag' : `noch ${days} Tage` };
  }
  if (days < EXPIRY_YELLOW_DAYS) return { level: 'yellow', days, word: 'Bald aufbrauchen', detail: `noch ${days} Tage` };
  return { level: 'green', days, word: 'Noch lange gut', detail: '' };
}

export function isExpiringSoon(item) {
  const { level } = expiryStatus(item);
  return item.quantity > 0 && (level === 'red' || level === 'yellow');
}

export function needsRestock(item) {
  return item.minStock !== null && item.minStock !== undefined && item.minStock > 0
    && item.quantity < item.minStock;
}

export function locationLabel(item) {
  return item.area ? `${item.location} – ${item.area}` : item.location;
}

export function locationKey(item) {
  return `${item.location}\u241F${item.area || ''}`;
}

// --- Sortierung -----------------------------------------------------------------

const collator = new Intl.Collator('de-DE', { sensitivity: 'base', numeric: true });

function byMhd(a, b) {
  // FIFO: frühestes MHD zuerst, Artikel ohne MHD ans Ende, leere Bestände nach hinten.
  if ((a.quantity > 0) !== (b.quantity > 0)) return a.quantity > 0 ? -1 : 1;
  if (a.mhd && !b.mhd) return -1;
  if (!a.mhd && b.mhd) return 1;
  if (a.mhd !== b.mhd) return a.mhd < b.mhd ? -1 : 1;
  return collator.compare(a.name, b.name);
}

export const SORTS = {
  mhd: { label: 'Was zuerst abläuft', fn: byMhd },
  name: { label: 'Nach Name (A bis Z)', fn: (a, b) => collator.compare(a.name, b.name) },
  location: {
    label: 'Nach Ort',
    fn: (a, b) => collator.compare(locationLabel(a), locationLabel(b)) || byMhd(a, b),
  },
  quantity: { label: 'Wenig Vorrat zuerst', fn: (a, b) => a.quantity - b.quantity || byMhd(a, b) },
  updated: { label: 'Zuletzt geändert', fn: (a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '') },
};

// --- Filter -----------------------------------------------------------------------

/**
 * filters: { search, location (locationKey oder ''), category, quick: 'all'|'expiring'|'restock', sort }
 */
export function applyFilters(items, filters) {
  const q = normalize(filters.search);
  const terms = q ? q.split(/\s+/) : [];
  const result = items.filter((it) => {
    if (filters.location) {
      const [loc, area] = filters.location.split('\u241F');
      if (it.location !== loc) return false;
      if (area && it.area !== area) return false;
    }
    if (filters.category && it.category !== filters.category) return false;
    if (filters.quick === 'expiring' && !isExpiringSoon(it)) return false;
    if (filters.quick === 'restock' && !needsRestock(it)) return false;
    if (terms.length) {
      const hay = normalize([it.name, it.brand, it.category, locationLabel(it), it.notes, it.barcode].join(' '));
      if (!terms.every((t) => hay.includes(t))) return false;
    }
    return true;
  });
  const sort = SORTS[filters.sort] || SORTS.mhd;
  return result.sort(sort.fn);
}

/** Alle bekannten Lagerorte (Standard + aus Artikeln), sortiert. */
export function collectLocations(items, extra = []) {
  const map = new Map();
  for (const l of [...DEFAULT_LOCATIONS, ...extra, ...items]) {
    if (!l.location) continue;
    map.set(locationKey(l), { location: l.location, area: l.area || '' });
  }
  return [...map.values()].sort((a, b) => collator.compare(locationLabel(a), locationLabel(b)));
}

// --- Dashboard & Einkaufsliste ------------------------------------------------------

export function stats(items) {
  return {
    total: items.filter((it) => it.quantity > 0).length,
    expiring: items.filter(isExpiringSoon).length,
    restock: items.filter(needsRestock).length,
  };
}

/**
 * Einkaufsliste: Artikel unter Mindestbestand, gruppiert nach Name+Einheit,
 * damit mehrere Chargen (unterschiedliches MHD) nicht doppelt auftauchen.
 */
export function shoppingList(items) {
  const groups = new Map();
  for (const it of items) {
    if (it.minStock === null || it.minStock === undefined || it.minStock <= 0) continue;
    const key = `${normalize(it.name)}|${it.unit}`;
    const g = groups.get(key) || { key, name: it.name, unit: it.unit, category: it.category, quantity: 0, minStock: 0, items: [] };
    g.quantity += it.quantity;
    g.minStock = Math.max(g.minStock, it.minStock);
    g.items.push(it);
    groups.set(key, g);
  }
  return [...groups.values()]
    .filter((g) => g.quantity < g.minStock)
    .map((g) => ({ ...g, missing: Math.ceil((g.minStock - g.quantity) * 100) / 100 }))
    .sort((a, b) => collator.compare(a.category, b.category) || collator.compare(a.name, b.name));
}
