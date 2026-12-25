// Darstellung: Hinweise, Liste, Filter, Einkaufsliste, Meldungen, Bestätigungen.
// Reine Render-Funktionen, die Ereignisse verdrahtet app.js.

import { escapeHtml, formatDate, formatNumber } from './utils.js';
import {
  CATEGORIES, SORTS, expiryStatus, locationKey, locationLabel, needsRestock, unitLabel,
} from './items.js';

export const $ = (sel, root = document) => root.querySelector(sel);

// --- Hinweise oben (nur wenn etwas zu tun ist) ---------------------------------------

/**
 * info: { expiring, restock, samples, filterText }
 * Jeder Hinweis hat einen klaren Knopf mit Wort, keine Symbole.
 */
export function renderNotices(info) {
  const parts = [];
  if (info.filterText) {
    parts.push(notice('filter', `Es wird nur ein Teil gezeigt: ${info.filterText}.`, 'Alles zeigen', 'show-all'));
  }
  if (info.expiring && !info.filterText) {
    const n = info.expiring;
    parts.push(notice('warn', `${n} ${n === 1 ? 'Sache läuft' : 'Sachen laufen'} bald ab.`, 'Zeigen', 'show-expiring'));
  }
  if (info.restock) {
    const n = info.restock;
    parts.push(`<button class="link-row" data-notice="open-shopping">
      <span>Nachkaufen</span><span class="link-count">${n} ${n === 1 ? 'Sache' : 'Sachen'}</span>
    </button>`);
  }
  if (info.pending) {
    const n = info.pending;
    parts.push(info.online
      ? notice('filter', `${n} gescannte ${n === 1 ? 'Packung wartet' : 'Packungen warten'} auf Erkennung.`, 'Jetzt erkennen', 'sync-pending')
      : notice('sample', `${n} gescannte ${n === 1 ? 'Packung wird' : 'Packungen werden'} erkannt, sobald wieder Internet da ist.`));
  }
  if (info.samples) {
    parts.push(notice('sample', 'Noch sind Beispiel-Sachen in der Liste.', 'Löschen', 'remove-samples'));
  }
  $('#notices').innerHTML = parts.join('');
}

function notice(kind, text, button, action) {
  return `<div class="notice notice-${kind}">
    <p>${escapeHtml(text)}</p>
    ${button ? `<button class="btn" data-notice="${action}">${escapeHtml(button)}</button>` : ''}
  </div>`;
}

// --- Filter-Auswahl im Mehr-Menü ---------------------------------------------------------

export function renderFilterOptions(locations, filters) {
  const locSel = $('#filterLocation');
  const byLoc = new Map();
  for (const l of locations) {
    if (!byLoc.has(l.location)) byLoc.set(l.location, []);
    if (l.area) byLoc.get(l.location).push(l);
  }
  let html = '<option value="">Alle Orte</option>';
  for (const [loc, areas] of byLoc) {
    html += `<option value="${escapeHtml(loc)}␟">${escapeHtml(loc)} (alles)</option>`;
    for (const a of areas) {
      html += `<option value="${escapeHtml(locationKey(a))}">${escapeHtml(locationLabel(a))}</option>`;
    }
  }
  locSel.innerHTML = html;
  locSel.value = filters.location;
  if (locSel.value !== filters.location) locSel.value = '';

  const catSel = $('#filterCategory');
  if (catSel.options.length <= 1) {
    catSel.insertAdjacentHTML('beforeend', CATEGORIES.map((c) => `<option>${escapeHtml(c)}</option>`).join(''));
  }
  catSel.value = filters.category;

  const sortSel = $('#sortBy');
  if (!sortSel.options.length) {
    sortSel.innerHTML = Object.entries(SORTS).map(([k, v]) => `<option value="${k}">${escapeHtml(v.label)}</option>`).join('');
  }
  sortSel.value = filters.sort;

  document.querySelectorAll('input[name="quick"]').forEach((r) => { r.checked = r.value === filters.quick; });
}

// --- Liste -----------------------------------------------------------------------------

