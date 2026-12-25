// Einstiegspunkt: Zustand halten, Daten laden, Ereignisse verdrahten.
// Jede Änderung läuft über commit(), damit es immer „Rückgängig“ gibt.

import * as db from './db.js';
import {
  applyFilters, collectLocations, createItem, shoppingList, locationLabel, unitLabel,
} from './items.js';
import { buildSampleItems } from './sample-data.js';
import { lookupBarcode, rememberProduct } from './openfoodfacts.js';
import { startScanner, stopScanner, toggleTorch, nextCamera } from './scanner.js';
import { exportCsv, exportJson, importFile } from './backup.js';
import * as autobackup from './autobackup.js';
import { initForm, openItemForm, applyScanToForm, isFormOpen } from './form.js';
import {
  $, renderNotices, renderFilterOptions, renderList, updateListItem, renderShopping, shoppingText,
  toast, confirmDialog, openDialog, closeDialog, wireDialogClosers,
} from './ui.js';
import { debounce, escapeHtml, formatDate, formatNumber } from './utils.js';
import * as reminders from './reminders.js';
import * as theme from './theme.js';
import * as voiceInput from './voiceinput.js';
import * as fontsize from './fontsize.js';
import { PLACEHOLDER_NAME } from './ui.js';
import { renderBrief } from './brief.js';

const FILTER_KEY = 'kellervorrat:filters';
const THEME_KEY = 'kellervorrat:theme';

const state = {
  items: [],
  filters: { search: '', location: '', category: '', quick: 'all', sort: 'mhd' },
  storage: 'indexedDB',
  full: false, // false = Brief (nur das Wichtigste), true = ganzer Vorrat
};

// --- Start ----------------------------------------------------------------------------

async function main() {
  window.kvReady = true; // alle Teile der App sind geladen (siehe Hinweis in index.html)
  document.getElementById('startHelp')?.remove();
  restoreFilters();
  state.storage = await db.init();

  const seeded = await db.getMeta('seeded', false);
  if (!seeded) {
    // Erster Start: Beispiel-Sachen zum Ausprobieren (oben gibt es „Beispiele löschen“).
    await db.putItems(buildSampleItems());
    await db.setMeta('seeded', true);
  }
  state.items = await db.getAllItems();

  // Datenbank leer, Spiegel-Kopie aber vorhanden? Dann automatisch zurückholen.
  const m = autobackup.readMirror();
  if (seeded && !state.items.length && m?.items?.length) {
    await db.putItems(m.items);
    state.items = await db.getAllItems();
    toast(`Die Liste wurde aus der Sicherung wiederhergestellt (${m.items.length} Sachen).`);
  }
  autobackup.mirror(state.items);
  autobackup.dailySnapshot(state.items);
  autobackup.requestPersistence();

  theme.applyAccent(theme.currentAccent());
  renderSwatches();
  wireDialogClosers();
  initForm({ onSave: saveItem, onDelete: removeItem, onScan: () => openScanner('form') });
  wireEvents();
  updateNetStatus();
  applyHashFilter();
  renderAll();
  reminders.startAutoCheck();
  maybeAskReminders();
  syncPending();
  window.addEventListener('hashchange', () => { applyHashFilter(); renderAll(); });
}

/** Aufruf über eine Benachrichtigung (#bald) zeigt direkt die bald ablaufenden Sachen. */
function applyHashFilter() {
  if (location.hash === '#bald') {
    state.filters.quick = 'expiring';
    state.full = true;
    history.replaceState(null, '', location.pathname + location.search);
  }
}

// --- Rendern -------------------------------------------------------------------------

function noticeInfo() {
  return {
    // Was bald abläuft, steht schon im Brief und oben in der Liste: kein extra Hinweis.
    expiring: 0,
    restock: shoppingList(state.items).length,
    samples: state.items.some((x) => x.sample),
    pending: state.items.filter((x) => x.needsLookup).length,
    online: navigator.onLine,
    filterText: filterText(),
  };
}

function filterText() {
  const f = state.filters;
  const parts = [];
  if (f.quick === 'expiring') parts.push('was bald abläuft');
  if (f.quick === 'restock') parts.push('was nachgekauft werden muss');
  if (f.location) {
    const [loc, area] = f.location.split('␟');
    parts.push(`Ort ${area ? locationLabel({ location: loc, area }) : loc}`);
  }
  if (f.category) parts.push(`Art ${f.category}`);
  return parts.join(', ');
}

/** Ist gerade gefiltert oder gesucht? Dann immer den ganzen Vorrat zeigen. */
function isFiltered() {
  const f = state.filters;
  return !!(f.search || f.location || f.category || f.quick !== 'all');
}

