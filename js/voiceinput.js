// Eingabe per Sprache: „Drei Dosen passierte Tomaten, haltbar bis März 2027“.
// Das Zuhören macht der Browser (Web Speech API). In Chrome auf Android läuft die Erkennung
// bei Google, deshalb braucht sie Internet. Das Verstehen (parseSpoken) passiert hier.

import { normalize, toISODate, addDays, addMonths } from './utils.js';

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

export function isSupported() {
  return !!Recognition;
}

// --- Zuhören ----------------------------------------------------------------------------------

let recognition = null;

/**
 * Hört einen Satz lang zu. onText(text) kommt laufend, danach genau einmal
 * onDone(text) oder onError(code), außer stopListening({ discard: true }) wurde gerufen.
 */
export function listen({ onText, onDone, onError }) {
  stopListening({ discard: true });
  const rec = new Recognition();
  recognition = rec;
  rec.lang = 'de-DE';
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  rec.continuous = false;
  let text = '';
  let error = '';
  rec.onresult = (e) => {
    if (recognition !== rec) return;
    text = joinResults(Array.from(e.results, (r) => r[0].transcript));
    onText?.(text);
  };
  rec.onerror = (e) => { error = e.error; };
  rec.onend = () => {
    if (recognition !== rec) return; // abgebrochen
    recognition = null;
    if (text) onDone(text);
    else onError(error || 'no-speech');
  };
  try {
    rec.start();
  } catch {
    recognition = null;
    onError('start');
  }
}

/** Android liefert Zwischenstände manchmal mehrfach („drei“, „drei Dosen“): nicht doppelt nehmen. */
export function joinResults(parts) {
  return parts.reduce((all, part) => {
    const next = part.trim();
    if (!next || !all) return all || next;
    return normalize(next).startsWith(normalize(all)) ? next : `${all} ${next}`;
  }, '');
}

/** discard: nichts mehr melden. Sonst wird das bisher Gehörte ausgewertet. */
export function stopListening({ discard = false } = {}) {
  const rec = recognition;
  if (!rec) return;
  if (discard) {
    recognition = null;
    rec.abort();
  } else {
    rec.stop();
  }
}

// --- Verstehen --------------------------------------------------------------------------------

const MONTHS = ['januar', 'februar', 'märz', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'dezember'];
const MONTH_RE = `(${MONTHS.join('|')}|jänner|feber)`;

const ONES = ['null', 'ein', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun', 'zehn', 'elf', 'zwölf',
  'dreizehn', 'vierzehn', 'fünfzehn', 'sechzehn', 'siebzehn', 'achtzehn', 'neunzehn'];
const TENS = { 20: 'zwanzig', 30: 'dreißig', 40: 'vierzig', 50: 'fünfzig' };

/** Zahlwort → Zahl: „eine“ 1, „zwölf“ 12, „vierundzwanzig“ 24 */
const WORDS = new Map([['eins', 1], ['eine', 1], ['einen', 1], ['einer', 1], ['einem', 1], ['zwo', 2],
  ['anderthalb', 1.5], ['eineinhalb', 1.5], ['halbes', 0.5], ['halber', 0.5], ['halben', 0.5], ['halbe', 0.5]]);
/** Ordnungszahl → Tag: „ersten“ 1, „fünfzehnter“ 15 */
const ORDINALS = new Map();
ONES.forEach((w, n) => { if (n) WORDS.set(w, n); });
for (const [ten, w] of Object.entries(TENS)) {
  WORDS.set(w, Number(ten));
  for (let i = 1; i < 10; i++) WORDS.set(`${ONES[i]}und${w}`, Number(ten) + i);
}
const IRREGULAR = { 1: 'erst', 3: 'dritt', 7: 'siebt', 8: 'acht' };
for (const [w, n] of [...WORDS]) {
  if (n < 1 || n > 31 || !Number.isInteger(n) || /^(eins|eine.?|zwo)$/.test(w)) continue;
  const stem = IRREGULAR[n] || (n < 20 ? `${w}t` : `${w}st`);
  for (const end of ['e', 'en', 'er', 'em']) ORDINALS.set(stem + end, n);
}
const alt = (map) => [...map.keys()].sort((a, b) => b.length - a.length).join('|');
const NUMBER_RE = `(\\d+(?:,\\d+)?|${alt(WORDS)})`;
const DAY_RE = `(\\d{1,2})\\.?|(${alt(ORDINALS)})`;

function toNumber(s) {
  return WORDS.get(s) ?? Number(s.replace(',', '.'));
}

