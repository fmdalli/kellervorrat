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

const ZXING_SRC = 'vendor/zxing.min.js';
const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf'];

let stream = null;
let video = null;
let running = false;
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
  stream = await navigator.mediaDevices.getUserMedia(constraintsFor(deviceId));
  const track = stream.getVideoTracks()[0];
  await improveTrack(track);
  video.srcObject = stream;
  await video.play().catch(() => {});
  return track;
}

function stopStream() {
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null;
}

// --- Öffentliche Schnittstelle ----------------------------------------------------------------

/**
 * Startet den Scanner im Element mit der ID elementId.
 * onResult(code) wird einmal mit dem ersten sicher erkannten Code aufgerufen.
 * Liefert { engine, cameras } für die Anzeige.
 */
export async function startScanner(elementId, onResult) {
  if (!isCameraSupported()) {
    throw new Error(window.isSecureContext
      ? 'Dieser Browser unterstützt keine Kamera.'
      : 'Die Kamera geht nur über eine sichere Verbindung (https).');
  }
  await stopScanner();

  const region = document.getElementById(elementId);
  region.classList.remove('found');
  region.innerHTML = '<video playsinline muted autoplay></video><div class="scan-frame" aria-hidden="true"></div>';
  video = region.querySelector('video');

  // Antippen des Bildes stellt neu scharf.
  region.onclick = () => refocus();

  let track = await openCamera(null);

  // Nach der Freigabe kennen wir die Kamera-Namen: Hauptkamera wählen, falls eine andere offen ist.
  backCameras = await listBackCameras().catch(() => []);
  const currentId = track.getSettings().deviceId;
  if (backCameras.length > 1 && backCameras[0].deviceId && backCameras[0].deviceId !== currentId) {
    try { track = await openCamera(backCameras[0].deviceId); } catch { track = await openCamera(null); }
  }
  cameraIndex = Math.max(0, backCameras.findIndex((c) => c.deviceId === track.getSettings().deviceId));

  engine = (await nativeEngine()) || (await zxingEngine());
  running = true;

  let last = null;
  let count = 0;
  const tick = async () => {
    if (!running) return;
    let code = null;
    if (video.readyState >= 2) {
      try { code = await engine.detect(video); } catch { code = null; }
    }
    if (!running) return;
    if (code) {
      count = code === last ? count + 1 : 1;
      last = code;
      if (count >= engine.confirmations) {
        running = false;
        region.classList.add('found');
        if (navigator.vibrate) navigator.vibrate(120);
        setTimeout(() => { stopScanner(); onResult(code); }, 150);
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
  running = false;
  clearTimeout(loopTimer);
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