function renderAll() {
  if (isFiltered()) state.full = true;
  renderBrief(state.items, { full: state.full });
  const shop = shoppingList(state.items);
  renderNotices(noticeInfo());
  renderFilterOptions(collectLocations(state.items), state.filters);
  const f = state.filters;
  renderList(applyFilters(state.items, f), { total: state.items.length }, {
    grouped: f.sort === 'mhd' && !f.search && f.quick === 'all',
  });
  $('#shoppingCount').textContent = shop.length ? `${shop.length} Sachen` : 'alles da';
  if ($('#shoppingDialog').open) renderShopping(shop);
  $('#searchClear').hidden = !state.filters.search;
  saveFilters();
}

function saveFilters() {
  const { search, ...rest } = state.filters; // Suchbegriff nicht dauerhaft merken
  localStorage.setItem(FILTER_KEY, JSON.stringify(rest));
}

function restoreFilters() {
  try {
    // Nur die Reihenfolge merken: die App startet immer mit dem Brief, ohne Filter.
    const saved = JSON.parse(localStorage.getItem(FILTER_KEY) || '{}');
    if (saved.sort) state.filters.sort = saved.sort;
  } catch { /* ignorieren */ }
}

// --- Änderungen mit Rückgängig ---------------------------------------------------------

/**
 * changes: [{ before, after }] (null = gibt es nicht).
 * Wendet "after" an, zeigt die Meldung mit „Rückgängig“, das "before" wiederherstellt.
 */
async function commit(changes, message, { fast = false, undoMessage = 'Rückgängig gemacht.' } = {}) {
  await apply(changes.map((c) => c.after), changes.map((c) => c.before), fast);
  toast(message, {
    onUndo: async () => {
      await apply(changes.map((c) => c.before), changes.map((c) => c.after), fast);
      toast(undoMessage);
    },
  });
}

async function apply(targets, sources, fast) {
  const puts = targets.filter(Boolean);
  const deletes = sources.filter((s, i) => s && !targets[i]).map((s) => s.id);
  if (puts.length) await db.putItems(puts);
  for (const id of deletes) await db.deleteItem(id);

  const byId = new Map(state.items.map((x) => [x.id, x]));
  for (const id of deletes) byId.delete(id);
  for (const p of puts) byId.set(p.id, p);
  state.items = [...byId.values()];
  autobackup.mirror(state.items);

  if (fast && puts.length === 1 && updateListItem(puts[0])) {
    renderNotices(noticeInfo());
    renderBrief(state.items, { full: state.full });
  } else {
    renderAll();
  }
}

async function saveItem(item, before) {
  if (item.barcode) rememberProduct(item.barcode, item, PLACEHOLDER_NAME);
  await commit([{ before, after: item }], before ? `„${item.name}“ gespeichert.` : `„${item.name}“ ist jetzt in der Liste.`);
  reminders.runCheck();
}

async function removeItem(item) {
  await commit([{ before: item, after: null }], `„${item.name}“ wurde gelöscht.`);
}

async function changeQuantity(id, delta) {
  const item = state.items.find((x) => x.id === id);
  if (!item) return;
  const next = Math.max(0, Math.round((item.quantity + delta) * 100) / 100);
  if (next === item.quantity) return;
  const updated = { ...item, quantity: next, updatedAt: new Date().toISOString() };
  if (navigator.vibrate) navigator.vibrate(20);
  const msg = next === 0
    ? `„${item.name}“ ist jetzt aufgebraucht.`
    : `${item.name}: jetzt ${formatNumber(next)} ${unitLabel(next, item.unit)}.`;
  await commit([{ before: item, after: updated }], msg, { fast: true });
}

// --- Ereignisse ---------------------------------------------------------------------------

