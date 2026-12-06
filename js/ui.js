// Darstellung: Liste, Dashboard, Filter, Einkaufsliste, Toasts, Bestätigungen.
// Reine Render-Funktionen, die Ereignisse verdrahtet app.js.

import { escapeHtml, formatDate, formatNumber } from './utils.js';
import {
  CATEGORIES, SORTS, expiryStatus, locationKey, locationLabel, needsRestock,
} from './items.js';

export const $ = (sel, root = document) => root.querySelector(sel);

// --- Dashboard ---------------------------------------------------------------------

export function renderStats(s, quick) {
  $('#statTotal').textContent = s.total;
  $('#statExpiring').textContent = s.expiring;
  $('#statRestock').textContent = s.restock;
  document.querySelectorAll('.stat').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.quick === quick)));
  const badge = $('#shoppingBadge');
  badge.textContent = s.restockGroups;
  badge.hidden = !s.restockGroups;
}

// --- Filter-Auswahl ---------------------------------------------------------------------

export function renderFilterOptions(locations, filters) {
  const locSel = $('#filterLocation');
  const byLoc = new Map();
  for (const l of locations) {
    if (!byLoc.has(l.location)) byLoc.set(l.location, []);
    if (l.area) byLoc.get(l.location).push(l);
  }
  let html = '<option value="">Alle Lagerorte</option>';
  for (const [loc, areas] of byLoc) {
    html += `<option value="${escapeHtml(loc)}\u241F">${escapeHtml(loc)} (alle)</option>`;
    for (const a of areas) {
      html += `<option value="${escapeHtml(locationKey(a))}">  ${escapeHtml(locationLabel(a))}</option>`;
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
    sortSel.innerHTML = Object.entries(SORTS).map(([k, v]) => `<option value="${k}">Sortierung: ${escapeHtml(v.label)}</option>`).join('');
  }
  sortSel.value = filters.sort;
}

// --- Liste ---------------------------------------------------------------------------

const CATEGORY_ICONS = {
  Getränke: '🥤', Konserven: '🥫', Trockenwaren: '🌾', Tiefkühl: '❄️', Sonstiges: '📦',
};

export function renderList(items, totalCount) {
  const list = $('#itemList');
  list.innerHTML = items.map(itemHtml).join('');
  $('#emptyState').hidden = items.length > 0;
  $('#resultInfo').textContent = items.length === totalCount
    ? `${totalCount} ${totalCount === 1 ? 'Eintrag' : 'Einträge'}`
    : `${items.length} von ${totalCount} Einträgen`;
}

function itemHtml(it) {
  const exp = expiryStatus(it);
  const restock = needsRestock(it);
  const empty = it.quantity <= 0;
  const mhdText = it.mhd ? `MHD ${formatDate(it.mhd)} · ${exp.label}` : 'Kein MHD';
  return `
  <li class="item exp-${exp.level}${empty ? ' is-empty' : ''}" data-id="${escapeHtml(it.id)}">
    <button class="item-main" data-action="edit" aria-label="${escapeHtml(it.name)} bearbeiten">
      <span class="item-icon" aria-hidden="true">${CATEGORY_ICONS[it.category] || '📦'}</span>
      <span class="item-text">
        <span class="item-name">${escapeHtml(it.name)}${it.brand ? ` <span class="item-brand">${escapeHtml(it.brand)}</span>` : ''}</span>
        <span class="item-meta">${escapeHtml(locationLabel(it))}</span>
        <span class="item-mhd"><span class="dot" aria-hidden="true"></span>${escapeHtml(mhdText)}</span>
        ${restock ? `<span class="tag tag-restock">Unter Mindestbestand (${formatNumber(it.minStock)})</span>` : ''}
      </span>
    </button>
    <div class="qty" role="group" aria-label="Menge ${escapeHtml(it.name)}">
      <button class="qty-btn" data-action="dec" aria-label="Eins entnehmen" ${empty ? 'disabled' : ''}>−</button>
      <span class="qty-value"><strong>${formatNumber(it.quantity)}</strong><small>${escapeHtml(it.unit)}</small></span>
      <button class="qty-btn" data-action="inc" aria-label="Eins hinzufügen">+</button>
    </div>
  </li>`;
}

/** Aktualisiert nur einen Listeneintrag (schnell bei +1/−1, Fokus bleibt erhalten). */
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

// --- Einkaufsliste -----------------------------------------------------------------

export function renderShopping(groups) {
  const ul = $('#shoppingList');
  if (!groups.length) {
    ul.innerHTML = '<li class="shopping-empty">Alles da. Kein Artikel liegt unter dem Mindestbestand. 🎉</li>';
    $('#btnShareList').hidden = true;
    return;
  }
  $('#btnShareList').hidden = false;
  ul.innerHTML = groups.map((g) => `
    <li class="shopping-item" data-key="${escapeHtml(g.key)}">
      <span class="shopping-text">
        <strong>${escapeHtml(g.name)}</strong>
        <small>${escapeHtml(g.category)} · Bestand ${formatNumber(g.quantity)} / Ziel ${formatNumber(g.minStock)} ${escapeHtml(g.unit)}</small>
      </span>
      <span class="shopping-missing">${formatNumber(g.missing)} ${escapeHtml(g.unit)}</span>
      <button class="btn btn-small" data-action="bought" aria-label="${escapeHtml(g.name)} gekauft, Bestand auffüllen">Gekauft</button>
    </li>`).join('');
}

export function shoppingText(groups) {
  return 'Einkaufsliste Kellervorrat\n' + groups.map((g) => `- ${g.name}: ${formatNumber(g.missing)} ${g.unit}`).join('\n');
}

// --- Toasts & Dialoge ------------------------------------------------------------------

export function toast(message, { action, onAction, timeout = 4000 } = {}) {
  const host = $('#toastHost');
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<span>${escapeHtml(message)}</span>`;
  if (action) {
    const btn = document.createElement('button');
    btn.textContent = action;
    btn.addEventListener('click', () => { onAction?.(); remove(); });
    el.appendChild(btn);
  }
  host.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  const t = setTimeout(remove, timeout);
  function remove() {
    clearTimeout(t);
    el.classList.remove('show');
    setTimeout(() => el.remove(), 250);
  }
}

/** Promise-basierte Bestätigung über <dialog>. extraHtml z. B. für Optionen. */
export function confirmDialog({ title = 'Sicher?', text = '', okLabel = 'OK', danger = false, extraHtml = '' }) {
  const dlg = $('#confirmDialog');
  $('#confirmTitle').textContent = title;
  $('#confirmText').textContent = text;
  $('#confirmExtra').innerHTML = extraHtml;
  const ok = $('#confirmOk');
  ok.textContent = okLabel;
  ok.classList.toggle('btn-danger', danger);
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

/** Schließen per [data-close] und per Klick auf den Hintergrund. */
export function wireDialogClosers() {
  document.querySelectorAll('dialog').forEach((dlg) => {
    dlg.addEventListener('click', (e) => {
      if (e.target.closest('[data-close]')) { dlg.close(); return; }
      if (e.target === dlg) {
        const r = dlg.getBoundingClientRect();
        const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
        if (!inside) dlg.close();
      }
    });
  });
}
