// Schriftgröße frei einstellbar (Schieber, Kleiner/Größer, drei feste Stufen).
// Die Größe wird schon im <head> von index.html gesetzt, damit nichts springt;
// diese Datei muss dieselbe Rechnung benutzen (applyFontPx).

export const KEY = 'kellervorrat:fontPx';
const OLD_KEY = 'kellervorrat:size'; // bis v7: 'large' | 'normal'
export const MIN = 15;
export const MAX = 34;
export const PRESETS = { normal: 17, large: 20, xl: 26 };

export function current() {
  const px = parseFloat(localStorage.getItem(KEY));
  if (px >= MIN && px <= MAX) return px;
  return localStorage.getItem(OLD_KEY) === 'normal' ? PRESETS.normal : PRESETS.large;
}

/** Setzt Schrift und passende Knopfhöhe. */
export function applyFontPx(px) {
  const r = document.documentElement;
  r.style.setProperty('--fs', `${px}px`);
  r.style.setProperty('--tap', `${Math.max(50, Math.round(px * 3))}px`);
}

export function set(px) {
  const v = Math.min(MAX, Math.max(MIN, Math.round(px)));
  localStorage.setItem(KEY, String(v));
  applyFontPx(v);
  return v;
}

/** Ein Wort für die aktuelle Größe, damit niemand Zahlen lesen muss. */
export function label(px) {
  if (px <= 16) return 'Klein';
  if (px <= 17) return 'Normal';
  if (px <= 19) return 'Mittel';
  if (px <= 22) return 'Groß';
  if (px <= 25) return 'Sehr groß';
  if (px <= 29) return 'Extra groß';
  return 'Riesig';
}