export const PLACEHOLDER_NAME = 'Gescannte Packung';

/**
 * grouped: Liste in „Zuerst aufbrauchen“, „Im Vorrat“ und „Aufgebraucht“ teilen
 * (nur bei Sortierung nach Ablaufdatum, ohne Suche).
 */
export function renderList(items, emptyInfo, { grouped = false } = {}) {
  let html;
  if (grouped && items.length) {
    const soon = items.filter((x) => x.quantity > 0 && ['red', 'yellow'].includes(expiryStatus(x).level));
    const rest = items.filter((x) => x.quantity > 0 && !soon.includes(x));
    const empty = items.filter((x) => x.quantity <= 0);
    html = [
      group('Zuerst aufbrauchen', soon),
      group('Im Vorrat', rest),
      group('Aufgebraucht', empty),
    ].join('');
  } else {
    html = items.map(itemHtml).join('');
  }
  $('#itemList').innerHTML = html;
  $('#emptyState').hidden = items.length > 0;
  if (!items.length) {
    $('#emptyTitle').textContent = emptyInfo.total ? 'Nichts gefunden' : 'Die Liste ist noch leer';
    $('#emptyText').textContent = emptyInfo.total
      ? 'Mit der aktuellen Suche wird nichts gefunden.'
      : 'Tippen Sie unten auf „Scannen“, um die erste Sache hinzuzufügen.';
    $('#btnResetFilters').hidden = !emptyInfo.total;
  }
}

function group(title, list) {
  if (!list.length) return '';
  return `<li class="group-head" role="presentation"><h2>${escapeHtml(title)}</h2><span>${list.length}</span></li>`
    + list.map(itemHtml).join('');
}

function itemHtml(it) {
  const exp = expiryStatus(it);
  const restock = needsRestock(it);
  const empty = it.quantity <= 0;
  const dateLine = it.mhd
    ? `Haltbar bis ${formatDate(it.mhd)}${exp.detail ? ` (${exp.detail})` : ''}`
    : '';
  return `
  <li class="item exp-${exp.level}${empty ? ' is-empty' : ''}" data-id="${escapeHtml(it.id)}">
    <button class="item-main" data-action="edit">
      <span class="item-name">${escapeHtml(it.name)}</span>
      <span class="status status-${exp.level}">${escapeHtml(exp.word)}</span>
      ${dateLine ? `<span class="item-line">${escapeHtml(dateLine)}</span>` : ''}
      <span class="item-line muted">${escapeHtml(locationLabel(it))}</span>
      ${it.needsLookup ? '<span class="item-line pending">Wird erkannt, sobald wieder Internet da ist.</span>' : ''}
      ${restock ? '<span class="status status-restock">Nachkaufen</span>' : ''}
    </button>
    <div class="item-tools">
      <button class="tool-btn" data-action="speak">Vorlesen</button>
      <button class="tool-btn" data-action="edit">Ändern</button>
    </div>
    <div class="qty" role="group" aria-label="Menge von ${escapeHtml(it.name)}">
      <button class="qty-btn" data-action="dec" ${empty ? 'disabled' : ''}>Eins weg</button>
      <span class="qty-value" aria-live="polite">
        <strong>${empty ? 'Leer' : formatNumber(it.quantity)}</strong>
        ${empty ? '' : `<small>${escapeHtml(unitLabel(it.quantity, it.unit))}</small>`}
      </span>
      <button class="qty-btn" data-action="inc">Eins dazu</button>
    </div>
  </li>`;
}

/** Aktualisiert nur einen Listeneintrag (bei Eins dazu/weg, Fokus bleibt erhalten). */
export function updateListItem(item) {
  const li = document.querySelector(`.item[data-id="${CSS.escape(item.id)}"]`);
  if (!li) return false;
  const tpl = document.createElement('template');
  tpl.innerHTML = itemHtml(item).trim();
  const next = tpl.content.firstElementChild;
  const focusedAction = document.activeElement?.closest('.item') === li ? document.activeElement.dataset.action : null;
  li.replaceWith(next);
  if (focusedAction) {
    const btn = next.querySelector(`[data-action="${focusedAction}"]`);
    (btn && !btn.disabled ? btn : next.querySelector('[data-action="inc"]')).focus();
  }
  return true;
}

