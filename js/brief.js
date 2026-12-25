// Startseite als „Guten-Tag-Brief“: Begrüßung, ein Satz zum Vorrat und die
// wenigen Sachen, die als Nächstes aufgebraucht werden sollten.
// Reine Darstellung; Ereignisse verdrahtet app.js.

import { $ } from './ui.js';
import { expiryStatus, isExpiringSoon, unitLabel } from './items.js';
import { escapeHtml, formatNumber } from './utils.js';
import { numberWord, stateSentences } from './speech.js';

/** Höchstens so viele Zeilen im Brief, damit es übersichtlich bleibt. */
const MAX_ROWS = 5;
/** Läuft nichts bald ab, trotzdem die nächsten paar zeigen. */
const MIN_ROWS = 3;

const longDay = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });

export function greeting(date = new Date()) {
  const h = date.getHours();
  if (h >= 4 && h < 11) return 'Guten Morgen!';
  if (h >= 11 && h < 18) return 'Guten Tag!';
  return 'Guten Abend!';
}

function byDate(a, b) {
  return (a.mhd || '9999').localeCompare(b.mhd || '9999') || a.name.localeCompare(b.name, 'de');
}

/** Alles, was der Brief braucht, aus der Liste berechnet. */
export function briefData(items) {
  const inStock = items.filter((x) => x.quantity > 0);
  const soon = inStock.filter(isExpiringSoon).sort(byDate);
  let rows = soon.slice(0, MAX_ROWS);
  if (rows.length < MIN_ROWS) {
    const later = inStock.filter((x) => x.mhd && !soon.includes(x)).sort(byDate);
    rows = rows.concat(later.slice(0, MIN_ROWS - rows.length));
  }
  return { total: inStock.length, all: items.length, soon, rows, more: soon.length - Math.min(soon.length, MAX_ROWS) };
}

/** „Seit 4 Tagen abgelaufen“, „Noch 4 Tage gut“, „Heute aufbrauchen“ … */
export function rowInfo(it) {
  const exp = expiryStatus(it);
  let when;
  if (exp.days === null) when = 'Ohne Datum';
  else if (exp.days < 0) when = `Seit ${-exp.days} ${exp.days === -1 ? 'Tag' : 'Tagen'} abgelaufen`;
  else if (exp.days === 0) when = 'Heute aufbrauchen';
  else if (exp.days === 1) when = 'Noch 1 Tag gut';
  else if (exp.days < 60) when = `Noch ${exp.days} Tage gut`;
  else {
    const months = Math.round(exp.days / 30.4);
    when = months >= 24 ? `Noch ${Math.round(months / 12)} Jahre gut` : `Noch ${months} Monate gut`;
  }
  return `${when} · ${formatNumber(it.quantity)} ${unitLabel(it.quantity, it.unit)}`;
}

function sachen(n) {
  return `${n} ${n === 1 ? 'Sache' : 'Sachen'}`;
}

/** Der eine Satz unter der Begrüßung (als HTML, mit Hervorhebung). */
export function summaryHtml(d) {
  if (!d.all) return 'Ihre Liste ist noch leer. Tippen Sie unten auf <strong>Scannen</strong>, um die erste Sache hinzuzufügen.';
  if (!d.total) return 'Im Keller ist gerade alles aufgebraucht.';
  const first = d.total === 1 ? 'Im Keller ist 1 Sache.' : `Im Keller sind ${d.total} Sachen.`;
  if (!d.soon.length) return `${first} Alles ist noch gut haltbar.`;
  const n = d.soon.length;
  return `${first} <strong>${n === 1 ? '1 davon' : `${n} davon`}</strong> sollten Sie sich bald ansehen.`;
}

/** Zum Vorlesen: Begrüßung, Überblick und die Sachen im Brief, Satz für Satz. */
export function speechSentences(d) {
  const out = [greeting()];
  if (!d.all) return [...out, 'Ihre Liste ist noch leer.', 'Tippen Sie unten auf Scannen, um die erste Sache hinzuzufügen.'];
  if (!d.total) return [...out, 'Im Keller ist gerade alles aufgebraucht.'];
  out.push(d.total === 1 ? 'Im Keller ist eine Sache.' : `Im Keller sind ${numberWord(d.total)} Sachen.`);
  const n = d.soon.length;
  if (!n) out.push('Alles ist noch gut haltbar.');
  else out.push(`${n === 1 ? 'Eine' : numberWord(n, { start: true })} davon sollten Sie sich bald ansehen.`);
  d.rows.forEach((it, i) => {
    let intro = 'Dann';
    if (i === 0) intro = n ? 'Zuerst' : 'Als Nächstes dran';
    else if (i === d.rows.length - 1) intro = 'Und zum Schluss';
    out.push(`${intro}: ${it.name}.`, ...stateSentences(it));
  });
  if (d.more > 0) out.push(d.more === 1 ? 'Dazu kommt noch eine weitere Sache.' : `Dazu kommen noch ${numberWord(d.more)} weitere Sachen.`);
  return out;
}

/**
 * Zeichnet Kopf und Brief.
 * full: ganzer Vorrat sichtbar (dann ist der Brief zugeklappt).
 */
export function renderBrief(items, { full }) {
  const d = briefData(items);
  $('#heroDate').textContent = longDay.format(new Date());
  $('#heroGreeting').textContent = greeting();
  $('#heroText').innerHTML = summaryHtml(d);

  $('#briefTitle').textContent = d.soon.length ? 'Als Nächstes aufbrauchen' : 'Als Nächstes dran';
  $('#briefList').innerHTML = d.rows.map((it) => {
    const level = expiryStatus(it).level;
    const name = escapeHtml(it.name);
    return `<li class="brief-item" data-id="${escapeHtml(it.id)}">
      <button class="brief-row" data-action="show">
        <span class="brief-dot dot-${level}" aria-hidden="true"></span>
        <span class="brief-text">
          <span class="brief-name">${name}</span>
          <span class="brief-info">${escapeHtml(rowInfo(it))}</span>
        </span>
      </button>
      <button class="btn brief-minus" data-action="dec" aria-label="${name}: eins weg">Eins weg</button>
    </li>`;
  }).join('');
  $('#briefMore').hidden = d.more <= 0;
  $('#briefMore').textContent = d.more === 1 ? 'Dazu kommt noch 1 Sache, die bald abläuft.' : `Dazu kommen noch ${d.more} Sachen, die bald ablaufen.`;
  $('#briefBody').hidden = full || !d.rows.length;
  $('#btnToggleAll').hidden = !d.all;
  $('#btnToggleAll').textContent = full ? 'Weniger zeigen' : 'Ganzen Vorrat zeigen';
  $('#btnToggleAll').setAttribute('aria-expanded', String(full));
  $('#fullView').hidden = !full;
  return d;
}
