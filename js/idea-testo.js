import { t as txt } from './lingua.js';
export const MAX_SECONDS = 300;

export function ideaTitle(projects = []) {
  const prefix = txt('Voce', 'Voice');
  const used = new Set(projects.map((row) => row.titolo?.trim().toLowerCase()));
  if (!used.has(prefix.toLowerCase())) return prefix;
  let n = 2;
  while (used.has(prefix.toLowerCase() + ' ' + n)) n++;
  return prefix + ' ' + n;
}

export function chatRequest({ p, title, n, existing = false }) {
  const file = p + '/references/idea-' + n + '.wav';
  const next = existing ? txt('proponi come integrarla nella base', 'suggest how to fit it into the beat') :
    txt('proponi un beat con i suoni che ti indicherò', 'suggest a beat with the sounds I specify');
  return txt(`In chat puoi chiedere «Ho registrato la voce per “${title}” in ${file}. Analizzala e ${next}.»`,
    `Try asking in chat “I recorded vocals for ‘${title}’ in ${file}. Analyze the recording and ${next}.”`);
}

export function clock(seconds) {
  const s = Math.max(0, Math.floor(seconds || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Seconds shown across the drawing: the page fills from the left, then doubles. */
export function visibleSpan(seconds) {
  let span = 15;
  while (span < seconds && span < MAX_SECONDS) span *= 2;
  return Math.min(span, MAX_SECONDS);
}

/** Loudest value in each of `count` equal columns of `seconds`, from peaks `hop` seconds apart. */
export function columns(peaks, head, hop, seconds, count) {
  const out = new Float32Array(count);
  const per = seconds / hop / count;
  for (let i = 0; i < count; i++) {
    const end = Math.min(head, Math.max(Math.floor(i * per) + 1, Math.ceil((i + 1) * per)));
    for (let k = Math.floor(i * per); k < end; k++) if (peaks[k] > out[i]) out[i] = peaks[k];
  }
  return out;
}
