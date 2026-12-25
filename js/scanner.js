// Barcode-Scanner, robust für Handys mit mehreren Kameras.
//
// Ablauf:
// 1) Rückkamera in hoher Auflösung öffnen (1920×1080), Dauer-Autofokus einschalten.
//    Auf Android mit mehreren Rückkameras wird die Hauptkamera gewählt
//    ("camera2 0"), weil Weitwinkel-Kameras oft nicht nah scharf stellen können.
// 2) Erkennung: zuerst die eingebaute BarcodeDetector-Schnittstelle des Handys
//    (schnell, sehr zuverlässig). Wo es sie nicht gibt: ZXing (liegt lokal in /vendor).
// 3) Prüfziffer von EAN-13/EAN-8/UPC wird geprüft, damit keine falschen Nummern durchrutschen.
//    Bei ZXing muss dieselbe Nummer zweimal hintereinander erkannt werden.
// 4) Das Kamerabild wird selbst auf eine Leinwand (canvas) gezeichnet. Manche Handys zeigen das
//    <video> in einem abgerundeten Dialog nur schwarz, obwohl die Erkennung Bilder bekommt.
//    Gescannt wird erst, wenn das Bild kurz zu sehen war.
// 5) Ist es dunkel (Keller), geht das Licht einmal von selbst an.

const ZXING_SRC = 'vendor/zxing.min.js';
const CAMERA_KEY = 'kellervorrat:kamera'; // zuletzt benutzte Kamera, damit sie sofort aufgeht
const MIN_PREVIEW_MS = 700; // so lange ist das Bild mindestens zu sehen, bevor ein Code zählt
const MAX_BLACK_MS = 2500; // bleibt das Bild schwarz, wird danach trotzdem gescannt
const FOUND_MS = 700; // so lange bleibt der erkannte Code grün umrandet stehen
const BLACK_LUMA = 6; // mittlere Helligkeit 0–255
const DARK_LUMA = 38;
const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf'];

let stream = null;
let video = null;
let running = false;
let session = 0; // zählt jeden Start/Stopp, damit ein abgebrochener Start nichts mehr öffnet
let previewFrame = 0;
let lumaTimer = null;
let loopTimer = null;
let backCameras = [];
let cameraIndex = 0;
let engine = null; // { name, detect(video) => Promise<string|null> }
let zxingPromise = null;

export function isCameraSupported() {
  return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) && window.isSecureContext;
}

// --- Prüfziffer -----------------------------------------------------------------------

/** EAN-13, EAN-8, UPC-A (12) und GTIN-14: Prüfziffer muss stimmen. Andere Codes: nur Länge prüfen. */
export function isPlausibleCode(code) {
  if (!/^\d+$/.test(code)) return code.length >= 4; // Code 128/39 dürfen Buchstaben haben
  if ([8, 12, 13, 14].includes(code.length)) {
    const digits = code.split('').map(Number);
    const check = digits.pop();
    const sum = digits.reverse().reduce((s, d, i) => s + d * (i % 2 === 0 ? 3 : 1), 0);
    return (10 - (sum % 10)) % 10 === check;
  }
  return code.length >= 6;
}

// --- Erkennung -------------------------------------------------------------------------------

async function nativeEngine() {
  if (!('BarcodeDetector' in window)) return null;
  try {
    const supported = await window.BarcodeDetector.getSupportedFormats();
    const formats = FORMATS.filter((f) => supported.includes(f));
    if (!formats.includes('ean_13')) return null;
    const detector = new window.BarcodeDetector({ formats });
    return {
      name: 'Handy-Erkennung',
      confirmations: 1,
      async detect(v) {
        const codes = await detector.detect(v);
        const hit = codes.find((c) => isPlausibleCode(c.rawValue));
        return hit ? hit.rawValue : null;
      },
    };
  } catch {
    return null;
  }
}

function loadZxing() {
  if (window.ZXing) return Promise.resolve(window.ZXing);
  if (!zxingPromise) {
    zxingPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = ZXING_SRC;
      s.onload = () => resolve(window.ZXing);
      s.onerror = () => { zxingPromise = null; reject(new Error('Scanner-Bibliothek fehlt')); };
      document.head.appendChild(s);
    });
  }
  return zxingPromise;
}

async function zxingEngine() {
  const Z = await loadZxing();
  const hints = new Map();
  hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [
    Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_A, Z.BarcodeFormat.UPC_E,
    Z.BarcodeFormat.CODE_128, Z.BarcodeFormat.CODE_39, Z.BarcodeFormat.ITF,
  ]);
  hints.set(Z.DecodeHintType.TRY_HARDER, true);
  const reader = new Z.MultiFormatReader();
  reader.setHints(hints);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let turn = 0;

  return {
    name: 'Ersatz-Erkennung',
    confirmations: 2,
    async detect(v) {
      const w = v.videoWidth;
      const h = v.videoHeight;
      if (!w || !h) return null;
      // Abwechselnd den mittleren Streifen (wie der Rahmen) und das ganze Bild prüfen.
      const full = turn++ % 3 === 2;
      const sy = full ? 0 : Math.round(h * 0.25);
      const sh = full ? h : Math.round(h * 0.5);
      const scale = Math.min(1, 1280 / w);
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(sh * scale);
      ctx.drawImage(v, 0, sy, w, sh, 0, 0, canvas.width, canvas.height);
      try {
        const source = new Z.HTMLCanvasElementLuminanceSource(canvas);
        const bitmap = new Z.BinaryBitmap(new Z.HybridBinarizer(source));
        const result = reader.decodeWithState(bitmap);
        const text = result.getText();
        return isPlausibleCode(text) ? text : null;
      } catch {
        return null; // kein Code in diesem Bild
      } finally {
        reader.reset();
      }
    },
  };
}

