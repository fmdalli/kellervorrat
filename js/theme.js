// Akzentfarbe: fertige Vorschläge oder eigene Farbe.
// Aus einer Grundfarbe wird eine ganze Farbpalette für hell und dunkel berechnet.
// Dabei wird die Helligkeit so lange angepasst, bis der Kontrast zur Schrift
// mindestens 5:1 (hell) bzw. 7:1 (dunkel) beträgt. So bleibt jede Wahl gut lesbar.

export const PRESETS = [
  { id: 'gruen', name: 'Grün', seed: '#0f8a64' },
  { id: 'blau', name: 'Blau', seed: '#1d63d6' },
  { id: 'violett', name: 'Violett', seed: '#6d3fd1' },
  { id: 'beere', name: 'Beere', seed: '#b8285e' },
  { id: 'terrakotta', name: 'Terrakotta', seed: '#c2531c' },
  { id: 'petrol', name: 'Petrol', seed: '#0d7c8c' },
  { id: 'graphit', name: 'Graphit', seed: '#46505a' },
];

const KEY = 'kellervorrat:accent';
const CSS_KEY = 'kellervorrat:accentCss';
const DEFAULT = PRESETS[0].seed;

// --- Farbrechnung ------------------------------------------------------------------------

function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b); const min = Math.min(r, g, b);
  let h = 0; let s = 0; const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return [h, s * 100, l * 100];
}

function hslToRgb(h, s, l) {
  s /= 100; l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)].map((v) => Math.round(v * 255));
}

const hex = (rgb) => '#' + rgb.map((v) => v.toString(16).padStart(2, '0')).join('');
const hsl = (h, s, l) => hex(hslToRgb(h, Math.max(0, Math.min(100, s)), Math.max(0, Math.min(100, l))));

function luminance(rgb) {
  const [r, g, b] = rgb.map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a, b) {
  const la = luminance(hexToRgb(a)); const lb = luminance(hexToRgb(b));
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Helligkeit schrittweise verschieben, bis der Kontrast reicht. */
function fit(h, s, startL, step, against, minRatio) {
  let l = startL;
  for (let i = 0; i < 60; i++) {
    const c = hsl(h, s, l);
    if (contrast(c, against) >= minRatio) return { c, l };
    l += step;
  }
  return { c: hsl(h, s, l), l };
}

/** Berechnet alle Farbvariablen aus einer Grundfarbe. */
export function buildPalette(seed) {
  const [h, s0] = rgbToHsl(hexToRgb(seed));
  const gray = s0 < 22; // Graphit & Co.: kaum Sättigung
  const s = gray ? s0 : Math.max(45, Math.min(s0, 85));

  // Hell: weiße Schrift auf Akzent
  const p = fit(h, s, 42, -1.5, '#ffffff', 5.2);
  const p2 = fit(h, s, p.l + 9, -1.5, '#ffffff', 4.5);
  const light = {
    '--primary': p.c,
    '--primary-2': p2.c,
    '--primary-text': '#ffffff',
    '--primary-soft': hsl(h, gray ? 10 : Math.min(s, 60), 91),
    '--primary-ink': fit(h, s, 26, -2, '#ffffff', 10).c,
    '--hero-1': hsl(h, s, Math.max(14, p.l - 9)),
    '--hero-2': p2.c,
    '--bg': hsl(h, gray ? 6 : 16, 94),
    '--surface-2': hsl(h, gray ? 8 : 14, 90),
    '--surface-3': hsl(h, gray ? 6 : 16, 97),
    '--line': hsl(h, gray ? 6 : 12, 78),
    '--line-strong': hsl(h, gray ? 6 : 10, 52),
  };

  // Dunkel: dunkle Schrift auf hellem Akzent
  const darkText = hsl(h, gray ? 10 : 60, 9);
  const d = fit(h, s, 58, 1.5, darkText, 7);
  const d2 = fit(h, s, d.l + 8, 1.5, darkText, 7);
  const dark = {
    '--primary': d.c,
    '--primary-2': d2.c,
    '--primary-text': darkText,
    '--primary-soft': hsl(h, gray ? 8 : 35, 18),
    '--primary-ink': hsl(h, gray ? 10 : 70, 82),
    '--hero-1': hsl(h, gray ? 8 : s * 0.55, 11),
    '--hero-2': hsl(h, gray ? 8 : s * 0.55, 21),
    '--bg': hsl(h, gray ? 6 : 14, 5),
    '--surface': hsl(h, gray ? 6 : 12, 10),
    '--surface-2': hsl(h, gray ? 6 : 12, 15),
    '--surface-3': hsl(h, gray ? 6 : 12, 12),
    '--line': hsl(h, gray ? 6 : 10, 25),
    '--line-strong': hsl(h, gray ? 6 : 8, 48),
  };
  return { light, dark, swatch: p.c };
}

function vars(obj) {
  return Object.entries(obj).map(([k, v]) => `${k}:${v}`).join(';');
}

export function paletteCss(seed) {
  const { light, dark } = buildPalette(seed);
  return `:root{${vars(light)}}`
    + `:root[data-theme="dark"]{${vars(dark)}}`
    + `@media (prefers-color-scheme: dark){:root[data-theme="auto"]{${vars(dark)}}}`;
}

// --- Anwenden & merken -------------------------------------------------------------------------

export function currentAccent() {
  return localStorage.getItem(KEY) || DEFAULT;
}

export function applyAccent(seed) {
  const css = paletteCss(seed);
  let tag = document.getElementById('accentStyle');
  if (!tag) {
    tag = document.createElement('style');
    tag.id = 'accentStyle';
    document.head.appendChild(tag);
  }
  tag.textContent = css;
  localStorage.setItem(KEY, seed);
  localStorage.setItem(CSS_KEY, css);
  const meta = document.querySelectorAll('meta[name="theme-color"]');
  const { light, dark } = buildPalette(seed);
  if (meta[0]) meta[0].content = light['--hero-1'];
  if (meta[1]) meta[1].content = dark['--hero-1'];
}

export function presetSwatch(seed) {
  return buildPalette(seed).swatch;
}
