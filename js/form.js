// Eingabemaske: wenige große Felder (Was? Wie viele? Haltbar bis?),
// alles Weitere klappt unter „Weitere Angaben“ auf.

import { $, openDialog, closeDialog } from './ui.js';
import { CATEGORIES, UNITS, createItem, expiryStatus } from './items.js';
import { escapeHtml, formatDate, formatNumber, parseNumber, toISODate } from './utils.js';

const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

const dlg = () => $('#itemDialog');
const form = () => $('#itemForm');
const el = () => form().elements;

let current = null; // bearbeiteter Artikel oder null bei Neuanlage
let extra = {};     // Zusatzangaben bei Neuanlage (z. B. später erkennen)
let handlers = { onSave: null, onDelete: null, onScan: null };

export function initForm({ onSave, onDelete, onScan }) {
  handlers = { onSave, onDelete, onScan };
  const f = form();
  const e = el();

  e.category.innerHTML = CATEGORIES.map((c) => `<option>${escapeHtml(c)}</option>`).join('');
  e.unit.innerHTML = UNITS.map((u) => `<option>${escapeHtml(u)}</option>`).join('');
  buildDatePicker();

  f.addEventListener('click', (ev) => {
    const step = ev.target.closest('[data-step]');
    if (step) {
      const v = parseNumber(e.quantity.value, 0) + Number(step.dataset.step);
      e.quantity.value = formatNumber(Math.max(0, v));
    }
  });

  f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const data = readForm();
    if (!data.name) {
      showError('name', 'Bitte schreiben Sie hier, was es ist.');
      e.name.focus();
      return;
    }
    const before = current;
    const item = createItem({ ...(current || {}), ...extra, ...data, sample: false });
    closeDialog(dlg());
    await handlers.onSave(item, before);
  });

  e.name.addEventListener('input', () => showError('name', ''));
  ['mhdDay', 'mhdMonth', 'mhdYear'].forEach((n) => e[n].addEventListener('change', updateDatePreview));
  $('#btnNoDate').addEventListener('click', () => setDate(''));

  $('#btnDelete').addEventListener('click', async () => {
    if (!current) return;
    const item = current;
    closeDialog(dlg());
    await handlers.onDelete(item);
  });

  $('#btnFormScan').addEventListener('click', () => handlers.onScan());
}

// --- Großer Datumswähler (Tag / Monat / Jahr) ------------------------------------------

function buildDatePicker() {
  const e = el();
  const year = new Date().getFullYear();
  e.mhdDay.innerHTML = '<option value="">–</option>'
    + Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}">${i + 1}.</option>`).join('');
  e.mhdMonth.innerHTML = '<option value="">–</option>'
    + MONTHS.map((m, i) => `<option value="${i + 1}">${m}</option>`).join('');
  e.mhdYear.innerHTML = '<option value="">–</option>'
    + Array.from({ length: 12 }, (_, i) => `<option>${year - 1 + i}</option>`).join('');
}

/** Ohne Tag gilt der letzte Tag des Monats (viele Packungen haben nur Monat/Jahr). */
function readDate() {
  const e = el();
  const m = Number(e.mhdMonth.value);
  const y = Number(e.mhdYear.value);
  if (!m || !y) return '';
  const last = new Date(y, m, 0).getDate();
  const d = Math.min(Number(e.mhdDay.value) || last, last);
  return toISODate(new Date(y, m - 1, d, 12));
}

function setDate(iso) {
  const e = el();
  if (!iso) {
    e.mhdDay.value = ''; e.mhdMonth.value = ''; e.mhdYear.value = '';
  } else {
    const [y, m, d] = iso.split('-').map(Number);
    if (![...e.mhdYear.options].some((o) => o.value === String(y))) {
      e.mhdYear.insertAdjacentHTML('beforeend', `<option>${y}</option>`);
    }
    e.mhdDay.value = String(d); e.mhdMonth.value = String(m); e.mhdYear.value = String(y);
  }
  updateDatePreview();
}

