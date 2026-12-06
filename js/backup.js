// Export und Import als JSON oder CSV (Backup, Umzug aufs neue Handy, Excel).

import { createItem } from './items.js';
import { downloadFile, todayISO } from './utils.js';

const CSV_COLUMNS = [
  ['id', 'ID'],
  ['name', 'Name'],
  ['brand', 'Marke'],
  ['barcode', 'Barcode'],
  ['category', 'Kategorie'],
  ['quantity', 'Menge'],
  ['unit', 'Einheit'],
  ['mhd', 'MHD'],
  ['location', 'Lagerort'],
  ['area', 'Bereich'],
  ['minStock', 'Mindestbestand'],
  ['notes', 'Notiz'],
  ['createdAt', 'Angelegt'],
  ['updatedAt', 'Geändert'],
];

export function exportJson(items) {
  const payload = {
    app: 'kellervorrat',
    version: 1,
    exportedAt: new Date().toISOString(),
    items,
  };
  downloadFile(`kellervorrat-${todayISO()}.json`, JSON.stringify(payload, null, 2), 'application/json');
}

export function exportCsv(items) {
  // Semikolon + BOM, damit Excel in Deutschland die Datei direkt richtig öffnet.
  const header = CSV_COLUMNS.map(([, label]) => label).join(';');
  const rows = items.map((it) => CSV_COLUMNS.map(([key]) => csvCell(formatCsvValue(key, it[key]))).join(';'));
  downloadFile(`kellervorrat-${todayISO()}.csv`, '﻿' + [header, ...rows].join('\r\n'), 'text/csv;charset=utf-8');
}

function formatCsvValue(key, value) {
  if (value === null || value === undefined) return '';
  if (key === 'quantity' || key === 'minStock') return String(value).replace('.', ',');
  return String(value);
}

function csvCell(value) {
  return /[;"\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** Liest eine Datei und liefert bereinigte Artikel. Wirft Fehler mit deutscher Meldung. */
export async function importFile(file) {
  const text = (await file.text()).replace(/^﻿/, '');
  const isJson = file.name.toLowerCase().endsWith('.json') || /^\s*[[{]/.test(text);
  const raw = isJson ? parseJson(text) : parseCsv(text);
  const items = raw.filter((r) => r && String(r.name || '').trim()).map((r) => {
    const item = createItem(r);
    if (r.updatedAt) item.updatedAt = r.updatedAt;
    return item;
  });
  if (!items.length) throw new Error('Die Datei enthält keine gültigen Artikel.');
  return items;
}

function parseJson(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Die JSON-Datei ist beschädigt.');
  }
  if (Array.isArray(data)) return data;
  if (Array.isArray(data.items)) return data.items;
  throw new Error('Unbekanntes JSON-Format.');
}

function parseCsv(text) {
  const rows = splitCsv(text);
  if (rows.length < 2) throw new Error('Die CSV-Datei ist leer.');
  const labelToKey = new Map(CSV_COLUMNS.flatMap(([key, label]) => [[label.toLowerCase(), key], [key.toLowerCase(), key]]));
  const keys = rows[0].map((h) => labelToKey.get(h.trim().toLowerCase()) || null);
  if (!keys.includes('name')) throw new Error('In der CSV fehlt die Spalte „Name".');
  return rows.slice(1).filter((r) => r.some((c) => c.trim())).map((r) => {
    const obj = {};
    keys.forEach((k, i) => { if (k) obj[k] = r[i] ?? ''; });
    return obj;
  });
}

/** CSV-Parser mit Anführungszeichen-Unterstützung; erkennt ; oder , als Trenner. */
function splitCsv(text) {
  const firstLine = text.split(/\r?\n/, 1)[0];
  const sep = (firstLine.match(/;/g) || []).length >= (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
