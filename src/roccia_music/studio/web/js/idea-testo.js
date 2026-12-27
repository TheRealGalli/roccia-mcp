// What a recorded idea says, in plain words and simple numbers. No DOM and no audio here.
import { fmtNum, keyToItalian } from './model.js';

export const MAX_SECONDS = 300;
export const PROMPT = 'Parla, canticchia, fai la batteria con la bocca.';

/** One colour per kind of segment: the same three inks used in Tela. */
export const KINDS = {
  speech: { label: 'Parole', ink: '#D9D2C7' },
  melody: { label: 'Melodia', ink: '#62B8F2' },
  beatbox: { label: 'Batteria', ink: '#FF6A1A' },
  unclear: { label: 'Da chiarire', ink: '#8F887F' },
};

const DRUMS = [['kick', 'Cassa'], ['snare', 'Rullante'], ['clap', 'Clap'], ['hat', 'Hi-hat'], ['open_hat', 'Hi-hat aperto'],
  ['tom', 'Tom'], ['other', 'Altro']];

const ROLES = { bass: 'basso', lead: 'melodia', chords: 'accordi', drums: 'batteria', kick: 'cassa', snare: 'rullante',
  hat: 'hi-hat', vocal: 'voce' };
const LINES = { clap: 'clap', open_hat: 'hi-hat aperto', perc: 'percussioni', tom: 'tom', motif: 'motivo', pad: 'tappeto', crash: 'piatto' };

/** The genres the engine has a template for (checked against skill/roccia-music/references/genres by the tests). */
export const STYLES = [
  ['acid-house', 'Acid house'], ['afrobeats', 'Afrobeats'], ['amapiano', 'Amapiano'], ['baile-funk', 'Baile funk'],
  ['boom-bap', 'Boom bap'], ['cinematic-ballad', 'Ballad da film'], ['city-pop', 'City pop'], ['drift-phonk', 'Drift phonk'],
  ['epic-japanese-trap', 'Trap epica giapponese'], ['film-game-cue', 'Colonna sonora'], ['g-funk', 'G-funk'],
  ['hardstyle', 'Hardstyle'], ['hardtekk', 'Hardtekk'], ['horror-drill', 'Drill horror'], ['house', 'House'], ['industrial-rock', 'Rock industriale'],
  ['jungle-dnb', 'Jungle, drum and bass'], ['lofi-hip-hop', 'Lo-fi hip hop'], ['neo-soul', 'Neo soul'], ['neurofunk', 'Neurofunk'],
  ['orchestral-hip-hop', 'Hip hop orchestrale'], ['pop', 'Pop'], ['reggaeton-dembow', 'Reggaeton'], ['rock-pop-punk', 'Rock, pop punk'],
  ['synthwave-gta', 'Synthwave'], ['techno', 'Techno'], ['trap', 'Trap'], ['uk-garage', 'UK garage'],
];

export function styleName(id, name) {
  return STYLES.find(([key]) => key === id)?.[1] || name || id || '';
}

const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre',
  'novembre', 'dicembre'];
/** The name of a project started from the voice. The folder adds a number when the day has more than one. */
export const ideaTitle = (d = new Date()) => `Idea del ${d.getDate()} ${MONTHS[d.getMonth()]}`;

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

/** The tempos a first draft can have (studio/voice_draft.py). */
export const TEMPO = [40, 240];
const round = (bpm) => Math.round(bpm * 10) / 10;
/** Half or double, while it stays a tempo the engine accepts. */
export function scaleTempo(bpm, factor) {
  const next = round(bpm * factor);
  return next >= TEMPO[0] && next <= TEMPO[1] ? next : bpm;
}

/** Tap along: the median of the last gaps, so one uneven tap does not move it. A pause starts again. */
export function tapTempo() {
  let taps = [];
  return function tap(ms) {
    if (taps.length && ms - taps.at(-1) > 2400) taps = [];
    taps = [...taps, ms].slice(-9);
    if (taps.length < 3) return null;
    const gaps = taps.slice(1).map((t, i) => t - taps[i]).sort((a, b) => a - b);
    const mid = gaps.length >> 1;
    const gap = gaps.length % 2 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
    const bpm = Math.round(60000 / gap);
    return bpm >= TEMPO[0] && bpm <= TEMPO[1] ? bpm : null;
  };
}

const NOTES = [['A', 'La'], ['Bb', 'Si♭'], ['B', 'Si'], ['C', 'Do'], ['C#', 'Do♯'], ['D', 'Re'], ['Eb', 'Mi♭'], ['E', 'Mi'], ['F', 'Fa'],
  ['F#', 'Fa♯'], ['G', 'Sol'], ['Ab', 'La♭']];
export const KEYS = ['minor', 'major'].flatMap((mode) => NOTES.map(([n, it]) => [`${n} ${mode}`, `${it} ${mode === 'minor' ? 'minore' : 'maggiore'}`]));

const keyLabel = (key) => KEYS.find(([id]) => id === key)?.[1] || keyToItalian(key);
/** Heard keys first, then the others. */
export function keyChoices(report) {
  const heard = [report?.key?.key, ...(report?.key?.alternatives || [])].filter(Boolean);
  const first = [...new Set(heard)].map((key) => [key, keyLabel(key)]);
  return { first, rest: KEYS.filter(([id]) => !heard.includes(id)) };
}