function updateDatePreview() {
  const e = el();
  const iso = readDate();
  const p = $('#datePreview');
  if (!iso) {
    const partial = e.mhdMonth.value || e.mhdYear.value;
    p.textContent = partial ? 'Bitte Monat und Jahr auswählen.' : 'Kein Datum gewählt.';
    p.className = 'date-preview';
    return;
  }
  const exp = expiryStatus({ mhd: iso });
  p.textContent = `${formatDate(iso)}: ${exp.word}${exp.detail ? `, ${exp.detail}` : ''}`;
  p.className = `date-preview status-${exp.level}`;
}

// --- Lesen / Öffnen ---------------------------------------------------------------------

function readForm() {
  const e = el();
  return {
    barcode: e.barcode.value.trim(),
    name: e.name.value.trim(),
    brand: e.brand.value.trim(),
    category: e.category.value,
    quantity: parseNumber(e.quantity.value, 1),
    unit: e.unit.value,
    mhd: readDate(),
    location: e.location.value.trim() || 'Keller',
    area: e.area.value.trim(),
    minStock: e.minStock.value.trim() === '' ? null : parseNumber(e.minStock.value, 0),
    notes: e.notes.value.trim(),
  };
}

function showError(field, msg) {
  const box = form().querySelector(`[data-error-for="${field}"]`);
  if (box) box.textContent = msg;
  el()[field].setAttribute('aria-invalid', msg ? 'true' : 'false');
}

/**
 * Öffnet die Maske.
 * item: vorhandener Artikel (Ändern) oder null (Neu)
 * prefill: Startwerte für neue Artikel (z. B. aus dem Scan)
 * hint: Hinweis oben (HTML, bereits escaped)
 */
export function openItemForm({ item = null, prefill = {}, hint = '', locations = [], title = '' } = {}) {
  current = item;
  extra = item ? {} : { needsLookup: !!prefill.needsLookup };
  const f = form();
  const e = el();
  f.reset();
  showError('name', '');

  const v = item || { quantity: 1, unit: 'Stück', category: 'Sonstiges', location: 'Keller', ...prefill };
  e.barcode.value = v.barcode || '';
  e.name.value = v.name || '';
  e.brand.value = v.brand || '';
  e.category.value = CATEGORIES.includes(v.category) ? v.category : 'Sonstiges';
  e.quantity.value = formatNumber(v.quantity ?? 1);
  if (v.unit && ![...e.unit.options].some((o) => o.value === v.unit)) {
    e.unit.insertAdjacentHTML('beforeend', `<option>${escapeHtml(v.unit)}</option>`);
  }
  e.unit.value = v.unit || 'Stück';
  setDate(v.mhd || '');
  e.location.value = v.location || 'Keller';
  e.area.value = v.area || '';
  e.minStock.value = v.minStock ?? '';
  e.notes.value = v.notes || '';

  const locs = [...new Set(locations.map((l) => l.location))];
  const areas = [...new Set(locations.map((l) => l.area).filter(Boolean))];
  $('#locationList').innerHTML = locs.map((l) => `<option value="${escapeHtml(l)}">`).join('');
  $('#areaList').innerHTML = areas.map((a) => `<option value="${escapeHtml(a)}">`).join('');

  $('#itemDialogTitle').textContent = title || (item ? 'Ändern' : 'Neu hinzufügen');
  $('#btnDelete').hidden = !item;
  $('#moreDetails').open = false;

  const hintEl = $('#productHint');
  hintEl.hidden = !hint;
  hintEl.innerHTML = hint;

  openDialog(dlg());
  dlg().querySelector('.sheet-body').scrollTop = 0;
  // Tastatur nur öffnen, wenn der Name noch fehlt.
  if (!item && !v.name) setTimeout(() => e.name.focus(), 50);
}

/** Strichcode aus dem Scan in die offene Maske übernehmen. */
export function applyScanToForm(barcode, product) {
  const e = el();
  e.barcode.value = barcode;
  if (product) {
    if (!e.name.value) e.name.value = product.name || '';
    if (!e.brand.value) e.brand.value = product.brand || '';
    if (product.category) e.category.value = product.category;
    if (product.unit) e.unit.value = product.unit;
  }
}

export function isFormOpen() {
  return dlg().open;
}