// --- Einkaufsliste -------------------------------------------------------------------

export function renderShopping(groups) {
  const ul = $('#shoppingList');
  $('#btnShareList').hidden = !groups.length;
  if (!groups.length) {
    ul.innerHTML = '<li class="shopping-empty">Es ist von allem genug da.</li>';
    return;
  }
  ul.innerHTML = groups.map((g) => `
    <li class="shopping-item" data-key="${escapeHtml(g.key)}">
      <span class="shopping-text">
        <strong>${escapeHtml(g.name)}</strong>
        <span>${formatNumber(g.missing)} ${escapeHtml(unitLabel(g.missing, g.unit))} kaufen</span>
        <small>Da: ${formatNumber(g.quantity)}, gewünscht: ${formatNumber(g.minStock)}</small>
      </span>
      <button class="btn btn-primary" data-action="bought">Gekauft</button>
    </li>`).join('');
}

export function shoppingText(groups) {
  return 'Einkaufsliste Keller\n' + groups.map((g) => `- ${g.name}: ${formatNumber(g.missing)} ${unitLabel(g.missing, g.unit)}`).join('\n');
}

// --- Meldungen unten (immer mit „Rückgängig“, wenn möglich) ---------------------------------

let currentToast = null;

/**
 * Zeigt eine Meldung. Immer nur eine gleichzeitig, damit nichts überlappt.
 * Mit onUndo erscheint ein großer Knopf „Rückgängig“.
 */
export function toast(message, { onUndo, action, onAction, timeout } = {}) {
  currentToast?.remove(true);
  const host = $('#toastHost');
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.innerHTML = `<span>${escapeHtml(message)}</span>`;
  const label = onUndo ? 'Rückgängig' : action;
  const handler = onUndo || onAction;
  if (label) {
    const btn = document.createElement('button');
    btn.textContent = label;
    btn.addEventListener('click', () => { remove(); handler(); });
    el.appendChild(btn);
  }
  host.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  const t = setTimeout(remove, timeout || (label ? 10000 : 4000));
  const me = { remove };
  currentToast = me;
  function remove(instant) {
    clearTimeout(t);
    if (currentToast === me) currentToast = null;
    if (instant) { el.remove(); return; }
    el.classList.remove('show');
    setTimeout(() => el.remove(), 250);
  }
}

/** Promise-basierte Bestätigung über <dialog>. extraHtml z. B. für Auswahlknöpfe. */
export function confirmDialog({ title = 'Sicher?', text = '', okLabel = 'OK', danger = false, extraHtml = '' }) {
  const dlg = $('#confirmDialog');
  $('#confirmTitle').textContent = title;
  $('#confirmText').textContent = text;
  $('#confirmExtra').innerHTML = extraHtml;
  const ok = $('#confirmOk');
  ok.textContent = okLabel;
  ok.classList.toggle('btn-danger-solid', danger);
  ok.classList.toggle('btn-primary', !danger);
  return new Promise((resolve) => {
    dlg.addEventListener('close', () => {
      const form = dlg.querySelector('form');
      resolve(dlg.returnValue === 'ok' ? Object.fromEntries(new FormData(form)) : null);
    }, { once: true });
    dlg.returnValue = '';
    dlg.showModal();
  });
}

export function openDialog(dlg) {
  if (!dlg.open) dlg.showModal();
}

export function closeDialog(dlg) {
  if (dlg.open) dlg.close();
}

/** Schließen per [data-close]. Kein Schließen per Tipp daneben, damit nichts aus Versehen verloren geht. */
export function wireDialogClosers() {
  document.querySelectorAll('dialog').forEach((dlg) => {
    dlg.addEventListener('click', (e) => {
      if (e.target.closest('[data-close]')) dlg.close();
    });
  });
}
