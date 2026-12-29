import { t as txt } from './lingua.js';
export const MAX_SECONDS = 300;

export function ideaTitle(projects = []) {
  const used = new Set(projects.map((row) => row.titolo?.trim().toLowerCase()));
  if (!used.has('idea')) return 'Idea';
  let n = 2;
  while (used.has('idea ' + n)) n++;
  return 'Idea ' + n;
}

export function chatRequest({ p, title, n, existing = false }) {
  const rename = /^Idea(?: [0-9]+)?$/.test(title) ? txt('rinomina il progetto e ', 'rename the project and ') : '';
  const next = existing ? txt('proponi come integrarla nella base', 'suggest how to fit it into the beat') :
    rename + txt('crea la prima base modificabile', 'create the first editable beat in this project');
  return txt(`Chiedi a Claude «Apri “${title}” (${p}) con Roccia MCP, ascolta l’idea ${n}, ${next}.»`,
    `Ask Claude “Open ‘${title}’ (${p}) with Roccia MCP. Listen to idea ${n}, then ${next}.”`);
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
