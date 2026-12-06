// Einstiegspunkt: Zustand halten, Daten laden, Ereignisse verdrahten.

import * as db from './db.js';
import {
  applyFilters, collectLocations, createItem, shoppingList, stats,
} from './items.js';
import { buildSampleItems } from './sample-data.js';
import { lookupBarcode, rememberProduct } from './openfoodfacts.js';
import { startScanner, stopScanner, toggleTorch } from './scanner.js';
import { exportCsv, exportJson, importFile } from './backup.js';
import { initForm, openItemForm, applyScanToForm, isFormOpen } from './form.js';
import {
  $, renderStats, renderFilterOptions, renderList, updateListItem, renderShopping, shoppingText,
  toast, confirmDialog, openDialog, closeDialog, wireDialogClosers,
} from './ui.js';
import { debounce, escapeHtml, formatNumber } from './utils.js';
import * as reminders from './reminders.js';

const FILTER_KEY = 'kellervorrat:filters';
const THEME_KEY = 'kellervorrat:theme';

const state = {
  items: [],
  filters: { search: '', location: '', category: '', quick: 'all', sort: 'mhd' },
  storage: 'indexedDB',
};

// --- Start ----------------------------------------------------------------------------

async function main() {
  restoreFilters();
  state.storage = await db.init();

  // Beim allerersten Öffnen Beispieldaten anlegen, damit sofort getestet werden kann.
  const seeded = await db.getMeta('seeded', false);
  if (!seeded) {
    await db.putItems(buildSampleItems());
    await db.setMeta('seeded', true);
  }
  state.items = await db.getAllItems();

  wireDialogClosers();
  initForm({ onSave: saveItem, onDelete: removeItem, onScan: () => openScanner('form') });
  wireEvents();
  updateNetStatus();
  applyHashFilter();
  renderAll();
  registerServiceWorker();
  reminders.startAutoCheck();
  window.addEventListener('hashchange', () => { applyHashFilter(); renderAll(); });
}

/** Aufruf über eine Benachrichtigung (#bald) zeigt direkt die bald ablaufenden Artikel. */
function applyHashFilter() {
  if (location.hash === '#bald') {
    state.filters.quick = 'expiring';
    history.replaceState(null, '', location.pathname + location.search);
  }
}

// --- Rendern -------------------------------------------------------------------------

function renderAll() {
  const s = stats(state.items);
  s.restockGroups = shoppingList(state.items).length;
  renderStats(s, state.filters.quick);
  renderFilterOptions(collectLocations(state.items), state.filters);
  renderList(applyFilters(state.items, state.filters), state.items.length);
  if ($('#shoppingDialog').open) renderShopping(shoppingList(state.items));
  saveFilters();
}

function renderCountsOnly() {
  const s = stats(state.items);
  s.restockGroups = shoppingList(state.items).length;
  renderStats(s, state.filters.quick);
}

function saveFilters() {
  const { search, ...rest } = state.filters; // Suchbegriff nicht dauerhaft merken
  localStorage.setItem(FILTER_KEY, JSON.stringify(rest));
}

function restoreFilters() {
  try {
    Object.assign(state.filters, JSON.parse(localStorage.getItem(FILTER_KEY) || '{}'));
  } catch { /* ignorieren */ }
}

// --- Datenänderungen -------------------------------------------------------------------

async function saveItem(item, { isNew }) {
  await db.putItem(item);
  const i = state.items.findIndex((x) => x.id === item.id);
  if (i >= 0) state.items[i] = item; else state.items.push(item);
  if (item.barcode) rememberProduct(item.barcode, item);
  renderAll();
  reminders.runCheck();
  toast(isNew ? `„${item.name}" angelegt` : 'Gespeichert');
}

async function removeItem(item) {
  await db.deleteItem(item.id);
  state.items = state.items.filter((x) => x.id !== item.id);
  renderAll();
  toast(`„${item.name}" gelöscht`, {
    action: 'Rückgängig',
    timeout: 6000,
    onAction: async () => {
      await db.putItem(item);
      state.items.push(item);
      renderAll();
    },
  });
}

async function changeQuantity(id, delta) {
  const item = state.items.find((x) => x.id === id);
  if (!item) return;
  const next = Math.max(0, Math.round((item.quantity + delta) * 100) / 100);
  if (next === item.quantity) return;
  const updated = { ...item, quantity: next, updatedAt: new Date().toISOString() };
  await db.putItem(updated);
  state.items[state.items.indexOf(item)] = updated;
  if (!updateListItem(updated)) renderAll();
  renderCountsOnly();
  if (navigator.vibrate) navigator.vibrate(15);
  if (next === 0) toast(`„${item.name}" ist aufgebraucht`);
}

