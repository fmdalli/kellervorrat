// Vorlesen, Satz für Satz mit kleinen Pausen.
// Bevorzugt die natürliche Stimme (voice.js). Solange die noch nicht geladen ist, oder wenn das
// Handy damit zu langsam ist, spricht die Sprachausgabe des Handys. Beides geht ohne Internet.

import { expiryStatus, unitLabel } from './items.js';
import { formatNumber } from './utils.js';
import * as voice from './voice.js';

const PAUSE_S = 0.38; // Pause zwischen zwei Sätzen
const MAX_WAIT_MS = 9000; // kommt bis dahin kein Ton, übernimmt die Stimme des Handys

const hasPhoneVoice = 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;

export function isSupported() {
  return hasPhoneVoice || voice.isReady();
}

// --- Sätze ------------------------------------------------------------------------------------

const NUMBERS = ['null', 'eins', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun', 'zehn', 'elf', 'zwölf'];

/** 3 → „drei“; ab 13 und bei Kommazahlen bleibt es eine Ziffer („1,5“). */
export function numberWord(n, { start = false } = {}) {
  const w = NUMBERS[n] || formatNumber(n);
  return start ? w.charAt(0).toUpperCase() + w.slice(1) : w;
}

const ONE = { Packung: 'eine', Flasche: 'eine', Dose: 'eine' };

/** „eine Packung“, „drei Packungen“, „ein Kilo“ */
function amount(it) {
  const unit = it.unit === 'kg' ? 'Kilo' : unitLabel(it.quantity, it.unit);
  return `${it.quantity === 1 ? ONE[it.unit] || 'ein' : numberWord(it.quantity)} ${unit}`;
}

const ORDINALS = ['', 'ersten', 'zweiten', 'dritten', 'vierten', 'fünften', 'sechsten', 'siebten', 'achten', 'neunten',
  'zehnten', 'elften', 'zwölften', 'dreizehnten', 'vierzehnten', 'fünfzehnten', 'sechzehnten', 'siebzehnten',
  'achtzehnten', 'neunzehnten'];
const DIGITS = ['', 'einund', 'zweiund', 'dreiund', 'vierund', 'fünfund', 'sechsund', 'siebenund', 'achtund', 'neunund'];

function ordinal(day) {
  return ORDINALS[day] || `${DIGITS[day % 10]}${day < 30 ? 'zwanzigsten' : 'dreißigsten'}`;
}

const monthName = new Intl.DateTimeFormat('de-DE', { month: 'long' });

function spokenDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const year = y === new Date().getFullYear() ? '' : ` ${y}`;
  return `${ordinal(d)} ${monthName.format(new Date(y, m - 1, d, 12))}${year}`;
}

/** Wie lange noch gut und wie viel ist da, z. B. „Das ist noch vier Tage gut.“ */
export function stateSentences(it) {
  const { days } = expiryStatus(it);
  const out = [];
  const inDays = (n) => (n === 1 ? 'einem Tag' : `${numberWord(n)} Tagen`);
  if (days === null) out.push('Dazu ist kein Datum eingetragen.');
  else if (days < 0) out.push(`Das ist seit ${inDays(-days)} abgelaufen.`);
  else if (days === 0) out.push('Das sollten Sie heute noch aufbrauchen.');
  else if (days === 1) out.push('Das ist nur noch bis morgen gut.');
  else if (days < 60) out.push(`Das ist noch ${numberWord(days)} Tage gut.`);
  else out.push(`Das ist noch bis zum ${spokenDate(it.mhd)} gut.`);
  if (it.quantity > 0) out.push(`Davon ${it.quantity === 1 ? 'ist' : 'sind'} noch ${amount(it)} da.`);
  else out[0] = 'Davon ist nichts mehr da.';
  return out;
}

/** Alles zu einer Sache, mit dem Ort am Ende. */
export function itemSentences(it) {
  const place = it.area ? `${it.location}, ${it.area}` : it.location;
  return [`${it.name}.`, ...stateSentences(it), `Der Platz dafür: ${place}.`];
}

// --- Sprechen ---------------------------------------------------------------------------------

let current = null; // { stopped, finish } des laufenden Vorlesens
let audio = null;