// --- Kamera -------------------------------------------------------------------------------------

function constraintsFor(deviceId) {
  const base = { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } };
  return {
    audio: false,
    video: deviceId ? { ...base, deviceId: { exact: deviceId } } : { ...base, facingMode: { ideal: 'environment' } },
  };
}

/** Rückkameras sortiert: Hauptkamera ("camera2 0") zuerst. */
async function listBackCameras() {
  const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  const back = devices.filter((d) => /back|rück|rear|environment|hinten/i.test(d.label));
  const list = back.length ? back : devices;
  const num = (d) => {
    const m = d.label.match(/camera2? ?(\d+)/i);
    return m ? Number(m[1]) : 99;
  };
  return list.sort((a, b) => num(a) - num(b));
}

async function improveTrack(track) {
  const caps = track.getCapabilities ? track.getCapabilities() : {};
  const advanced = [];
  if (caps.focusMode?.includes('continuous')) advanced.push({ focusMode: 'continuous' });
  if (caps.exposureMode?.includes('continuous')) advanced.push({ exposureMode: 'continuous' });
  if (caps.whiteBalanceMode?.includes('continuous')) advanced.push({ whiteBalanceMode: 'continuous' });
  for (const a of advanced) {
    try { await track.applyConstraints({ advanced: [a] }); } catch { /* nicht unterstützt */ }
  }
}

async function openCamera(deviceId) {
  stopStream();
  const mine = session;
  const opened = await navigator.mediaDevices.getUserMedia(constraintsFor(deviceId));
  if (mine !== session) { // inzwischen geschlossen: Kamera sofort wieder freigeben
    opened.getTracks().forEach((t) => t.stop());
    throw new DOMException('Scanner geschlossen', 'AbortError');
  }
  stream = opened;
  const track = stream.getVideoTracks()[0];
  video.srcObject = stream;
  await video.play().catch(() => {});
  improveTrack(track); // nicht darauf warten, das Bild soll sofort da sein
  return track;
}

function readCamera() {
  try { return localStorage.getItem(CAMERA_KEY) || null; } catch { return null; }
}

function rememberCamera(track) {
  try { localStorage.setItem(CAMERA_KEY, track.getSettings().deviceId || ''); } catch { /* egal */ }
}

/** Öffnet die Hauptkamera; ab dem zweiten Mal direkt, ohne Umweg über eine andere. */
async function openBestCamera() {
  const saved = readCamera();
  if (saved) {
    try { return await openCamera(saved); } catch (err) {
      if (err.name === 'AbortError' || err.name === 'NotAllowedError') throw err;
    }
  }
  let track = await openCamera(null);
  // Nach der Freigabe kennen wir die Kamera-Namen: Hauptkamera wählen, falls eine andere offen ist.
  const main = (await listBackCameras().catch(() => []))[0];
  if (main?.deviceId && main.deviceId !== track.getSettings().deviceId) {
    try { track = await openCamera(main.deviceId); } catch (err) {
      if (err.name === 'AbortError') throw err;
      track = await openCamera(null);
    }
  }
  rememberCamera(track);
  return track;
}

// --- Vorschau und Helligkeit ------------------------------------------------------------------

/** Zeichnet das Kamerabild laufend in die Leinwand (wie object-fit: cover). */
function startPreview(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const draw = () => {
    previewFrame = requestAnimationFrame(draw);
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (video.readyState < 2 || !vw || !vh) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(canvas.clientWidth * dpr);
    const h = Math.round(canvas.clientHeight * dpr);
    if (!w || !h) return;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const scale = Math.max(w / vw, h / vh);
    const sw = w / scale;
    const sh = h / scale;
    ctx.drawImage(video, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, w, h);
  };
  draw();
}

function stopPreview() {
  cancelAnimationFrame(previewFrame);
  clearInterval(lumaTimer);
}

/** Mittlere Helligkeit des Kamerabilds (0–255) oder null, solange noch kein Bild da ist. */
function makeLumaMeter() {
  const c = document.createElement('canvas');
  c.width = 32; c.height = 18;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  return () => {
    if (!video || video.readyState < 2 || !video.videoWidth) return null;
    ctx.drawImage(video, 0, 0, c.width, c.height);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    return sum / (d.length / 4);
  };
}

function stopStream() {
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null;
}

// --- Öffentliche Schnittstelle ----------------------------------------------------------------

