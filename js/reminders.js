// MHD-Erinnerungen ohne Server.
// Die eigentliche Prüfung läuft im Service Worker (sw.js), damit sie
// 1) beim Öffnen der App und 2) per Periodic Background Sync im Hintergrund
// dieselbe Logik nutzt. Hier: Einstellungen, Berechtigung, Anstoßen der Prüfung.

import * as db from './db.js';

export const DEFAULT_SETTINGS = { enabled: false, days: 7 };
const SYNC_TAG = 'mhd-check';

export async function getSettings() {
  return { ...DEFAULT_SETTINGS, ...((await db.getMeta('reminders', {})) || {}) };
}

export async function saveSettings(settings) {
  await db.setMeta('reminders', settings);
}

export function isSupported() {
  return 'Notification' in window && 'serviceWorker' in navigator && window.isSecureContext;
}

export function permission() {
  return 'Notification' in window ? Notification.permission : 'unsupported';
}

/** Schaltet Erinnerungen ein. Liefert { ok, reason }. */
export async function enable(days) {
  if (!isSupported()) return { ok: false, reason: 'unsupported' };
  let perm = Notification.permission;
  if (perm === 'default') perm = await Notification.requestPermission();
  if (perm !== 'granted') return { ok: false, reason: 'denied' };
  await saveSettings({ enabled: true, days });
  const background = await registerPeriodicSync();
  await runCheck();
  return { ok: true, background };
}

export async function disable() {
  const s = await getSettings();
  await saveSettings({ ...s, enabled: false });
  try {
    const reg = await navigator.serviceWorker.ready;
    if (reg.periodicSync) await reg.periodicSync.unregister(SYNC_TAG);
  } catch { /* egal */ }
}

/**
 * Periodic Background Sync: Chrome/Android, nur bei installierter App.
 * Der Browser entscheidet selbst, wie oft (meist ca. einmal täglich, wenn das Handy online ist).
 */
async function registerPeriodicSync() {
  try {
    const reg = await navigator.serviceWorker.ready;
    if (!reg.periodicSync) return false;
    const status = await navigator.permissions.query({ name: 'periodic-background-sync' });
    if (status.state !== 'granted') return false;
    await reg.periodicSync.register(SYNC_TAG, { minInterval: 12 * 60 * 60 * 1000 });
    return true;
  } catch {
    return false;
  }
}

export async function hasBackgroundSync() {
  try {
    const reg = await navigator.serviceWorker.ready;
    if (!reg.periodicSync) return false;
    return (await reg.periodicSync.getTags()).includes(SYNC_TAG);
  } catch {
    return false;
  }
}

/** Bittet den Service Worker, fällige Erinnerungen zu zeigen. */
export async function runCheck({ test = false } = {}) {
  if (!isSupported() || Notification.permission !== 'granted') return;
  const s = await getSettings();
  if (!s.enabled && !test) return;
  const reg = await withTimeout(navigator.serviceWorker.ready, 4000);
  if (!reg || !reg.active) return;
  reg.active.postMessage({ type: test ? 'test-reminder' : 'check-reminders' });
}

/** Beim Start und bei jeder Rückkehr in die App prüfen. Bei geöffneter App nach Mitternacht erneut. */
export function startAutoCheck() {
  runCheck();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') runCheck();
  });
  setInterval(runCheck, 60 * 60 * 1000);
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data?.type === 'open-filter') window.dispatchEvent(new CustomEvent('kv:open-filter', { detail: e.data.filter }));
    });
  }
}

function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise((r) => setTimeout(() => r(null), ms))]);
}