/** Spricht die Sätze nacheinander. onEnd wird am Ende (oder bei Abbruch) genau einmal aufgerufen. */
export function speak(sentences, onEnd) {
  stop();
  const run = { stopped: false, sources: [] };
  run.finish = () => {
    if (run.stopped) return;
    run.stopped = true;
    if (current === run) current = null;
    onEnd?.();
  };
  current = run;
  if (!voice.isReady()) {
    speakWithPhone(sentences, run);
    return true;
  }
  // Muss direkt beim Antippen passieren, sonst bleibt der Ton gesperrt.
  audio ||= new AudioContext();
  audio.resume();
  speakNatural(sentences, run).catch(async (err) => {
    console.warn('Natürliche Stimme geht gerade nicht:', err);
    // Schon eingeplante Sätze erst ausreden lassen.
    const rest = (run.until || 0) - audio.currentTime;
    if (rest > 0) await new Promise((resolve) => { setTimeout(resolve, rest * 1000); });
    // Was schon zu hören war, nicht noch einmal sagen.
    if (!run.stopped) speakWithPhone(sentences.slice(run.spoken || 0), run);
  });
  return true;
}

async function speakNatural(sentences, run) {
  let at = 0;
  let last = null;
  for (let i = 0; i < sentences.length; i++) {
    const job = voice.synth(sentences[i]);
    const { samples, sampleRate } = await (i === 0 ? withTimeout(job, MAX_WAIT_MS) : job);
    if (run.stopped) return;
    const buffer = audio.createBuffer(1, samples.length, sampleRate);
    buffer.copyToChannel(samples, 0);
    last = audio.createBufferSource();
    last.buffer = buffer;
    last.connect(audio.destination);
    at = Math.max(audio.currentTime + 0.05, at);
    last.start(at);
    at += buffer.duration + PAUSE_S;
    run.sources.push(last);
    run.spoken = i + 1;
    run.until = at;
  }
  if (!last) run.finish();
  else if (at - PAUSE_S <= audio.currentTime) run.finish();
  else last.onended = run.finish;
}

function withTimeout(promise, ms) {
  promise.catch(() => {});
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('dauert zu lange')), ms);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/** Beste deutsche Stimme des Geräts: natürliche zuerst, ohne Internet nur eingebaute. */
function phoneVoice() {
  const score = (v) => (/natural|neural|premium|enhanced|erweitert|wavenet/i.test(v.name) ? 4 : 0)
    + (/google|siri/i.test(v.name) ? 2 : 0)
    + (/^de[-_]DE/i.test(v.lang) ? 1 : 0)
    + (v.localService ? 0.5 : 0);
  return speechSynthesis.getVoices()
    .filter((v) => /^de/i.test(v.lang) && (v.localService || navigator.onLine))
    .sort((a, b) => score(b) - score(a))[0] || null;
}

function speakWithPhone(sentences, run) {
  if (!hasPhoneVoice || !sentences.length) { run.finish(); return; }
  const best = phoneVoice();
  run.phone = sentences.map((text, i) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'de-DE';
    u.rate = 0.95;
    if (best) u.voice = best;
    if (i === sentences.length - 1) u.onend = run.finish;
    u.onerror = run.finish;
    return u;
  });
  run.phone.forEach((u) => speechSynthesis.speak(u));
}

export function stop() {
  const run = current;
  if (hasPhoneVoice) speechSynthesis.cancel();
  if (!run) return;
  run.sources.forEach((s) => { s.onended = null; try { s.stop(); } catch { /* schon zu Ende */ } });
  run.finish();
}

/**
 * Beim Öffnen der App: Stimme laden (einmalig) und den Brief schon einmal vorbereiten,
 * damit es beim Antippen sofort losgeht. Läuft im Hintergrund, Fehler sind egal.
 */
export function prepareVoice(getSentences) {
  setTimeout(async () => {
    try {
      if (!(await voice.prepare())) return;
      for (const text of getSentences()) await voice.synth(text);
    } catch (err) {
      console.warn('Stimme wird später geladen:', err);
    }
  }, 4000);
}

// Manche Browser laden die Stimmen erst nach einem Moment.
if (hasPhoneVoice) speechSynthesis.getVoices();