function wireEvents() {
  // Liste: Ändern und Eins dazu / Eins weg
  $('#itemList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const id = btn.closest('.item').dataset.id;
    if (btn.dataset.action === 'inc') changeQuantity(id, 1);
    else if (btn.dataset.action === 'dec') changeQuantity(id, -1);
    else if (btn.dataset.action === 'edit') {
      openItemForm({ item: state.items.find((x) => x.id === id), locations: collectLocations(state.items) });
    }
  });

  // Hinweise oben
  $('#notices').addEventListener('click', (e) => {
    const action = e.target.closest('[data-notice]')?.dataset.notice;
    if (action === 'show-all') resetFilters();
    if (action === 'show-expiring') { state.filters.quick = 'expiring'; state.full = true; renderAll(); window.scrollTo({ top: 0 }); }
    if (action === 'open-shopping') openShopping();
    if (action === 'remove-samples') removeSamples();
    if (action === 'sync-pending') syncPending({ manual: true });
  });

  // Brief: ganzen Vorrat zeigen / weniger zeigen, Zeile antippen
  $('#btnToggleAll').addEventListener('click', () => setFull(!state.full));
  $('#btnBackToBrief').addEventListener('click', () => setFull(false));
  $('#briefList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const id = btn.closest('.brief-item').dataset.id;
    if (btn.dataset.action === 'dec') changeQuantity(id, -1);
    else showItem(id);
  });

  // Suche
  const search = $('#search');
  search.value = state.filters.search;
  search.addEventListener('input', debounce(() => { state.filters.search = search.value; renderAll(); }, 150));
  $('#searchClear').addEventListener('click', () => { search.value = ''; state.filters.search = ''; renderAll(); search.focus(); });
  $('#btnResetFilters').addEventListener('click', resetFilters);

  // Hinzufügen
  $('#fabAdd').addEventListener('click', () => openItemForm({ locations: collectLocations(state.items) }));
  $('#fabScan').addEventListener('click', () => openScanner('new'));

  // Sprechen
  $('#fabSpeak').hidden = !voiceInput.isSupported();
  $('#fabSpeak').addEventListener('click', openVoice);
  $('#btnVoiceDone').addEventListener('click', () => voiceInput.stopListening());
  $('#btnVoiceAgain').addEventListener('click', startListening);
  $('#btnVoiceType').addEventListener('click', () => {
    closeDialog($('#voiceDialog'));
    openItemForm({ locations: collectLocations(state.items) });
  });
  $('#voiceDialog').addEventListener('close', () => voiceInput.stopListening({ discard: true }));

  // Scanner
  $('#scanDialog').addEventListener('close', () => stopScanner());
  $('#manualCodeForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const code = $('#manualCode').value.trim();
    if (code) handleCode(code);
  });
  $('#btnNextCamera').addEventListener('click', async () => {
    const r = await nextCamera().catch(() => null);
    showTorch(false); // die neue Kamera startet ohne Licht
    if (r) $('#scanEngine').textContent = `Kamera ${r.index} von ${r.total}`;
  });
  $('#btnScanManual').addEventListener('click', () => {
    closeDialog($('#scanDialog'));
    if (scanContext === 'new') openItemForm({ locations: collectLocations(state.items) });
  });
  $('#btnTorch').addEventListener('click', async () => {
    const wanted = !torchOn;
    const ok = await toggleTorch(wanted);
    if (!ok) toast('Das Licht lässt sich auf diesem Handy nicht einschalten.');
    showTorch(ok && wanted);
  });

  // Einkaufsliste
  $('#btnShopping').addEventListener('click', () => { closeDialog($('#menuDialog')); openShopping(); });
  $('#shoppingList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action="bought"]');
    if (btn) markBought(btn.closest('.shopping-item').dataset.key);
  });
  $('#btnShareList').addEventListener('click', shareShoppingList);

  // Mehr-Menü: Anzeigen
  $('#btnMenu').addEventListener('click', openMenu);
  document.querySelectorAll('input[name="quick"]').forEach((r) => r.addEventListener('change', () => {
    state.filters.quick = r.value; state.full = true; renderAll();
  }));
  $('#filterLocation').addEventListener('change', (e) => { state.filters.location = e.target.value; state.full = true; renderAll(); });
  $('#filterCategory').addEventListener('change', (e) => { state.filters.category = e.target.value; state.full = true; renderAll(); });
  $('#sortBy').addEventListener('change', (e) => { state.filters.sort = e.target.value; state.full = true; renderAll(); });

  // Darstellung
  document.querySelectorAll('input[name="theme"]').forEach((r) => r.addEventListener('change', () => {
    localStorage.setItem(THEME_KEY, r.value);
    document.documentElement.dataset.theme = r.value;
  }));
  document.querySelectorAll('input[name="size"]').forEach((r) => r.addEventListener('change', () => {
    setFontSize(fontsize.PRESETS[r.value]);
  }));
  $('#fontSizeRange').addEventListener('input', (e) => setFontSize(Number(e.target.value)));
  $('#btnFontSmaller').addEventListener('click', () => setFontSize(fontsize.current() - 1));
  $('#btnFontBigger').addEventListener('click', () => setFontSize(fontsize.current() + 1));

  // Erinnerungen
  $('#reminderToggle').addEventListener('change', onReminderToggle);
  $('#btnAskYes').addEventListener('click', () => answerReminderAsk(true));
  $('#btnAskNo').addEventListener('click', () => answerReminderAsk(false));
  $('#reminderDays').addEventListener('change', async (e) => {
    const s = await reminders.getSettings();
    await reminders.saveSettings({ ...s, days: Number(e.target.value) });
    reminders.runCheck();
  });
  $('#btnTestReminder').addEventListener('click', async () => {
    if (reminders.permission() !== 'granted') { toast('Bitte zuerst die Erinnerungen einschalten.'); return; }
    await reminders.runCheck({ test: true });
  });
  window.addEventListener('kv:open-filter', (e) => {
    state.filters.quick = e.detail;
    state.full = true;
    document.querySelectorAll('dialog[open]').forEach((d) => d.close());
    renderAll();
  });

  // Sicherung
  $('#btnRestore').addEventListener('click', openRestore);
  $('#restoreList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-date]');
    if (btn) restoreSnapshot(btn.dataset.date);
  });
  $('#btnShareBackup').addEventListener('click', async () => {
    const r = await autobackup.shareBackup(state.items);
    if (r === 'downloaded') toast('Die Sicherung wurde als Datei gespeichert.');
  });
  $('#btnExportJson').addEventListener('click', () => { exportJson(state.items); toast('Datei gespeichert.'); });
  $('#btnExportCsv').addEventListener('click', () => { exportCsv(state.items); toast('Tabelle gespeichert.'); });
  $('#importFile').addEventListener('change', onImportFile);
  $('#btnSample').addEventListener('click', addSampleData);
  $('#btnClearAll').addEventListener('click', clearAll);

  window.addEventListener('online', () => { updateNetStatus(); syncPending(); renderAll(); });
  $('#swatches').addEventListener('change', (e) => {
    if (e.target.name === 'accent' && e.target.value !== 'custom') { theme.applyAccent(e.target.value); renderSwatches(); }
  });
  $('#swatches').addEventListener('input', (e) => {
    if (e.target.type === 'color') { theme.applyAccent(e.target.value); markSwatch(); }
  });
  window.addEventListener('offline', updateNetStatus);
}