/** Guesses first (the ones with some reason behind them), then every other style the engine knows. */
export function styleChoices(style) {
  const seen = new Set();
  const first = [];
  for (const c of style?.candidates || []) {
    if (!c?.genre || c.score <= 0.05 || seen.has(c.genre) || first.length === 3) continue;
    seen.add(c.genre);
    first.push([c.genre, styleName(c.genre, c.name)]);
  }
  return { first, rest: STYLES.filter(([id]) => !seen.has(id)) };
}

/** The clearest mouth beat as rows of 16 steps, longest bar count first. */
export function drumGrid(report) {
  const best = [...(report?.drums || [])].sort((a, b) => (b.bars || 0) - (a.bars || 0) || (b.confidence || 0) - (a.confidence || 0))[0];
  if (!best?.pattern16) return null;
  const rows = DRUMS.flatMap(([id, label]) => {
    const bars = [best.pattern16[id] || []].flat();
    return bars.some((bar) => /[xog]/.test(bar)) ? [{ id, label, bars }] : [];
  });
  return rows.length ? { rows, bars: Math.max(...rows.map((r) => r.bars.length)) } : null;
}

/** Every sung note in seconds of the recording, so it can be drawn on the voice itself. */
export function noteMarks(report) {
  const bpm = report?.tempo?.bpm;
  const beat = bpm > 0 ? 60 / bpm : 0.5;
  const origin = report?.tempo?.beat1_s;
  const out = [];
  for (const m of report?.melodies || []) {
    const segment = (report.segments || []).find((s) => s.id === m.segment);
    if (!segment || !m.notes?.length) continue;
    const from = bpm > 0 && Number.isFinite(origin) ? origin + (m.start_beat || 0) * beat : segment.start_s;
    for (const [at, midi, length] of m.notes) {
      const a = Math.max(segment.start_s, from + at * beat);
      const b = Math.min(segment.end_s, from + (at + length) * beat);
      if (b > a) out.push({ from: a, to: b, midi });
    }
  }
  return out;
}

const NAMES = ['Do', 'Do♯', 'Re', 'Mi♭', 'Mi', 'Fa', 'Fa♯', 'Sol', 'La♭', 'La', 'Si♭', 'Si'];
/** What a sung line is called on the page. A press swaps the two: a low hum and a tune look alike to the ear. */
export const roleName = (role) => ROLES[role] || ROLES.lead;
/** The notes of each sung line, at most `max` names without repeated neighbours. */
export function melodyLines(report, max = 12) {
  return (report?.melodies || []).filter((m) => m.notes?.length).map((m) => {
    const names = m.notes.map((n) => NAMES[((Math.round(n[1]) % 12) + 12) % 12]).filter((n, i, all) => n !== all[i - 1]);
    return { segment: m.segment, role: m.role === 'bass' ? 'bass' : 'lead', notes: names.slice(0, max).join(' ') + (names.length > max ? ' …' : '') };
  });
}

/** Why the listening may be wrong, in the words of the person who recorded. Null when nothing stands out. */
export function doubt(report) {
  if (!report?.segments?.length) return 'Non ho riconosciuto né parole né suoni. Registra più vicino al microfono.';
  if (report.quality?.clipped) return 'Il volume era troppo alto. Se qualcosa non torna, registra più lontano dal microfono.';
  if (report.quality?.snr_db < 12) return 'C’è molto rumore di fondo. Controlla tempo e tonalità.';
  if (!report.tempo?.bpm) return 'Non ho sentito un tempo preciso. Scrivilo o battilo.';
  if (report.tempo.confidence < 0.5) return 'Il tempo è incerto. Prova a dimezzarlo, raddoppiarlo o batterlo.';
  return null;
}

/** The request to paste in the chat. The recording is already in the project, so the AI only needs to know where. */
export function chatRequest({ folder, p, title, n, seconds, bpm, key, style, roles }) {
  const parts = Object.entries(roles || {}).map(([segment, role]) => `la parte cantata ${segment} è ${role === 'bass' ? 'il basso' : 'la melodia'}`);
  const known = [bpm ? `${fmtNum(bpm)} BPM` : '', key ? keyToItalian(key) : '', style ? styleName(style) : '', ...parts].filter(Boolean).join(', ');
  return `Usa Roccia MCP nella cartella ${folder || 'Roccia MCP'}. Nel progetto “${title}” (${p}) ho registrato con la voce l’idea ${n}` +
    `${seconds ? `, ${clock(seconds)}` : ''}: references/idea-${n}.wav.\n\n` +
    `Ascoltala con voice_idea, action="listen" e idea=${n}. Dimmi in una o due frasi cosa hai capito. ` +
    'Poi crea la base: tieni riconoscibili il ritmo e le note che ho fatto con la bocca e segui lo stile che descrivo. ' +
    (known ? `Ho già confermato: ${known}. ` : '') +
    'Salva una nuova versione modificabile, senza render e senza cambiare le versioni esistenti.';
}

/** After a draft: which lines are the user's and which were added. The draft writes it in each track's description. */
export function draftNote(arrangement) {
  const names = (rows) => [...new Set(rows.map(({ id }) => String(id).replaceAll('-', '_')).map((id) => LINES[id] || ROLES[id] || id.replaceAll('_', ' ')))].slice(0, 5).join(', ');
  const tracks = arrangement?.tracks || [];
  const mine = names(tracks.filter((t) => /^from your voice/i.test(t.description)));
  const added = names(tracks.filter((t) => /^added/i.test(t.description)));
  return [mine && `Dalla tua voce: ${mine}`, added && `Aggiunti: ${added}`].filter(Boolean).join(' · ');
}