/**
 * Startet den Scanner im Element mit der ID elementId.
 * onResult(code) wird einmal mit dem ersten sicher erkannten Code aufgerufen,
 * onLight(true), wenn das Licht wegen Dunkelheit von selbst angegangen ist.
 * Liefert { engine, cameras } für die Anzeige.
 */
export async function startScanner(elementId, onResult, { onLight } = {}) {
  if (!isCameraSupported()) {
    throw new Error(window.isSecureContext
      ? 'Dieser Browser unterstützt keine Kamera.'
      : 'Die Kamera geht nur über eine sichere Verbindung (https).');
  }
  await stopScanner();
  const mine = session;

  const region = document.getElementById(elementId);
  region.classList.remove('found', 'live');
  region.innerHTML = `<video playsinline muted autoplay></video><canvas class="scan-view"></canvas>
    <div class="scan-frame" aria-hidden="true"></div>
    <p class="scan-wait">Einen Moment, die Kamera geht an …</p>
    <p class="scan-ok" role="status"></p>`;
  video = region.querySelector('video');
  video.muted = true;

  // Antippen des Bildes stellt neu scharf.
  region.onclick = () => refocus();

  // Erkennung schon laden, während die Kamera aufgeht.
  const enginePromise = nativeEngine().then((native) => native || zxingEngine());
  enginePromise.catch(() => {}); // Fehler kommt unten beim await an

  const track = await openBestCamera();
  startPreview(region.querySelector('.scan-view'));

  const luma = makeLumaMeter();
  let firstFrameAt = 0;
  let visibleAt = 0;
  let darkCount = 0;
  let lightTried = false;
  const checkLight = async () => {
    const value = luma();
    if (value === null) return;
    const now = performance.now();
    if (!firstFrameAt) firstFrameAt = now;
    if (!visibleAt && (value > BLACK_LUMA || now - firstFrameAt > MAX_BLACK_MS)) {
      visibleAt = now;
      region.classList.add('live');
    }
    // Die ersten Bilder sind oft dunkel, bis sich die Kamera eingestellt hat.
    darkCount = value < DARK_LUMA && now - firstFrameAt > 400 ? darkCount + 1 : 0;
    if (darkCount >= 2 && !lightTried) {
      lightTried = true;
      if (await toggleTorch(true) && mine === session) {
        if (visibleAt) visibleAt = performance.now(); // mit Licht nochmal kurz zeigen
        onLight?.(true);
      }
    }
  };
  lumaTimer = setInterval(checkLight, 150);

  backCameras = await listBackCameras().catch(() => []);
  cameraIndex = Math.max(0, backCameras.findIndex((c) => c.deviceId === track.getSettings().deviceId));
  engine = await enginePromise;
  if (mine !== session) throw new DOMException('Scanner geschlossen', 'AbortError');
  running = true;

  let last = null;
  let count = 0;
  const tick = async () => {
    if (!running || mine !== session) return;
    let code = null;
    if (visibleAt && performance.now() - visibleAt >= MIN_PREVIEW_MS) {
      try { code = await engine.detect(video); } catch { code = null; }
    }
    if (!running || mine !== session) return;
    if (code) {
      count = code === last ? count + 1 : 1;
      last = code;
      if (count >= engine.confirmations) {
        running = false;
        stopPreview(); // das Bild mit dem Code bleibt kurz stehen
        region.classList.add('found');
        region.querySelector('.scan-ok').textContent = 'Erkannt';
        if (navigator.vibrate) navigator.vibrate(120);
        setTimeout(() => {
          if (mine !== session) return; // inzwischen geschlossen
          stopScanner();
          onResult(code);
        }, FOUND_MS);
        return;
      }
    }
    loopTimer = setTimeout(tick, engine.confirmations === 1 ? 60 : 30);
  };
  tick();

  return { engine: engine.name, cameras: backCameras.length, label: track.label };
}

/** Wechselt zur nächsten Rückkamera (falls das Handy mehrere hat). */
export async function nextCamera() {
  if (backCameras.length < 2 || !video) return null;
  cameraIndex = (cameraIndex + 1) % backCameras.length;
  const track = await openCamera(backCameras[cameraIndex].deviceId);
  rememberCamera(track);
  return { index: cameraIndex + 1, total: backCameras.length, label: track.label };
}

async function refocus() {
  const track = stream?.getVideoTracks()[0];
  if (!track?.getCapabilities) return;
  const caps = track.getCapabilities();
  try {
    if (caps.focusMode?.includes('single-shot')) await track.applyConstraints({ advanced: [{ focusMode: 'single-shot' }] });
    if (caps.focusMode?.includes('continuous')) await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
  } catch { /* egal */ }
}

export async function stopScanner() {
  session += 1;
  running = false;
  clearTimeout(loopTimer);
  stopPreview();
  stopStream();
  if (video) video.srcObject = null;
}

/** Licht ein/aus, falls das Handy es unterstützt. */
export async function toggleTorch(on) {
  const track = stream?.getVideoTracks()[0];
  if (!track?.getCapabilities || !track.getCapabilities().torch) return false;
  try {
    await track.applyConstraints({ advanced: [{ torch: on }] });
    return true;
  } catch {
    return false;
  }
}
