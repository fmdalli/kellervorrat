// Eigener Hintergrund-Prozess für die Stimme, damit die App beim Rechnen nicht stockt.
// Bekommt einmal { type: 'init', wasm, files } und dann { type: 'say', id, text }.

/* global Module, createOfflineTts */
// Das Paket ist für Node gebaut und braucht dort nur die Pfad-Funktionen, hier in klein:
const path = {
  isAbsolute: (p) => p.startsWith('/'),
  normalize: (p) => {
    const out = [];
    for (const part of p.split('/')) {
      if (part === '..') out.pop();
      else if (part && part !== '.') out.push(part);
    }
    return (p.startsWith('/') ? '/' : '') + out.join('/') || '.';
  },
  dirname: (p) => p.replace(/\/+[^/]*\/*$/, '') || (p.startsWith('/') ? '/' : '.'),
  basename: (p) => p.replace(/\/+$/, '').split('/').pop(),
  join: (...parts) => path.normalize(parts.filter(Boolean).join('/')),
  resolve: (...parts) => path.normalize(parts.reduce((a, b) => (b.startsWith('/') ? b : `${a}/${b}`), '/')),
};
path.posix = path;
self.require = () => path;

importScripts('sherpa-onnx-wasm.js', 'sherpa-onnx-tts.js');

let tts = null;

async function init({ wasm, files }) {
  const mod = { wasmBinary: wasm, print: () => {}, printErr: () => {} };
  await Module(mod);
  for (const [file, data] of files) {
    mod.FS_createPath('/', path.dirname(file).slice(1), true, true);
    mod.FS.writeFile(file, new Uint8Array(data));
  }
  tts = createOfflineTts(mod, {
    offlineTtsModelConfig: {
      offlineTtsVitsModelConfig: {
        model: '/stimme/stimme.onnx',
        tokens: '/stimme/tokens.txt',
        dataDir: '/stimme/espeak-ng-data',
        noiseScale: 0.667,
        noiseScaleW: 0.8,
        lengthScale: 1.08, // etwas ruhiger als normal
      },
      numThreads: 1,
      debug: 0,
      provider: 'cpu',
    },
    maxNumSentences: 1,
  });
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'init') {
      await init(data);
      self.postMessage({ id: 0 });
    } else {
      const audio = tts.generate({ text: data.text, sid: 0, speed: 1 });
      const samples = new Float32Array(audio.samples); // eigene Kopie, damit sie übergeben werden kann
      self.postMessage({ id: data.id, samples, sampleRate: audio.sampleRate }, [samples.buffer]);
    }
  } catch (err) {
    self.postMessage({ id: data.id || 0, error: String(err?.message || err) });
  }
};