const UNIT_WORDS = {
  stück: 'Stück', stücke: 'Stück',
  packung: 'Packung', packungen: 'Packung', päckchen: 'Packung', paket: 'Packung', pakete: 'Packung',
  packerl: 'Packung', pack: 'Packung', tüte: 'Packung', tüten: 'Packung', beutel: 'Packung',
  flasche: 'Flasche', flaschen: 'Flasche', dose: 'Dose', dosen: 'Dose', büchse: 'Dose', büchsen: 'Dose',
  glas: 'Glas', gläser: 'Glas', liter: 'Liter', l: 'Liter',
  kilo: 'kg', kilos: 'kg', kilogramm: 'kg', kg: 'kg',
};

// \b kennt keine Umlaute, deshalb eigene Wortgrenzen.
const B = '(?<![\\p{L}\\d])';
const E = '(?![\\p{L}\\d])';
const rx = (body) => new RegExp(`${B}(?:${body})${E}`, 'iu');

// Alles, was zur Datumsansage gehört und nicht in den Namen soll.
const LEAD = '(?:(?:und\\s+)?(?:(?:mindestens\\s+)?haltbar(?:keit)?(?:sdatum)?|mindesthaltbarkeitsdatum|mindesthaltbarkeit|mhd|ablaufdatum|abgelaufen|datum|gut|läuft(?:\\s+ab)?)\\s*:?\\s*(?:ist\\s+)?)?(?:noch\\s+)?(?:(?:bis|am|im|ab)\\s+)*(?:zum\\s+|der\\s+|den\\s+|dem\\s+)?';
const TAIL = '(?:\\s+(?:haltbar|gut|ab|läuft\\s+ab|abgelaufen))?';

function year(s) {
  return s.length === 2 ? 2000 + Number(s) : Number(s);
}

/** Baut ein ISO-Datum; ohne Tag der Monatsletzte, ohne Jahr das nächste passende. */
function makeDate(day, month, y, today) {
  if (month < 1 || month > 12) return '';
  const build = (yy) => {
    const last = new Date(yy, month, 0).getDate();
    return toISODate(new Date(yy, month - 1, Math.min(day || last, last), 12));
  };
  if (y) return build(y);
  const iso = build(today.getFullYear());
  return iso && iso < toISODate(today) ? build(today.getFullYear() + 1) : iso;
}

function monthNumber(name) {
  const m = name.toLowerCase();
  if (m === 'jänner') return 1;
  if (m === 'feber') return 2;
  return MONTHS.indexOf(m) + 1;
}

/** Sucht das Haltbarkeitsdatum. Liefert { mhd, rest }. */
function takeDate(text, today) {
  const key = '(?:haltbar|mindest|mhd|ablauf|datum|bis|läuft)';
  const rules = [
    // 15.03.2027, 15. 3. 27
    [`${LEAD}(\\d{1,2})\\s*[./]\\s*(\\d{1,2})\\s*[./]\\s*(\\d{4}|\\d{2})${TAIL}`,
      (m) => makeDate(Number(m[1]), Number(m[2]), year(m[3]), today)],
    // 15. März 2027, fünfzehnten März
    [`${LEAD}(?:${DAY_RE})\\s+${MONTH_RE}(?:\\s+(\\d{4}))?${TAIL}`,
      (m) => makeDate(m[1] ? Number(m[1]) : ORDINALS.get(m[2].toLowerCase()), monthNumber(m[3]), Number(m[4]), today)],
    // erster Zwölfter 2027
    [`${LEAD}(?:${DAY_RE})\\s+(${alt(ORDINALS)})(?:\\s+(\\d{4}))?${TAIL}`,
      (m) => makeDate(m[1] ? Number(m[1]) : ORDINALS.get(m[2].toLowerCase()), ORDINALS.get(m[3].toLowerCase()), Number(m[4]), today)],
    // (Anfang/Mitte/Ende) März 2027
    [`${LEAD}(?:(anfang|mitte|ende)\\s+)?${MONTH_RE}(?:\\s+(\\d{4}))?${TAIL}`,
      (m) => makeDate({ anfang: 10, mitte: 15 }[m[1]?.toLowerCase()] || 0, monthNumber(m[2]), Number(m[3]), today)],
    // 03.2027, 3/2027, 03 2027
    [`${LEAD}(\\d{1,2})\\s*[./ ]\\s*(20\\d{2})${TAIL}`, (m) => makeDate(0, Number(m[1]), Number(m[2]), today)],
    // bis 15.3. (nur mit „bis“ o. Ä., sonst könnte es eine Menge sein)
    [`(?=${key})${LEAD}(\\d{1,2})\\s*\\.\\s*(\\d{1,2})\\.?${TAIL}`, (m) => makeDate(Number(m[1]), Number(m[2]), 0, today)],
    // Ende 2027, bis 2027
    [`${LEAD}ende\\s+(20\\d{2})${TAIL}|(?=${key})${LEAD}(20\\d{2})${TAIL}`, (m) => makeDate(0, 12, Number(m[1] || m[2]), today)],
    // noch drei Wochen (haltbar), in zwei Monaten
    [`${LEAD}(?:noch|in|für)\\s+${NUMBER_RE}\\s+(tage?n?|wochen?|monate?n?|jahre?n?)${TAIL}`, (m) => {
      const n = toNumber(m[1].toLowerCase());
      const u = m[2].toLowerCase();
      if (u.startsWith('tag')) return addDays(Math.round(n), today);
      if (u.startsWith('woche')) return addDays(Math.round(n * 7), today);
      return addMonths(Math.round(u.startsWith('monat') ? n : n * 12), today);
    }],
    [`(?=${key})${LEAD}(heute|morgen|übermorgen)${TAIL}`,
      (m) => addDays({ heute: 0, morgen: 1, übermorgen: 2 }[m[1].toLowerCase()], today)],
  ];
  for (const [body, build] of rules) {
    const m = text.match(rx(body));
    const mhd = m && build(m);
    if (mhd) return { mhd, rest: `${text.slice(0, m.index)} , ${text.slice(m.index + m[0].length)}` };
  }
  return { mhd: '', rest: text };
}