// --- Ereignisse ---------------------------------------------------------------------------

function wireEvents() {
  // Liste: Bearbeiten und +1/−1 per Event-Delegation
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

  // Dashboard-Kacheln als Schnellfilter
  document.querySelectorAll('.stat').forEach((b) => b.addEventListener('click', () => {
    state.filters.quick = b.dataset.quick;
    renderAll();
  }));

  // Suche und Filter
  $('#search').value = state.filters.search;
  $('#search').addEventListener('input', debounce((e) => {
    state.filters.search = e.target.value;
    renderAll();
  }, 120));
  $('#filterLocation').addEventListener('change', (e) => { state.filters.location = e.target.value; renderAll(); });
  $('#filterCategory').addEventListener('change', (e) => { state.filters.category = e.target.value; renderAll(); });
  $('#sortBy').addEventListener('change', (e) => { state.filters.sort = e.target.value; renderAll(); });
  $('#btnResetFilters').addEventListener('click', resetFilters);

  // Schnellaktionen
  $('#fabAdd').addEventListener('click', () => openItemForm({ locations: collectLocations(state.items) }));
  $('#fabScan').addEventListener('click', () => openScanner('new'));

  // Scanner-Dialog
  $('#scanDialog').addEventListener('close', () => stopScanner());
  $('#manualCodeForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const code = $('#manualCode').value.trim();
    if (code) handleCode(code);
  });
  $('#btnScanManual').addEventListener('click', () => {
    closeDialog($('#scanDialog'));
    if (scanContext === 'new') openItemForm({ locations: collectLocations(state.items) });
  });
  let torchOn = false;
  $('#btnTorch').addEventListener('click', async () => {
    torchOn = !torchOn;
    const ok = await toggleTorch(torchOn);
    if (!ok) { torchOn = false; toast('Licht wird auf diesem Gerät nicht unterstützt'); }
  });

  // Einkaufsliste
  $('#btnShopping').addEventListener('click', () => {
    renderShopping(shoppingList(state.items));
    openDialog($('#shoppingDialog'));
  });
  $('#shoppingList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action="bought"]');
    if (btn) markBought(btn.closest('.shopping-item').dataset.key);
  });
  $('#btnShareList').addEventListener('click', shareShoppingList);

  // Menü
  $('#btnMenu').addEventListener('click', openMenu);
  document.querySelectorAll('input[name="theme"]').forEach((r) => r.addEventListener('change', () => setTheme(r.value)));
  $('#btnExportJson').addEventListener('click', () => { exportJson(state.items); toast('JSON-Backup erstellt'); });
  $('#btnExportCsv').addEventListener('click', () => { exportCsv(state.items); toast('CSV exportiert'); });
  $('#importFile').addEventListener('change', onImportFile);
  $('#btnSample').addEventListener('click', addSampleData);
  $('#btnClearAll').addEventListener('click', clearAll);

  // Erinnerungen
  $('#reminderToggle').addEventListener('change', onReminderToggle);
  $('#reminderDays').addEventListener('change', async (e) => {
    const s = await reminders.getSettings();
    await reminders.saveSettings({ ...s, days: Number(e.target.value) });
    reminders.runCheck();
  });
  $('#btnTestReminder').addEventListener('click', async () => {
    if (reminders.permission() !== 'granted') { toast('Bitte zuerst Erinnerungen einschalten'); return; }
    await reminders.runCheck({ test: true });
  });
  window.addEventListener('kv:open-filter', (e) => {
    state.filters.quick = e.detail;
    document.querySelectorAll('dialog[open]').forEach((d) => d.close());
    renderAll();
  });

  window.addEventListener('online', updateNetStatus);
  window.addEventListener('offline', updateNetStatus);
}

function resetFilters() {
  state.filters = { ...state.filters, search: '', location: '', category: '', quick: 'all' };
  $('#search').value = '';
  renderAll();
}

function updateNetStatus() {
  $('#netStatus').textContent = navigator.onLine ? 'Online' : 'Offline · alles funktioniert lokal';
  document.body.classList.toggle('is-offline', !navigator.onLine);
}

// --- Barcode-Ablauf ---------------------------------------------------------------------------

let scanContext = 'new'; // 'new' = vom Startbildschirm, 'form' = aus der Eingabemaske

async function openScanner(context) {
  scanContext = context;
  $('#manualCode').value = '';
  $('#scanMsg').textContent = 'Kamera wird gestartet …';
  $('#btnTorch').hidden = true;
  $('#btnScanManual').hidden = context === 'form';
  openDialog($('#scanDialog'));
  try {
    await startScanner('scanRegion', handleCode);
    $('#scanMsg').textContent = 'Barcode in den Rahmen halten.';
    $('#btnTorch').hidden = false;
  } catch (err) {
    console.warn(err);
    $('#scanMsg').textContent = `${err.message || 'Kamera nicht verfügbar.'} Du kannst den Code unten eintippen.`;
  }
}