/** Zwischen Brief und ganzem Vorrat wechseln. Zurück zum Brief setzt Suche und Filter zurück. */
function setFull(full) {
  if (!full) {
    state.filters = { ...state.filters, search: '', location: '', category: '', quick: 'all' };
    $('#search').value = '';
  }
  state.full = full;
  renderAll();
  if (full) $('#btnToggleAll').scrollIntoView({ block: 'start', behavior: 'smooth' });
  else window.scrollTo({ top: 0, behavior: 'smooth' });
}

/** Zeile im Brief angetippt: ganzen Vorrat zeigen und zu dieser Sache springen. */
function showItem(id) {
  state.full = true;
  renderAll();
  let li = document.querySelector(`.item[data-id="${CSS.escape(id)}"]`);
  if (!li) { resetFilters(); li = document.querySelector(`.item[data-id="${CSS.escape(id)}"]`); }
  if (!li) return;
  li.scrollIntoView({ block: 'center', behavior: 'smooth' });
  li.classList.remove('flash');
  void li.offsetWidth; // Animation neu starten
  li.classList.add('flash');
  li.querySelector('.item-main')?.focus({ preventScroll: true });
}

function resetFilters() {
  state.filters = { ...state.filters, search: '', location: '', category: '', quick: 'all' };
  $('#search').value = '';
  renderAll();
}

function updateNetStatus() {
  $('#offlineNote').hidden = navigator.onLine;
}

// --- Scannen ---------------------------------------------------------------------------

let scanContext = 'new'; // 'new' = von der Startseite, 'form' = aus der Eingabemaske

let torchOn = false;

function showTorch(on) {
  torchOn = on;
  $('#btnTorch').textContent = on ? 'Licht aus' : 'Licht an';
}

async function openScanner(context) {
  scanContext = context;
  $('#manualCode').value = '';
  $('#scanMsg').textContent = 'Kamera wird gestartet …';
  $('#scanEngine').textContent = '';
  $('#btnTorch').hidden = true;
  $('#btnNextCamera').hidden = true;
  showTorch(false);
  $('#btnScanManual').hidden = context === 'form';
  $('#scanRegion').hidden = false;
  $('#scanDialog details').open = false;
  openDialog($('#scanDialog'));
  try {
    const info = await startScanner('scanRegion', handleCode, { onLight: showTorch });
    $('#scanMsg').textContent = 'Strichcode in den Rahmen halten, etwa eine Handbreit entfernt. Bild antippen stellt scharf.';
    $('#scanEngine').textContent = `${info.engine}${info.cameras > 1 ? ` · ${info.cameras} Kameras` : ''}`;
    $('#btnTorch').hidden = false;
    $('#btnNextCamera').hidden = info.cameras < 2;
  } catch (err) {
    if (err?.name === 'AbortError') return; // Scanner wurde schon wieder geschlossen
    console.warn(err);
    const denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
    $('#scanMsg').textContent = denied
      ? 'Die Kamera ist nicht erlaubt. Bitte in Chrome oben links auf das Schloss tippen und „Kamera“ erlauben. Oder die Zahlen unten eintippen.'
      : 'Die Kamera lässt sich nicht starten. Bitte die Zahlen unter dem Strichcode unten eintippen.';
    $('#scanRegion').hidden = true;
    $('#scanDialog details').open = true;
  }
}

