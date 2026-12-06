// Kleine, wiederverwendbare Hilfsfunktionen ohne Abhängigkeiten.

export function uid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

/** Heutiges Datum als YYYY-MM-DD in lokaler Zeit. */
export function todayISO() {
  return toISODate(new Date());
}

export function toISODate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Datum relativ zu heute (für Beispieldaten und Schnellauswahl). */
export function addDays(days, from = new Date()) {
  const d = new Date(from);
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return toISODate(d);
}

export function addMonths(months, from = new Date()) {
  const d = new Date(from);
  d.setHours(12, 0, 0, 0);
  d.setMonth(d.getMonth() + months);
  return toISODate(d);
}

/** Tage von heute bis zum ISO-Datum (negativ = vergangen). null, wenn kein Datum. */
export function daysUntil(iso) {
  if (!iso) return null;
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return null;
  const target = new Date(y, m - 1, d, 12);
  const now = new Date();
  now.setHours(12, 0, 0, 0);
  return Math.round((target - now) / 86400000);
}

const dateFmt = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });

export function formatDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return dateFmt.format(new Date(y, m - 1, d, 12));
}

const numFmt = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 });
export function formatNumber(n) {
  return numFmt.format(Number(n) || 0);
}

/** Akzeptiert "1,5" und "1.5". */
export function parseNumber(value, fallback = 0) {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(String(value).trim().replace(',', '.'));
  return Number.isFinite(n) ? n : fallback;
}

export function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

export function debounce(fn, ms = 150) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

/** Normalisiert Text für die Suche (Groß/klein, Umlaute bleiben erhalten). */
export function normalize(str) {
  return String(str ?? '').toLocaleLowerCase('de-DE').trim();
}

export function downloadFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
