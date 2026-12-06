// Vorlesen mit der Sprachausgabe des Handys (funktioniert auch ohne Internet,
// wenn eine deutsche Stimme auf dem Gerät installiert ist).

import { expiryStatus, unitLabel, locationLabel } from './items.js';
import { formatNumber } from './utils.js';

const longDate = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'long', year: 'numeric' });

export function isSupported() {
  return 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
}

function germanVoice() {
  const voices = speechSynthesis.getVoices();
  return voices.find((v) => v.lang === 'de-DE' && v.localService)
    || voices.find((v) => v.lang?.startsWith('de'))
    || null;
}

/** Satz für einen Artikel, z. B. „Passierte Tomaten. 3 Packungen. Haltbar bis 26. Dezember 2026. Bald aufbrauchen, noch 21 Tage.“ */
export function itemSentence(it) {
  const parts = [it.name + '.'];
  parts.push(it.quantity > 0 ? `${formatNumber(it.quantity)} ${unitLabel(it.quantity, it.unit)}.` : 'Ist aufgebraucht.');
  if (it.mhd) {
    const [y, m, d] = it.mhd.split('-').map(Number);
    const exp = expiryStatus(it);
    parts.push(`Haltbar bis ${longDate.format(new Date(y, m - 1, d, 12))}.`);
    parts.push(`${exp.word}${exp.detail ? `, ${exp.detail}` : ''}.`);
  } else {
    parts.push('Ohne Haltbarkeitsdatum.');
  }
  parts.push(`Steht in: ${locationLabel(it).replace(' – ', ', ')}.`);
  return parts.join(' ');
}

/** Spricht den Text. onEnd wird am Ende (oder bei Abbruch) aufgerufen. */
export function speak(text, onEnd) {
  if (!isSupported()) return false;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'de-DE';
  u.rate = 0.9; // etwas langsamer, gut verständlich
  const voice = germanVoice();
  if (voice) u.voice = voice;
  u.onend = () => onEnd?.();
  u.onerror = () => onEnd?.();
  speechSynthesis.speak(u);
  return true;
}

export function stop() {
  if (isSupported()) speechSynthesis.cancel();
}

export function isSpeaking() {
  return isSupported() && speechSynthesis.speaking;
}

// Manche Browser laden die Stimmen erst nach einem Moment.
if (isSupported()) speechSynthesis.getVoices();