async function handleCode(code) {
  closeDialog($('#scanDialog'));
  const barcode = code.replace(/\s/g, '');

  if (scanContext === 'form' && isFormOpen()) {
    const res = await lookupBarcode(barcode);
    applyScanToForm(barcode, res.product);
    return;
  }

  // Schon in der Liste? Dann nur noch Menge buchen.
  const existing = state.items
    .filter((x) => x.barcode === barcode)
    .sort((a, b) => (a.mhd || '9999').localeCompare(b.mhd || '9999'));
  if (existing.length) {
    showExistsDialog(existing, barcode);
    return;
  }

  if (navigator.onLine) toast('Einen Moment, die Packung wird gesucht …', { timeout: 2000 });
  const res = await lookupBarcode(barcode);
  const offline = !res.found && (res.source === 'offline' || res.source === 'error');
  openItemForm({
    prefill: res.product
      ? { ...res.product, barcode, quantity: 1 }
      : { barcode, ...(offline ? { name: PLACEHOLDER_NAME, needsLookup: true } : {}) },
    hint: hintFor(res),
    title: res.product ? 'Gefunden' : 'Neu hinzufügen',
    locations: collectLocations(state.items),
  });
}

function hintFor(res) {
  if (res.found) {
    // Ohne Internet kann das Produktbild nicht geladen werden: dann einfach ausblenden.
    const img = res.product.imageUrl && navigator.onLine
      ? `<img src="${escapeHtml(res.product.imageUrl)}" alt="" loading="lazy" onerror="this.remove()">`
      : '';
    return `${img}<span>Bitte nur noch Anzahl und Datum prüfen, dann auf <strong>Fertig</strong> tippen.</span>`;
  }
  if (res.source === 'offline' || res.source === 'error') {
    return '<span>Gerade kein Internet. Tippen Sie einfach auf <strong>Fertig</strong>: Die App merkt sich den Strichcode und trägt den Namen nach, sobald wieder Internet da ist.</span>';
  }
  return '<span>Diese Packung ist unbekannt. Bitte schreiben Sie selbst, was es ist.</span>';
}

function showExistsDialog(existing, barcode) {
  const first = existing[0];
  const total = existing.reduce((s, x) => s + x.quantity, 0);
  $('#existsText').textContent = `„${first.name}“ ist schon da: ${formatNumber(total)} ${unitLabel(total, first.unit)}.`;
  const dlg = $('#existsDialog');
  const close = () => closeDialog(dlg);
  $('#btnExistsPlus').onclick = async () => { close(); await changeQuantity(first.id, 1); };
  $('#btnExistsMinus').onclick = async () => {
    close();
    const withStock = existing.find((x) => x.quantity > 0);
    if (!withStock) { toast('Davon ist nichts mehr da.'); return; }
    await changeQuantity(withStock.id, -1);
  };
  $('#btnExistsNew').onclick = () => {
    close();
    const { id, createdAt, updatedAt, mhd, quantity, ...rest } = first;
    openItemForm({
      prefill: { ...rest, barcode, quantity: 1, mhd: '' },
      title: 'Neue Packung',
      hint: '<span>Bitte das Datum der neuen Packung auswählen.</span>',
      locations: collectLocations(state.items),
    });
  };
  openDialog(dlg);
}

// --- Offline gescannte Codes später erkennen ----------------------------------------------

let syncing = false;

/** Sucht für Packungen, die ohne Internet gescannt wurden, die Produktdaten nach. */
async function syncPending({ manual = false } = {}) {
  if (syncing || !navigator.onLine) {
    if (manual) toast('Gerade ist kein Internet da. Es wird später automatisch versucht.');
    return;
  }
  const pending = state.items.filter((x) => x.needsLookup && x.barcode);
  if (!pending.length) return;
  syncing = true;
  const recognized = [];
  try {
    for (const it of pending) {
      const res = await lookupBarcode(it.barcode, { skipCache: true });
      if (res.source === 'offline' || res.source === 'error') break; // Netz weg: später nochmal
      const current = state.items.find((x) => x.id === it.id);
      if (!current) continue;
      const p = res.product || {};
      const usePlaceholder = current.name === PLACEHOLDER_NAME;
      const updated = createItem({
        ...current,
        name: usePlaceholder && p.name ? p.name : current.name,
        brand: current.brand || p.brand || '',
        category: current.category === 'Sonstiges' && p.category ? p.category : current.category,
        needsLookup: false,
      });
      await db.putItem(updated);
      state.items[state.items.indexOf(current)] = updated;
      if (res.found && usePlaceholder) recognized.push(updated.name);
      if (res.found) rememberProduct(updated.barcode, updated, PLACEHOLDER_NAME);
    }
  } finally {
    syncing = false;
  }
  autobackup.mirror(state.items);
  renderAll();
  if (recognized.length) {
    toast(recognized.length === 1
      ? `Erkannt: ${recognized[0]}.`
      : `${recognized.length} Packungen erkannt: ${recognized.join(', ')}.`, { timeout: 8000 });
  } else if (manual) {
    toast('Diese Packungen sind leider unbekannt. Tippen Sie auf „Ändern“, um den Namen einzutragen.', { timeout: 8000 });
  }
}