async function handleCode(code) {
  closeDialog($('#scanDialog'));
  const barcode = code.replace(/\s/g, '');

  if (scanContext === 'form' && isFormOpen()) {
    const res = await lookupWithFeedback(barcode);
    applyScanToForm(barcode, res.product);
    return;
  }

  // Schon im Vorrat? Dann schnell buchen statt neu anlegen.
  const existing = state.items
    .filter((x) => x.barcode === barcode)
    .sort((a, b) => (a.mhd || '9999').localeCompare(b.mhd || '9999'));
  if (existing.length) {
    showExistsDialog(existing, barcode);
    return;
  }

  const res = await lookupWithFeedback(barcode);
  openItemForm({
    prefill: res.product ? { ...res.product, barcode, quantity: 1 } : { barcode },
    hint: hintFor(res),
    locations: collectLocations(state.items),
  });
}

async function lookupWithFeedback(barcode) {
  if (navigator.onLine) toast('Suche Produktdaten …', { timeout: 1500 });
  return lookupBarcode(barcode);
}

function hintFor(res) {
  if (res.found && res.source === 'online') {
    const img = res.product.imageUrl ? `<img src="${escapeHtml(res.product.imageUrl)}" alt="" loading="lazy">` : '';
    return `${img}<span>Gefunden bei <strong>Open Food Facts</strong>${res.product.packageSize ? ` · ${escapeHtml(res.product.packageSize)}` : ''}. Bitte Menge und MHD prüfen.</span>`;
  }
  if (res.found && res.source === 'cache') return '<span>Aus deinen gespeicherten Produkten übernommen.</span>';
  if (res.source === 'offline') return '<span>Offline: Produktdaten konnten nicht geladen werden. Bitte von Hand ausfüllen. Der Barcode wird gemerkt.</span>';
  return '<span>Produkt nicht in Open Food Facts gefunden. Bitte von Hand ausfüllen. Der Barcode wird gemerkt.</span>';
}

function showExistsDialog(existing, barcode) {
  const first = existing[0];
  const total = existing.reduce((s, x) => s + x.quantity, 0);
  $('#existsText').textContent = `„${first.name}" ist ${existing.length > 1 ? `in ${existing.length} Chargen ` : ''}vorhanden: ${formatNumber(total)} ${first.unit}. Die Buchung betrifft die Charge mit dem frühesten MHD.`;
  const dlg = $('#existsDialog');
  const close = () => closeDialog(dlg);
  $('#btnExistsPlus').onclick = async () => { close(); await changeQuantity(first.id, 1); toast(`+1 ${first.name}`); };
  $('#btnExistsMinus').onclick = async () => {
    close();
    const withStock = existing.find((x) => x.quantity > 0);
    if (!withStock) { toast('Kein Bestand zum Entnehmen'); return; }
    await changeQuantity(withStock.id, -1);
    toast(`−1 ${first.name}`);
  };
  $('#btnExistsNew').onclick = () => {
    close();
    const { id, createdAt, updatedAt, mhd, quantity, ...rest } = first;
    openItemForm({
      prefill: { ...rest, barcode, quantity: 1, mhd: '' },
      hint: '<span>Neue Charge: bitte das MHD der neuen Packung eintragen.</span>',
      locations: collectLocations(state.items),
    });
  };
  openDialog(dlg);
}

// --- Einkaufsliste ---------------------------------------------------------------------------

async function markBought(key) {
  const group = shoppingList(state.items).find((g) => g.key === key);
  if (!group) return;
  // Auf die Charge mit dem spätesten MHD buchen (die frischeste Packung).
  const target = [...group.items].sort((a, b) => (b.mhd || '').localeCompare(a.mhd || ''))[0];
  const updated = createItem({ ...target, quantity: target.quantity + group.missing });
  await db.putItem(updated);
  state.items[state.items.findIndex((x) => x.id === target.id)] = updated;
  renderAll();
  renderShopping(shoppingList(state.items));
  toast(`${group.name}: +${formatNumber(group.missing)} ${group.unit}`, {
    action: 'MHD anpassen',
    timeout: 6000,
    onAction: () => {
      closeDialog($('#shoppingDialog'));
      openItemForm({ item: updated, locations: collectLocations(state.items) });
    },
  });
}

