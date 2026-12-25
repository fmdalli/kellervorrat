// Service Worker:
// 1) hält die App-Dateien offline vor (App-Shell, Cache-First)
// 2) prüft das MHD und zeigt Erinnerungen (beim Öffnen der App und per Periodic Background Sync)
// Bei Änderungen am Code VERSION erhöhen, dann lädt die App die neuen Dateien.

const VERSION = 'v10';
const CACHE = `kellervorrat-${VERSION}`;
// Jede neue Datei der App hier eintragen, sonst fehlt sie ohne Internet.
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/styles.css',
  './js/app.js',
  './js/db.js',
  './js/items.js',
  './js/ui.js',
  './js/form.js',
  './js/scanner.js',
  './js/openfoodfacts.js',
  './js/backup.js',
  './js/sample-data.js',
  './js/reminders.js',
  './js/autobackup.js',
  './js/theme.js',
  './js/speech.js',
  './js/voice.js',
  './vendor/stimme/worker.js',
  './vendor/stimme/sherpa-onnx-tts.js',
  './vendor/stimme/sherpa-onnx-wasm.js',
  './js/brief.js',
  './js/fontsize.js',
  './js/utils.js',
  './vendor/zxing.min.js',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/badge-96.png',
];

self.addEventListener('install', (event) => {
  // cache: 'reload' holt jede Datei frisch vom Server (nicht aus dem Browser-Zwischenspeicher),
  // damit nach einem Update wirklich die neuen Dateien offline bereitliegen.
  event.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('kellervorrat-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Fremde Anfragen (Open Food Facts, Produktbilder) nicht abfangen.
  if (url.origin !== self.location.origin) return;
  // Die großen Stimm-Dateien verwaltet js/voice.js in einem eigenen Speicher, der Updates überlebt.
  if (url.pathname.includes('/vendor/stimme/daten/')) return;

  event.respondWith(
    caches.match(req, { ignoreSearch: true, cacheName: CACHE }).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      }).catch(() => (req.mode === 'navigate'
        ? caches.match('./index.html', { cacheName: CACHE })
        : Response.error()));
    })
  );
});

// --- MHD-Erinnerungen ----------------------------------------------------------------

self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'mhd-check') event.waitUntil(checkReminders());
});

self.addEventListener('message', (event) => {
  const type = event.data && event.data.type;
  if (type === 'check-reminders') event.waitUntil(checkReminders());
  if (type === 'test-reminder') event.waitUntil(showTest());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL('./#bald', self.registration.scope).href;
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = all.find((c) => c.url.startsWith(self.registration.scope));
    if (client) {
      client.postMessage({ type: 'open-filter', filter: 'expiring' });
      return client.focus();
    }
    return self.clients.openWindow(target);
  })());
});

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('kellervorrat', 1);
    // Existiert die Datenbank noch nicht, nichts anlegen (das macht die App selbst).
    req.onupgradeneeded = () => req.transaction.abort();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbGet(db, store, key) {
  return new Promise((resolve, reject) => {
    const r = db.transaction(store).objectStore(store)[key === undefined ? 'getAll' : 'get'](key);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function idbPutMeta(db, key, value) {
  return new Promise((resolve, reject) => {
    const t = db.transaction('meta', 'readwrite');
    t.objectStore('meta').put({ key, value });
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

function daysUntil(iso) {
  const [y, m, d] = String(iso).split('-').map(Number);
  if (!y || !m || !d) return null;
  const now = new Date();
  now.setHours(12, 0, 0, 0);
  return Math.round((new Date(y, m - 1, d, 12) - now) / 86400000);
}

function dueText(days) {
  if (days < 0) return `abgelaufen seit ${-days} ${days === -1 ? 'Tag' : 'Tagen'}`;
  if (days === 0) return 'läuft heute ab';
  if (days === 1) return 'läuft morgen ab';
  return `noch ${days} Tage`;
}

/**
 * Zeigt pro Artikel und Stufe genau einmal eine Erinnerung:
 * Stufe "bald" (MHD in ≤ X Tagen) und Stufe "abgelaufen".
 * Mehrere fällige Artikel werden zu einer Benachrichtigung zusammengefasst.
 */
async function checkReminders() {
  if (Notification.permission !== 'granted') return;
  let db;
  try { db = await openDb(); } catch { return; }
  try {
    const settingsRow = await idbGet(db, 'meta', 'reminders');
    const settings = Object.assign({ enabled: false, days: 7 }, settingsRow && settingsRow.value);
    if (!settings.enabled) return;

    const items = await idbGet(db, 'items');
    const sentRow = await idbGet(db, 'meta', 'remindersSent');
    const sent = (sentRow && sentRow.value) || {};
    const nextSent = {};
    const due = [];

    for (const it of items) {
      if (!it.mhd || !(it.quantity > 0)) continue;
      const days = daysUntil(it.mhd);
      if (days === null || days > settings.days) continue;
      const stage = days < 0 ? 'abgelaufen' : 'bald';
      const key = `${it.id}|${it.mhd}|${stage}`;
      nextSent[key] = sent[key] || Date.now();
      if (!sent[key]) due.push({ it, days });
    }
    // Nur Einträge für noch fällige Artikel behalten (räumt Gelöschtes/Verbrauchtes auf).
    await idbPutMeta(db, 'remindersSent', nextSent);
    if (!due.length) return;

    due.sort((a, b) => a.days - b.days);
    const title = due.length === 1
      ? `MHD: ${due[0].it.name}`
      : `${due.length} Artikel laufen bald ab`;
    const lines = due.slice(0, 6).map(({ it, days }) =>
      `${it.name} (${it.area || it.location}): ${dueText(days)}`);
    if (due.length > 6) lines.push(`… und ${due.length - 6} weitere`);

    await self.registration.showNotification(title, {
      body: lines.join('\n'),
      tag: 'mhd-reminder',
      renotify: true,
      icon: 'icons/icon-192.png',
      badge: 'icons/badge-96.png',
      lang: 'de',
      data: { url: './#bald' },
    });
  } finally {
    db.close();
  }
}

function showTest() {
  return self.registration.showNotification('Kellervorrat: Test', {
    body: 'So sehen MHD-Erinnerungen aus. Tippen öffnet die Liste „Bald ablaufend“.',
    tag: 'mhd-test',
    icon: 'icons/icon-192.png',
    badge: 'icons/badge-96.png',
    lang: 'de',
  });
}
