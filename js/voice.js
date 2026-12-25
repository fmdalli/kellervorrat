// Natürliche deutsche Stimme (Piper „Thorsten“), rechnet komplett auf dem Handy.
// Die Dateien (rund 35 MB) werden einmal im WLAN geladen und bleiben in einem eigenen
// Speicher, der App-Updates überlebt. Bis dahin liest die Stimme des Handys vor (speech.js).

const BASE = 'vendor/stimme/';
const DATA = `${BASE}daten/`;
const CACHE = 'stimme-thorsten-1'; // bei anderen Stimm-Dateien Namen ändern
const AUDIO_CACHE = 'stimme-saetze-1'; // schon gesprochene Sätze, dann geht es sofort los
const MAX_SENTENCES = 80;
const IDLE_MS = 60000; // danach wird der Arbeitsspeicher wieder freigegeben

const WASM = 'sherpa-onnx.wasm';
const FILES = {
  'stimme.onnx': '/stimme/stimme.onnx',
  'tokens.txt': '/stimme/tokens.txt',
  phontab: '/stimme/espeak-ng-data/phontab',
  phonindex: '/stimme/espeak-ng-data/phonindex',
  phondata: '/stimme/espeak-ng-data/phondata',
  intonations: '/stimme/espeak-ng-data/intonations',
  de_dict: '/stimme/espeak-ng-data/de_dict',
  en_dict: '/stimme/espeak-ng-data/en_dict',
  'lang-de': '/stimme/espeak-ng-data/lang/gmw/de',
  'lang-en': '/stimme/espeak-ng-data/lang/gmw/en',
};
const ALL = [WASM, ...Object.keys(FILES)];

let ready = false;
let workerPromise = null;
let worker = null;
let nextId = 1;
let idleTimer = null;
const waiting = new Map();

export function isSupported() {
  return 'caches' in window && 'Worker' in window && 'WebAssembly' in window && 'AudioContext' in window
    && !(navigator.deviceMemory && navigator.deviceMemory < 3); // sehr kleine Handys: Stimme des Handys nehmen
}

/** true, sobald alle Dateien auf dem Handy liegen. */
export function isReady() {
  return ready;
}

/** Lädt fehlende Dateien. Unterbrochene Downloads gehen beim nächsten Öffnen weiter. */
export async function prepare() {
  if (!isSupported()) return false;
  const cache = await caches.open(CACHE);
  const missing = [];
  for (const name of ALL) if (!(await cache.match(DATA + name))) missing.push(name);
  if (missing.length) {
    const net = navigator.connection;
    if (!navigator.onLine || net?.saveData || net?.type === 'cellular') return false; // Datenvolumen schonen
    for (const name of missing) {
      const res = await fetch(DATA + name);
      if (!res.ok) throw new Error(`Stimme: ${name} HTTP ${res.status}`);
      await cache.put(DATA + name, res);
    }
  }
  ready = true;
  return true;
}

async function startWorker() {
  const cache = await caches.open(CACHE);
  const read = async (name) => {
    const res = await cache.match(DATA + name);
    if (!res) { ready = false; throw new Error(`Stimme: ${name} fehlt`); }
    return res.arrayBuffer();
  };
  const wasm = await read(WASM);
  const files = await Promise.all(Object.entries(FILES).map(async ([name, path]) => [path, await read(name)]));
  worker = new Worker(`${BASE}worker.js`);
  worker.onmessage = ({ data }) => {
    const job = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.error) job?.reject(new Error(data.error));
    else job?.resolve(data);
  };
  worker.onerror = (e) => shutdown(new Error(e.message || 'Stimme abgestürzt'));
  await new Promise((resolve, reject) => {
    waiting.set(0, { resolve, reject });
    worker.postMessage({ type: 'init', wasm, files }, [wasm, ...files.map(([, data]) => data)]);
  });
}

function shutdown(err = new Error('Stimme beendet')) {
  clearTimeout(idleTimer);
  worker?.terminate();
  worker = null;
  workerPromise = null;
  waiting.forEach((job) => job.reject(err));
  waiting.clear();
}

function audioKey(text) {
  return `${BASE}satz/${encodeURIComponent(text)}`;
}

/** Spricht einen Satz in { samples: Float32Array, sampleRate }. */
export async function synth(text) {
  const cache = await caches.open(AUDIO_CACHE);
  const hit = await cache.match(audioKey(text));
  if (hit) {
    const pcm = new Int16Array(await hit.arrayBuffer());
    return { samples: Float32Array.from(pcm, (v) => v / 32767), sampleRate: Number(hit.headers.get('x-rate')) };
  }
  clearTimeout(idleTimer);
  try {
    workerPromise ||= startWorker();
    await workerPromise;
    const id = nextId++;
    const result = await new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      worker.postMessage({ type: 'say', id, text });
    });
    store(cache, text, result).catch(() => {});
    return result;
  } catch (err) {
    if (!waiting.size) shutdown(err);
    throw err;
  } finally {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { if (!waiting.size) shutdown(); }, IDLE_MS);
  }
}

async function store(cache, text, { samples, sampleRate }) {
  const pcm = Int16Array.from(samples, (v) => Math.max(-1, Math.min(1, v)) * 32767);
  await cache.put(audioKey(text), new Response(pcm.buffer, { headers: { 'x-rate': String(sampleRate) } }));
  const keys = await cache.keys(); // älteste zuerst
  for (const key of keys.slice(0, Math.max(0, keys.length - MAX_SENTENCES))) await cache.delete(key);
}
