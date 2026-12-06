// Automatische Sicherung, ohne dass jemand etwas tun muss:
// 1) Der Browser wird gebeten, die Daten dauerhaft zu behalten (nicht bei Speichermangel löschen).
// 2) Jeden Tag wird beim ersten Öffnen ein Stand gesichert (die letzten 14 Tage bleiben).
// 3) Eine zweite Kopie liegt im LocalStorage. Ist die Datenbank einmal leer oder kaputt,
//    holt die App die Liste von dort automatisch zurück.
// Grenze: Alles liegt auf demselben Gerät. Gegen Verlust des Handys hilft nur „Sicherung verschicken“.

import * as db from './db.js';
import { downloadFile, todayISO } from './utils.js';

const KEEP_DAYS = 14;
const MIRROR_KEY = 'kellervorrat:mirror';

export async function requestPersistence() {
  try {
    if (navigator.storage?.persisted && await navigator.storage.persisted()) return true;
    if (navigator.storage?.persist) return await navigator.storage.persist();
  } catch { /* nicht unterstützt */ }
  return false;
}

/** Spiegel-Kopie nach jeder Änderung schreiben (klein, synchron, schnell). */
export function mirror(items) {
  try {
    localStorage.setItem(MIRROR_KEY, JSON.stringify({ at: new Date().toISOString(), items }));
  } catch { /* Speicher voll: dann eben nur IndexedDB */ }
}

export function readMirror() {
  try {
    return JSON.parse(localStorage.getItem(MIRROR_KEY) || 'null');
  } catch {
    return null;
  }
}

/** Einmal pro Tag den Stand beim ersten Öffnen sichern. */
export async function dailySnapshot(items) {
  const list = (await db.getMeta('snapshots', [])) || [];
  const today = todayISO();
  if (list.some((s) => s.date === today)) return list;
  if (!items.length) return list;
  list.unshift({ date: today, at: new Date().toISOString(), count: items.length, items });
  const trimmed = list.slice(0, KEEP_DAYS);
  await db.setMeta('snapshots', trimmed);
  return trimmed;
}

export async function listSnapshots() {
  return (await db.getMeta('snapshots', [])) || [];
}

/** Sicherung als Datei verschicken (WhatsApp, E-Mail, Drive …) oder herunterladen. */
export async function shareBackup(items) {
  const name = `kellervorrat-sicherung-${todayISO()}.json`;
  const json = JSON.stringify({ app: 'kellervorrat', version: 1, exportedAt: new Date().toISOString(), items }, null, 2);
  try {
    const file = new File([json], name, { type: 'application/json' });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: 'Kellervorrat Sicherung' });
      return 'shared';
    }
  } catch (err) {
    if (err.name === 'AbortError') return 'aborted';
  }
  downloadFile(name, json, 'application/json');
  return 'downloaded';
}