// --- Eingabe per Sprache ---------------------------------------------------------------------

const VOICE_ERRORS = {
  offline: 'Gerade ist kein Internet da. Zum Sprechen braucht das Handy Internet. Bitte tippen Sie es ein.',
  network: 'Das Internet ist hier zu schwach zum Sprechen. Bitte noch einmal versuchen oder eintippen.',
  'not-allowed': 'Das Mikrofon ist nicht erlaubt. Bitte in Chrome oben links auf das Schloss tippen und „Mikrofon“ erlauben.',
  'audio-capture': 'Das Mikrofon geht gerade nicht. Bitte tippen Sie es ein.',
  'no-speech': 'Ich habe nichts gehört. Bitte noch einmal versuchen.',
};

function openVoice() {
  openDialog($('#voiceDialog'));
  startListening();
}

function showVoiceError(code) {
  $('#voiceDialog').classList.remove('listening');
  $('#voiceMsg').textContent = VOICE_ERRORS[code === 'service-not-allowed' ? 'not-allowed' : code]
    || 'Das hat nicht geklappt. Bitte noch einmal versuchen oder eintippen.';
  $('#btnVoiceDone').hidden = true;
  $('#btnVoiceAgain').hidden = false;
}

function startListening() {
  $('#voiceText').textContent = '';
  if (!navigator.onLine) { showVoiceError('offline'); return; }
  $('#voiceDialog').classList.add('listening');
  $('#voiceMsg').textContent = 'Sprechen Sie jetzt.';
  $('#btnVoiceDone').hidden = false;
  $('#btnVoiceAgain').hidden = true;
  voiceInput.listen({
    onText: (text) => { $('#voiceText').textContent = `„${text}“`; },
    onDone: handleSpoken,
    onError: showVoiceError,
  });
}

function handleSpoken(text) {
  const locations = collectLocations(state.items);
  const said = voiceInput.parseSpoken(text, { locations });
  if (!said.name) {
    showVoiceError('no-name');
    $('#voiceMsg').textContent = 'Ich habe nicht verstanden, was es ist. Bitte noch einmal versuchen.';
    return;
  }
  closeDialog($('#voiceDialog'));
  // Gibt es die Sache schon? Dann Art, Einheit und Platz von dort übernehmen.
  const known = state.items.find((x) => x.name.toLocaleLowerCase('de-DE') === said.name.toLocaleLowerCase('de-DE'));
  const base = known
    ? { name: known.name, brand: known.brand, category: known.category, unit: known.unit, location: known.location, area: known.area }
    : {};
  openItemForm({
    prefill: { ...base, ...said, ...(known ? { name: known.name } : {}) },
    title: 'Bitte prüfen',
    hint: `<span>Gehört: „${escapeHtml(text)}“. Stimmt alles? Dann auf <strong>Fertig</strong> tippen.</span>`,
    locations,
  });
}

// --- Farbe ------------------------------------------------------------------------------------

function renderSwatches() {
  const current = theme.currentAccent().toLowerCase();
  const isPreset = theme.PRESETS.some((p) => p.seed === current);
  $('#swatches').innerHTML = theme.PRESETS.map((p) => `
    <label class="swatch">
      <input type="radio" name="accent" value="${p.seed}" ${p.seed === current ? 'checked' : ''}>
      <span class="dot" style="background:${theme.presetSwatch(p.seed)}"></span>
      <span class="name">${escapeHtml(p.name)}</span>
    </label>`).join('') + `
    <label class="swatch swatch-custom">
      <input type="radio" name="accent" value="custom" ${isPreset ? '' : 'checked'} tabindex="-1">
      <input type="color" value="${isPreset ? '#2a7de1' : escapeHtml(current)}" aria-label="Eigene Farbe wählen">
      <span class="dot" style="${isPreset ? '' : `background:${theme.presetSwatch(current)}`}"></span>
      <span class="name">Eigene Farbe</span>
    </label>`;
}