async function shareShoppingList() {
  const text = shoppingText(shoppingList(state.items));
  try {
    if (navigator.share) {
      await navigator.share({ title: 'Einkaufsliste', text });
      return;
    }
    await navigator.clipboard.writeText(text);
    toast('Einkaufsliste kopiert');
  } catch (err) {
    if (err.name !== 'AbortError') toast('Teilen nicht möglich');
  }
}

// --- Menü, Theme, Backup ----------------------------------------------------------------------

async function onReminderToggle(e) {
  const days = Number($('#reminderDays').value);
  if (e.target.checked) {
    const res = await reminders.enable(days);
    if (!res.ok) {
      e.target.checked = false;
      toast(res.reason === 'denied'
        ? 'Benachrichtigungen sind blockiert. Bitte in den Browser-Einstellungen für diese Seite erlauben.'
        : 'Dieser Browser unterstützt keine Benachrichtigungen (HTTPS nötig).', { timeout: 7000 });
    } else {
      toast(res.background ? 'Erinnerungen an, auch im Hintergrund' : 'Erinnerungen an');
    }
  } else {
    await reminders.disable();
    toast('Erinnerungen aus');
  }
  updateReminderStatus();
}

async function updateReminderStatus() {
  const s = await reminders.getSettings();
  const perm = reminders.permission();
  $('#reminderToggle').checked = s.enabled && perm === 'granted';
  $('#reminderDays').value = String(s.days);
  let text;
  if (!reminders.isSupported()) text = 'Nicht verfügbar: braucht HTTPS und einen Browser mit Benachrichtigungen.';
  else if (perm === 'denied') text = 'Im Browser blockiert. Erlaube Benachrichtigungen in den Website-Einstellungen.';
  else if (!s.enabled || perm !== 'granted') text = 'Aus.';
  else if (await reminders.hasBackgroundSync()) text = 'An. Prüft beim Öffnen und etwa täglich im Hintergrund.';
  else text = 'An. Prüft, sobald du die App öffnest. Für Hintergrund-Prüfung die App installieren (Chrome).';
  $('#reminderStatus').textContent = text;
}

function openMenu() {
  updateReminderStatus();
  const theme = localStorage.getItem(THEME_KEY) || 'auto';
  document.querySelectorAll('input[name="theme"]').forEach((r) => { r.checked = r.value === theme; });
  $('#storageInfo').textContent = `${state.items.length} Einträge, gespeichert lokal auf diesem Gerät (${state.storage === 'indexedDB' ? 'IndexedDB' : 'LocalStorage'}). Mach ab und zu ein Backup.`;
  openDialog($('#menuDialog'));
}

function setTheme(theme) {
  localStorage.setItem(THEME_KEY, theme);
  document.documentElement.dataset.theme = theme;
}

async function onImportFile(e) {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  let items;
  try {
    items = await importFile(file);
  } catch (err) {
    toast(err.message || 'Import fehlgeschlagen');
    return;
  }
  const answer = await confirmDialog({
    title: 'Daten importieren',
    text: `${items.length} Artikel in „${file.name}" gefunden. Wie sollen sie übernommen werden?`,
    okLabel: 'Importieren',
    extraHtml: `
      <div class="stack radio-stack">
        <label><input type="radio" name="mode" value="merge" checked> Zusammenführen (gleiche IDs werden aktualisiert)</label>
        <label><input type="radio" name="mode" value="replace"> Alles ersetzen (aktueller Bestand wird gelöscht)</label>
      </div>`,
  });
  if (!answer) return;
  if (answer.mode === 'replace') await db.clearItems();
  await db.putItems(items);
  state.items = await db.getAllItems();
  closeDialog($('#menuDialog'));
  renderAll();
  toast(`${items.length} Artikel importiert`);
}

async function addSampleData() {
  const items = buildSampleItems();
  await db.putItems(items);
  state.items.push(...items);
  closeDialog($('#menuDialog'));
  renderAll();
  toast(`${items.length} Beispielartikel hinzugefügt`);
}

async function clearAll() {
  const ok = await confirmDialog({
    title: 'Alle Artikel löschen?',
    text: 'Der komplette Bestand auf diesem Gerät wird entfernt. Exportiere vorher ein Backup, wenn du die Daten behalten willst.',
    okLabel: 'Alles löschen',
    danger: true,
  });
  if (!ok) return;
  await db.clearItems();
  state.items = [];
  closeDialog($('#menuDialog'));
  renderAll();
  toast('Alle Artikel gelöscht');
}

// --- Offline (Service Worker) -------------------------------------------------------------------

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Service Worker:', err));
}

main().catch((err) => {
  console.error(err);
  toast('Fehler beim Start: ' + (err.message || err), { timeout: 10000 });
});
