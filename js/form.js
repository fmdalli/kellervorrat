// Eingabemaske zum Anlegen und Bearbeiten eines Artikels.

import { $, openDialog, closeDialog } from './ui.js';
import { CATEGORIES, UNITS, createItem } from './items.js';
import { addMonths, escapeHtml, formatNumber, parseNumber } from './utils.js';

const dlg = () => $('#itemDialog');
const form = () => $('#itemForm');

let current = null; // bearbeiteter Artikel oder null bei Neuanlage
let handlers = { onSave: null, onDelete: null, onScan: null };

export function initForm({ onSave, onDelete, onScan }) {
  handlers = { onSave, onDelete, onScan };
  const f = form();

  f.elements.category.innerHTML = CATEGORIES.map((c) => `<option>${escapeHtml(c)}</option>`).join('');
  f.elements.unit.innerHTML = UNITS.map((u) => `<option>${escapeHtml(u)}</option>`).join('');

  f.addEventListener('click', (e) => {
    const step = e.target.closest('[data-step]');
    if (step) {
      const v = parseNumber(f.elements.quantity.value, 0) + Number(step.dataset.step);
      f.elements.quantity.value = formatNumber(Math.max(0, v));
      return;
    }
    const chip = e.target.closest('[data-mhd]');
    if (chip) {
      const v = chip.dataset.mhd;
      f.elements.mhd.value = v === 'none' ? '' : addMonths(parseInt(v, 10));
    }
  });

  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = readForm();
    if (!data.name) {
      showError('name', 'Bitte einen Namen eingeben.');
      f.elements.name.focus();
      return;
    }
    const item = createItem({ ...(current || {}), ...data });
    await handlers.onSave(item, { isNew: !current });
    closeDialog(dlg());
  });

  f.elements.name.addEventListener('input', () => showError('name', ''));

  $('#btnDelete').addEventListener('click', async () => {
    if (!current) return;
    closeDialog(dlg());
    await handlers.onDelete(current);
  });

  $('#btnFormScan').addEventListener('click', () => handlers.onScan());
}

function readForm() {
  const f = form();
  return {
    barcode: f.elements.barcode.value.trim(),
    name: f.elements.name.value.trim(),
    brand: f.elements.brand.value.trim(),
    category: f.elements.category.value,
    quantity: parseNumber(f.elements.quantity.value, 1),
    unit: f.elements.unit.value,
    mhd: f.elements.mhd.value,
    location: f.elements.location.value.trim() || 'Keller',
    area: f.elements.area.value.trim(),
    minStock: f.elements.minStock.value.trim() === '' ? null : parseNumber(f.elements.minStock.value, 0),
    notes: f.elements.notes.value.trim(),
  };
}

function showError(field, msg) {
  const el = form().querySelector(`[data-error-for="${field}"]`);
  if (el) el.textContent = msg;
  form().elements[field].setAttribute('aria-invalid', msg ? 'true' : 'false');
}

/**
 * Öffnet die Maske.
 * item: vorhandener Artikel (Bearbeiten) oder null (Neu)
 * prefill: Startwerte für neue Artikel (z. B. aus Barcode-Scan)
 * hint: Hinweistext oben (z. B. "Gefunden bei Open Food Facts")
 */
export function openItemForm({ item = null, prefill = {}, hint = '', locations = [] } = {}) {
  current = item;
  const f = form();
  f.reset();
  showError('name', '');

  const v = item || { quantity: 1, unit: 'Stück', category: 'Sonstiges', location: 'Keller', ...prefill };
  f.elements.barcode.value = v.barcode || '';
  f.elements.name.value = v.name || '';
  f.elements.brand.value = v.brand || '';
  f.elements.category.value = CATEGORIES.includes(v.category) ? v.category : 'Sonstiges';
  f.elements.quantity.value = formatNumber(v.quantity ?? 1);
  if (v.unit && ![...f.elements.unit.options].some((o) => o.value === v.unit)) {
    f.elements.unit.insertAdjacentHTML('beforeend', `<option>${escapeHtml(v.unit)}</option>`);
  }
  f.elements.unit.value = v.unit || 'Stück';
  f.elements.mhd.value = v.mhd || '';
  f.elements.location.value = v.location || 'Keller';
  f.elements.area.value = v.area || '';
  f.elements.minStock.value = v.minStock ?? '';
  f.elements.notes.value = v.notes || '';

  // Vorschläge für Lagerort/Bereich
  const locs = [...new Set(locations.map((l) => l.location))];
  const areas = [...new Set(locations.map((l) => l.area).filter(Boolean))];
  $('#locationList').innerHTML = locs.map((l) => `<option value="${escapeHtml(l)}">`).join('');
  $('#areaList').innerHTML = areas.map((a) => `<option value="${escapeHtml(a)}">`).join('');

  $('#itemDialogTitle').textContent = item ? 'Artikel bearbeiten' : 'Neuer Artikel';
  $('#btnDelete').hidden = !item;

  const hintEl = $('#productHint');
  hintEl.hidden = !hint;
  hintEl.innerHTML = hint;

  openDialog(dlg());
  dlg().querySelector('.sheet-body').scrollTop = 0;
  // Fokus auf den Namen nur bei Neuanlage ohne Vorschlag (sonst springt die Tastatur unnötig auf).
  if (!item && !v.name) setTimeout(() => f.elements.name.focus(), 50);
}

/** Barcode nachträglich in die offene Maske übernehmen (Scan aus dem Formular heraus). */
export function applyScanToForm(barcode, product) {
  const f = form();
  f.elements.barcode.value = barcode;
  if (product) {
    if (!f.elements.name.value) f.elements.name.value = product.name || '';
    if (!f.elements.brand.value) f.elements.brand.value = product.brand || '';
    if (product.category) f.elements.category.value = product.category;
    if (product.unit) f.elements.unit.value = product.unit;
  }
}

export function isFormOpen() {
  return dlg().open;
}