function markSwatch() {
  const custom = $('#swatches .swatch-custom');
  custom.querySelector('input[type=radio]').checked = true;
  custom.querySelector('.dot').style.background = theme.presetSwatch(theme.currentAccent());
}

// --- Einkaufsliste -----------------------------------------------------------------------

function openShopping() {
  renderShopping(shoppingList(state.items));
  openDialog($('#shoppingDialog'));
}

async function markBought(key) {
  const group = shoppingList(state.items).find((g) => g.key === key);
  if (!group) return;
  // Auf die frischeste Packung buchen.
  const target = [...group.items].sort((a, b) => (b.mhd || '').localeCompare(a.mhd || ''))[0];
  const updated = createItem({ ...target, quantity: target.quantity + group.missing });
  await commit([{ before: target, after: updated }], `${group.name}: ${formatNumber(group.missing)} dazu.`);
}

async function shareShoppingList() {
  const text = shoppingText(shoppingList(state.items));
  try {
    if (navigator.share) {
      await navigator.share({ title: 'Einkaufsliste', text });
      return;
    }
    await navigator.clipboard.writeText(text);
    toast('Die Liste wurde kopiert.');
  } catch (err) {
    if (err.name !== 'AbortError') toast('Verschicken hat nicht geklappt.');
  }
}

// --- Mehr-Menü ----------------------------------------------------------------------------

async function openMenu() {
  document.querySelectorAll('input[name="theme"]').forEach((r) => { r.checked = r.value === (localStorage.getItem(THEME_KEY) || 'auto'); });
  showFontSize(fontsize.current());
  renderFilterOptions(collectLocations(state.items), state.filters);
  updateReminderStatus();
  const snaps = await autobackup.listSnapshots();
  $('#backupStatus').textContent = snaps.length
    ? `Die Liste wird jeden Tag automatisch gesichert. Letzte Sicherung: ${formatDate(snaps[0].date)}.`
    : 'Die Liste wird jeden Tag automatisch gesichert.';
  openDialog($('#menuDialog'));
}

function setFontSize(px) {
  showFontSize(fontsize.set(px));
}

/** Schieber, Wort und feste Stufen auf die aktuelle Größe bringen. */
function showFontSize(px) {
  $('#fontSizeRange').value = String(px);
  $('#fontSizeValue').textContent = fontsize.label(px);
  $('#btnFontSmaller').disabled = px <= fontsize.MIN;
  $('#btnFontBigger').disabled = px >= fontsize.MAX;
  document.querySelectorAll('input[name="size"]').forEach((r) => { r.checked = fontsize.PRESETS[r.value] === px; });
}

/** Einmal freundlich fragen, ob die App an das MHD erinnern soll. */
async function maybeAskReminders() {
  if (!reminders.isSupported() || reminders.permission() === 'denied') return;
  if (await db.getMeta('reminderAsked', false)) return;
  const s = await reminders.getSettings();
  if (s.enabled && reminders.permission() === 'granted') return;
  $('#reminderAsk').hidden = false;
}

async function answerReminderAsk(yes) {
  $('#reminderAsk').hidden = true;
  await db.setMeta('reminderAsked', true);
  if (!yes) {
    toast('In Ordnung. Sie können es jederzeit unter „Mehr“ bei „Erinnerungen“ einschalten.', { timeout: 8000 });
    return;
  }
  const res = await reminders.enable((await reminders.getSettings()).days);
  if (res.ok) toast('Erinnerungen sind eingeschaltet. Die App gibt eine Woche vorher Bescheid.', { timeout: 8000 });
  else if (res.reason === 'denied') toast('Das Handy hat Nachrichten nicht erlaubt. Sie können es später unter „Mehr“ nochmal versuchen.', { timeout: 10000 });
  else toast('Dieses Handy kann leider keine Nachrichten zeigen.', { timeout: 8000 });
}

async function onReminderToggle(e) {
  const days = Number($('#reminderDays').value);
  if (e.target.checked) {
    const res = await reminders.enable(days);
    if (!res.ok) {
      e.target.checked = false;
      toast(res.reason === 'denied'
        ? 'Nachrichten sind im Browser gesperrt. Bitte in den Einstellungen der Seite erlauben.'
        : 'Dieses Handy oder dieser Browser kann keine Nachrichten zeigen.', { timeout: 8000 });
    } else {
      toast('Erinnerungen sind eingeschaltet.');
    }
  } else {
    await reminders.disable();
    toast('Erinnerungen sind ausgeschaltet.');
  }
  updateReminderStatus();
}

