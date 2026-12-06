// Barcode-Scanner über die Kamera.
// Nutzt html5-qrcode (liegt lokal in /vendor, funktioniert also offline).
// Wo der Browser die native BarcodeDetector API hat (Chrome auf Android),
// verwendet html5-qrcode diese automatisch, das ist schneller.

const VENDOR_SRC = 'vendor/html5-qrcode.min.js';
let libPromise = null;
let scanner = null;
let running = false;

function loadLibrary() {
  if (window.Html5Qrcode) return Promise.resolve();
  if (libPromise) return libPromise;
  libPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = VENDOR_SRC;
    s.onload = () => resolve();
    s.onerror = () => { libPromise = null; reject(new Error('Scanner-Bibliothek konnte nicht geladen werden')); };
    document.head.appendChild(s);
  });
  return libPromise;
}

export function isCameraSupported() {
  return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) && window.isSecureContext;
}

/**
 * Startet den Scanner im Element mit der ID elementId.
 * onResult(code) wird einmal mit dem ersten erkannten Code aufgerufen.
 */
export async function startScanner(elementId, onResult) {
  if (!isCameraSupported()) {
    throw new Error(window.isSecureContext
      ? 'Dieser Browser unterstützt keinen Kamerazugriff.'
      : 'Kamera braucht HTTPS (oder localhost).');
  }
  await loadLibrary();
  await stopScanner();

  const { Html5Qrcode, Html5QrcodeSupportedFormats: F } = window;
  scanner = new Html5Qrcode(elementId, {
    verbose: false,
    formatsToSupport: [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.CODE_128, F.CODE_39, F.ITF, F.QR_CODE],
    experimentalFeatures: { useBarCodeDetectorIfSupported: true },
  });

  let done = false;
  await scanner.start(
    { facingMode: 'environment' },
    {
      fps: 12,
      qrbox: (w, h) => {
        const width = Math.min(w * 0.85, 360);
        return { width, height: Math.min(h * 0.5, width * 0.6) };
      },
      aspectRatio: 1.333,
    },
    (decodedText) => {
      if (done) return;
      done = true;
      if (navigator.vibrate) navigator.vibrate(80);
      stopScanner().finally(() => onResult(decodedText.trim()));
    },
    () => {} // Einzelbilder ohne Treffer ignorieren
  );
  running = true;
}

export async function stopScanner() {
  if (scanner && running) {
    try {
      await scanner.stop();
    } catch (err) {
      console.warn(err);
    }
  }
  if (scanner) {
    try { scanner.clear(); } catch { /* bereits geleert */ }
  }
  running = false;
  scanner = null;
}

/** Taschenlampe ein/aus, falls das Gerät es unterstützt. */
export async function toggleTorch(on) {
  if (!scanner || !running) return false;
  try {
    const caps = scanner.getRunningTrackCameraCapabilities();
    const torch = caps.torchFeature();
    if (!torch.isSupported()) return false;
    await torch.apply(on);
    return true;
  } catch {
    return false;
  }
}