const escapeRx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Bekannte Plätze („Regal 1“, „Gefriertruhe“) erkennen. */
function takePlace(text, locations) {
  const places = locations.filter((l) => l.area).sort((a, b) => b.area.length - a.area.length);
  for (const l of places) {
    // „Regal eins“ genauso wie „Regal 1“
    const area = escapeRx(l.area).replace(/\d+/g, (d) => {
      const words = [...WORDS].filter(([, n]) => n === Number(d)).map(([w]) => w);
      return `(?:${[d, ...words].join('|')})`;
    });
    const m = text.match(rx(`(?:(?:steht|liegt|kommt|ist)\\s+)?(?:im|in|ins|auf|bei)\\s+(?:(?:der|dem|den|die|das)\\s+)?(?:keller\\s*,?\\s*(?:(?:im|in|auf)\\s+(?:(?:der|dem|den)\\s+)?)?)?${area}`));
    if (m) return { place: { location: l.location, area: l.area }, rest: `${text.slice(0, m.index)} , ${text.slice(m.index + m[0].length)}` };
  }
  return { place: {}, rest: text };
}

function takeAmount(text) {
  const units = Object.keys(UNIT_WORDS).sort((a, b) => b.length - a.length).join('|');
  const half = '(?:ein(?:e|en)?\\s+)?';
  // „drei Dosen …“ am Anfang, sonst „… drei Dosen“ irgendwo
  const withUnit = text.match(rx(`${half}${NUMBER_RE}\\s*(?:x\\s+|mal\\s+)?(${units})`));
  if (withUnit) {
    return {
      quantity: toNumber(withUnit[1].toLowerCase()),
      unit: UNIT_WORDS[withUnit[2].toLowerCase()],
      rest: `${text.slice(0, withUnit.index)} ${text.slice(withUnit.index + withUnit[0].length)}`,
    };
  }
  const start = text.match(new RegExp(`^[\\s,]*${NUMBER_RE}(?:\\s*x|\\s+mal)?\\s+(?!(?:gramm|g|ml|milliliter|prozent|cl)${E})`, 'iu'));
  if (start) return { quantity: toNumber(start[1].toLowerCase()), rest: text.slice(start[0].length) };
  return { rest: text };
}

const FILLER_START = /^(?:(?:äh+m?|also|bitte|ich habe|ich hab|wir haben|hier (?:sind|ist)|das (?:sind|ist)|es (?:sind|ist)|füge?|neu|noch|und|mit|von|der|die|das)\s+)+/iu;
const FILLER_END = /(?:\s+(?:hinzufügen|hinzu|dazu|eintragen|bitte|und|die|der|das|mit|sind|ist|im keller|in den keller))+$/iu;

function cleanName(text) {
  let s = text.replace(/[,;:!?]+/g, ' ').replace(/\.(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(FILLER_START, '');
  s = s.replace(FILLER_END, '').trim();
  return s.charAt(0).toLocaleUpperCase('de-DE') + s.slice(1);
}

/**
 * Macht aus dem Gesagten Werte für die Eingabemaske:
 * { name, quantity, unit, mhd, location, area }, nur was wirklich gesagt wurde.
 */
export function parseSpoken(spoken, { locations = [], today = new Date() } = {}) {
  const text = String(spoken || '').replace(/\s+/g, ' ').trim().replace(FILLER_START, '');
  const date = takeDate(text, today);
  const place = takePlace(date.rest, locations);
  const { rest, quantity, unit } = takeAmount(place.rest);
  const out = { name: cleanName(rest), ...place.place };
  if (quantity > 0) out.quantity = quantity;
  if (unit) out.unit = unit;
  if (date.mhd) out.mhd = date.mhd;
  return out;
}