async function updateReminderStatus() {
  const s = await reminders.getSettings();
  const perm = reminders.permission();
  $('#reminderToggle').checked = s.enabled && perm === 'granted';
  $('#reminderDays').value = String(s.days);
  let text;
  if (!reminders.isSupported()) text = 'Auf diesem Gerät nicht möglich.';
  else if (perm === 'denied') text = 'Im Browser gesperrt. Bitte in den Einstellungen der Seite erlauben.';
  else if (!s.enabled || perm !== 'granted') text = 'Ausgeschaltet.';
  else if (await reminders.hasBackgroundSync()) text = 'Eingeschaltet. Die App prüft auch, wenn sie geschlossen ist.';
  else text = 'Eingeschaltet. Die App prüft jedes Mal, wenn sie geöffnet wird.';
  $('#reminderStatus').textContent = text;
}

// --- Sicherung ----------------------------------------------------------------------------

async function openRestore() {
  const snaps = await autobackup.listSnapshots();
  $('#restoreList').innerHTML = snaps.length
    ? snaps.map((s) => `
      <li><button class="btn btn-big menu-row" data-date="${escapeHtml(s.date)}">
        <span>Stand vom ${escapeHtml(formatDate(s.date))}</span><span class="pill">${s.count} Sachen</span>
      </button></li>`).join('')
    : '<li class="muted">Noch keine Sicherung vorhanden. Die erste entsteht morgen beim Öffnen.</li>';
  closeDialog($('#menuDialog'));
  openDialog($('#restoreDialog'));
}

async function restoreSnapshot(date) {
  const snap = (await autobackup.listSnapshots()).find((s) => s.date === date);
  if (!snap) return;
  const ok = await confirmDialog({
    title: 'Diesen Stand zurückholen?',
    text: `Die Liste wird so, wie sie am ${formatDate(date)} war (${snap.count} Sachen). Das lässt sich danach rückgängig machen.`,
    okLabel: 'Zurückholen',
  });
  if (!ok) return;
  closeDialog($('#restoreDialog'));
  await replaceAll(snap.items, `Der Stand vom ${formatDate(date)} ist zurückgeholt.`);
}

/** Ganze Liste austauschen, mit Rückgängig. */
async function replaceAll(newItems, message) {
  const old = state.items;
  const newIds = new Set(newItems.map((x) => x.id));
  const changes = [
    ...old.filter((x) => !newIds.has(x.id)).map((x) => ({ before: x, after: null })),
    ...newItems.map((x) => ({ before: old.find((o) => o.id === x.id) || null, after: x })),
  ];
  await commit(changes, message);
}

async function onImportFile(e) {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  let items;
  try {
    items = await importFile(file);
  } catch (err) {
    toast(err.message || 'Die Datei ließ sich nicht einlesen.');
    return;
  }
  const answer = await confirmDialog({
    title: 'Datei einlesen',
    text: `In „${file.name}“ stehen ${items.length} Sachen.`,
    okLabel: 'Einlesen',
    extraHtml: `
      <div class="stack radio-stack">
        <label><input type="radio" name="mode" value="merge" checked> Zur Liste dazunehmen</label>
        <label><input type="radio" name="mode" value="replace"> Liste ersetzen</label>
      </div>`,
  });
  if (!answer) return;
  closeDialog($('#menuDialog'));
  if (answer.mode === 'replace') {
    await replaceAll(items, `${items.length} Sachen eingelesen.`);
  } else {
    const changes = items.map((x) => ({ before: state.items.find((o) => o.id === x.id) || null, after: x }));
    await commit(changes, `${items.length} Sachen eingelesen.`);
  }
}

async function addSampleData() {
  closeDialog($('#menuDialog'));
  const items = buildSampleItems();
  await commit(items.map((x) => ({ before: null, after: x })), `${items.length} Beispiel-Sachen hinzugefügt.`);
}

async function removeSamples() {
  const samples = state.items.filter((x) => x.sample);
  await commit(samples.map((x) => ({ before: x, after: null })), 'Die Beispiel-Sachen sind gelöscht.');
}

async function clearAll() {
  const ok = await confirmDialog({
    title: 'Ganze Liste löschen?',
    text: 'Alle Sachen werden aus der Liste entfernt. Direkt danach können Sie das noch rückgängig machen.',
    okLabel: 'Alles löschen',
    danger: true,
  });
  if (!ok) return;
  closeDialog($('#menuDialog'));
  await commit(state.items.map((x) => ({ before: x, after: null })), 'Die Liste ist jetzt leer.');
}

// Der Service Worker wird in index.html angemeldet (auch wenn ein Modul fehlt).

main().catch((err) => {
  console.error(err);
  toast('Beim Starten ist ein Fehler passiert: ' + (err.message || err), { timeout: 10000 });
});
