// Roccia Studio, SCOLPISCI: pure helpers (no DOM, no audio). Number formatting in Italian, the handle mappings,
// the envelope → cloud of glyphs, the PRIMA snapshot of a track and the small arrangement transforms the handles
// need. Everything here is node-testable (tests/studio/js/scolpisci.test.mjs).

export const LP_MIN = 300;          // LUCE: low-pass range in Hz (log scale)
export const LP_MAX = 20000;
export const REVERB_MAX = 0.6;      // SPAZIO: largest reverb send
export const CODA_MIN = 0.03;       // CODA: shortest max_s in seconds
export const SEMIS_MAX = 24;        // ALTEZZA: ± semitones

export function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

const round = (v, step) => Math.round(v / step) * step;

// ------------------------------------------------------------------ Italian numbers

/** 4147 → "4.147", 0.42 (2) → "0,42", -2 → "−2". Thousands with '.', decimals with ','. */
export function fmtNum(v, decimals = 0) {
  if (v == null || !Number.isFinite(Number(v))) return '–';
  const n = Number(v);
  const s = Math.abs(n).toFixed(decimals);
  let [int, dec] = s.split('.');
  int = int.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const neg = n < 0 && Number(s) !== 0;
  return (neg ? '−' : '') + (dec ? `${int},${dec}` : int);
}

/** Like fmtNum but drops trailing decimal zeros: 20.0 → "20", 6.80 → "6,8". */
export function fmtNumT(v, decimals = 1) {
  const s = fmtNum(v, decimals);
  return s.includes(',') ? s.replace(/,?0+$/, '') : s;
}

// A value for the VALORI column is {n, u}: the number as text and its unit ('' when none).
export const val = {
  coda: (s) => (s == null ? { n: 'INTERA', u: '' } : { n: fmtNum(s, 2), u: 's' }),
  luce: (hz) => {
    if (hz == null) return { n: 'APERTA', u: '' };
    if (hz === 'curva') return { n: 'CURVA', u: '' };
    return hz >= 1000 ? { n: fmtNumT(hz / 1000, 1), u: 'kHz' } : { n: fmtNum(hz, 0), u: 'Hz' };
  },
  spazio: (send) => {
    if (send === 'curva') return { n: 'CURVA', u: '' };
    return { n: fmtNum((send || 0) * 100, 0), u: '%' };
  },
  volume: (db) => ({ n: (db > 0.001 ? '+' : '') + fmtNumT(db || 0, 1), u: 'dB' }),
  pan: (p) => {
    const v = Math.round((p || 0) * 100);
    return { n: v === 0 ? 'C' : `${v < 0 ? 'S' : 'D'} ${Math.abs(v)}`, u: '' };
  },
  nota: (n) => (n == null ? { n: '—', u: '' } : n === 'varie' ? { n: 'VARIE', u: '' } : { n: noteName(n), u: '' }),
  semis: (k) => ({ n: (k > 0 ? '+' : '') + fmtNum(k || 0, 0), u: 'st' }),
  sporco: (b) => {
    if (!b) return { n: '0', u: '' };
    if (b.effetto === 'bitcrush') return { n: `${b.parametri.bits} BIT`, u: '' };
    return { n: `${fmtNumT(b.parametri.drive, 1)}×`, u: '' };
  },
  attacco: (b) => ({ n: b ? fmtNum(b.parametri.depth * 100, 0) : '0', u: '%' }),
};

/** "CODA 0,42 → 0,30 s"; a single value when nothing changed: "CODA 0,42 s". */
export function valoreLine(name, a, b) {
  const one = (x) => (x.u ? `${x.n} ${x.u}` : x.n);
  if (!b || (a.n === b.n && a.u === b.u)) return `${name} ${one(a)}`;
  if (a.u && a.u === b.u) return `${name} ${a.n} → ${b.n} ${a.u}`;
  return `${name} ${one(a)} → ${one(b)}`;
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** 31 → "G1", 33.03 → "A1" (nearest semitone; MIDI 60 = C4). */
export function noteName(midi) {
  if (midi == null || !Number.isFinite(Number(midi))) return '—';
  const m = Math.round(Number(midi));
  return NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
}

// ------------------------------------------------------------------ handle mappings

/** LUCE: Hz ↔ 0..1 on a log scale between LP_MIN and LP_MAX. null (no filter) = fully open = 1. */
export function hzToNorm(hz) {
  if (hz == null) return 1;
  return clamp(Math.log(hz / LP_MIN) / Math.log(LP_MAX / LP_MIN), 0, 1);
}

export function normToHz(n) {
  return LP_MIN * (LP_MAX / LP_MIN) ** clamp(n, 0, 1);
}

/** The LUCE value for a handle position: a rounded cutoff, or null when fully open (the automation is removed). */
export function luceFromNorm(n) {
  if (n >= 0.985) return null;
  const hz = normToHz(n);
  return hz < 1000 ? round(hz, 10) : round(hz, 100);
}

/** SPAZIO: 0..1 → reverb send 0..REVERB_MAX (two decimals); null when closed (the automation is removed). */
export function spazioFromNorm(n) {
  const s = round(clamp(n, 0, 1) * REVERB_MAX, 0.01);
  return s < 0.01 ? null : Number(s.toFixed(2));
}

/** CODA: a fraction of the sample length → max_s in seconds; null when it reaches the end (no cut). */
export function codaFromFrac(f, lenS) {
  if (!(lenS > 0) || f >= 0.98) return null;
  const s = clamp(f * lenS, CODA_MIN, lenS);
  return Number((s < 1 ? round(s, 0.005) : round(s, 0.01)).toFixed(3));
}

/** ALTEZZA: a vertical drag in px (down positive) → semitones, up = higher. */
export function semisFromDy(dy, pxPerSemi = 12) {
  const k = Math.round(-dy / pxPerSemi);
  return clamp(k === 0 ? 0 : k, -SEMIS_MAX, SEMIS_MAX);
}

/** The playback-rate factor of a retune by `semis` (a sampler: pitch and length change together). */
export function rateOf(semis) {
  return 2 ** ((semis || 0) / 12);
}

/**
 * SPORCO (baked through fx_apply): 0..1 → {effetto, parametri} or null.
 * Up to 0.7: `saturate` (tanh drive 1..5, RMS restored); pushed further: `bitcrush` (8 → 3 bits, sample-and-hold
 * decimation 2 → 10).
 */
export function sporcoBake(n) {
  if (!(n > 0.02)) return null;
  if (n <= 0.7) return { effetto: 'saturate', parametri: { drive: Number((1 + (n / 0.7) * 4).toFixed(1)) } };
  const u = clamp((n - 0.7) / 0.3, 0, 1);
  return { effetto: 'bitcrush', parametri: { bits: Math.round(8 - u * 5), decimate: Math.round(2 + u * 8), mix: 1 } };
}

// Shared transfer for Web Audio and the measured peak envelope.
export function colorTransfer(drive, bits = 0) {
  if (bits) {
    const scale = 2 ** (bits - 1);
    return x => Math.round(clamp(x,-1,1) * scale) / scale;
  }
  if (!drive) return x => x;
  const norm = Math.tanh(drive);
  return x => Math.tanh(clamp(x,-1,1) * drive) / norm;
}

/**
 * ATTACCO (baked through fx_apply): 0..1 → a softer hit, or null. fx_apply has no transient shaper, so this is the
 * honest one-way move that exists: the `multiband` compressor with only its downward part (look-ahead catches the
 * hit, RMS restored), blended by `depth`. The head of the sound comes down, the body comes forward.
 */
export function attaccoBake(n) {
  if (!(n > 0.02)) return null;
  return { effetto: 'multiband', parametri: { preset: 'ott', depth: Number(clamp(n, 0, 1).toFixed(2)), upward: 0 } };
}

/** ALTEZZA for a sound without root_midi (baked): fx_apply tune_to by semitones, length changing with the pitch. */
export function altezzaBake(semis) {
  if (!semis) return null;
  // tune_to without keep_length resamples like a sampler: pitch and length move together, as in the preview
  return { effetto: 'tune_to', parametri: { root: 60, target: 60 + semis, keep_length: false } };
}

/** A safe, unique-ish file name for a baked sound: "kick-short-a-sporco-k3f9". */
export function bakeName(base, what, now = Date.now()) {
  const slug = (s) =>
    String(s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  const b = slug(base).slice(0, 32).replace(/-+$/, '') || 'suono';
  return `${b}-${slug(what) || 'scolpito'}-${Math.floor(now / 1000).toString(36).slice(-5)}`;
}

// ------------------------------------------------------------------ the sample as a cloud

/** Mono mix of the channels (Float32Array[]), absolute scale kept. */
export function monoMix(channels) {
  const chs = (channels || []).filter(Boolean);
  if (!chs.length) return new Float32Array(0);
  if (chs.length === 1) return chs[0];
  const n = chs[0].length;
  const out = new Float32Array(n);
  for (const c of chs) for (let i = 0; i < n; i++) out[i] += c[i] / chs.length;
  return out;
}

/**
 * The envelope in `cols` columns: [{peak, rms, zcr}] where zcr = zero crossings per sample (brightness).
 * `stride` > 1 reads every stride-th sample (long stems): peak and rms stay right, zcr is then left at the caller's.
 */
export function envelopeColumns(data, cols = 160, stride = 1) {
  const n = data ? data.length : 0;
  const out = [];
  if (!n || cols < 1) return out;
  const st = Math.max(1, Math.floor(stride));
  for (let c = 0; c < cols; c++) {
    const a = Math.floor((c * n) / cols);
    const b = Math.max(a + 1, Math.floor(((c + 1) * n) / cols));
    let peak = 0;
    let sum = 0;
    let cnt = 0;
    let zc = 0;
    let prev = data[a];
    for (let i = a; i < b && i < n; i += st) {
      const v = data[i];
      const av = v < 0 ? -v : v;
      if (av > peak) peak = av;
      sum += v * v;
      cnt++;
      if ((v >= 0) !== (prev >= 0)) zc++;
      prev = v;
    }
    out.push({ peak, rms: Math.sqrt(sum / Math.max(1, cnt)), zcr: st === 1 ? zc / Math.max(1, cnt) : null });
  }
  return out;
}

/** The loudest peak and rms of a column list (the reference that keeps PRIMA and DOPO on one scale). */
export function envelopeRef(cols) {
  let peak = 0;
  let rms = 0;
  for (const c of cols || []) {
    if (c.peak > peak) peak = c.peak;
    if (c.rms > rms) rms = c.rms;
  }
  return { peak: peak || 1, rms: rms || 1 };
}

/** Deterministic 0..1 noise for (column, row): the cloud does not flicker between frames. */
export function hash2(a, b) {
  let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * Envelope columns → the cloud: [{c, dy, ch, a, s, zcr}]. Vertical spread = amplitude (peak / ref.peak × hh),
 * density, glyph size and alpha = energy (rms / ref.rms). `gain` scales the amplitude (volume handle).
 */
export function cloudGlyphs(cols, { ref = { peak: 1, rms: 1 }, hh = 120, rowH = 9, gain = 1 } = {}) {
  const out = [];
  for (let c = 0; c < (cols || []).length; c++) {
    const col = cols[c];
    const amp = clamp((col.peak * gain) / ref.peak, 0, 1.4);
    const en = clamp((col.rms * gain) / ref.rms, 0, 1.4);
    if (amp < 0.006) continue;
    const rows = Math.floor((amp * hh) / rowH);
    for (let k = -rows; k <= rows; k++) {
      const edge = rows ? Math.abs(k) / (rows + 1) : 0;
      const v = clamp(en * (1 - edge) ** 0.8 + 0.06, 0, 1);
      if (hash2(c, k) > 0.12 + 0.58 * v) continue; // never a solid block: lots of black
      out.push({ c, dy: k * rowH, ch: v >= 0.66 ? '●' : v >= 0.33 ? '•' : '·', a: 0.28 + 0.72 * v, s: 8 + 7 * v, zcr: col.zcr });
    }
  }
  return out;
}

/** A column's brightness as a frequency (Hz) from its zero-crossing rate. */
export function brightHz(zcr, sampleRate = 48000) {
  return zcr == null ? null : (zcr * sampleRate) / 2;
}

/**
 * The SPORCO preview on the real samples, with the same math as the MCP: saturate = tanh(drive·x)/drive with the
 * RMS restored (core.dsp.saturate); bitcrush = quantize to `bits` then sample-and-hold every `decimate` samples.
 */
export function applySporco(data, bake) {
  if (!bake || !data || !data.length) return data;
  const n = data.length;
  const y = new Float32Array(n);
  if (bake.effetto === 'saturate') {
    const d = bake.parametri.drive;
    if (!(d > 1)) return data;
    let s0 = 0;
    let s1 = 0;
    for (let i = 0; i < n; i++) {
      const v = Math.tanh(d * data[i]) / d;
      y[i] = v;
      s0 += data[i] * data[i];
      s1 += v * v;
    }
    const g = Math.sqrt(s0 / n) / (Math.sqrt(s1 / n) + 1e-12);
    for (let i = 0; i < n; i++) y[i] *= g;
    return y;
  }
  if (bake.effetto === 'bitcrush') {
    const q = 2 ** (bake.parametri.bits - 1);
    const dec = Math.max(1, bake.parametri.decimate | 0);
    for (let i = 0; i < n; i++) {
      const src = data[i - (i % dec)];
      y[i] = Math.round(src * q) / q;
    }
    return y;
  }
  return data;
}

// ------------------------------------------------------------------ the track: PRIMA values and transforms

const clone = (o) => (typeof structuredClone === 'function' ? structuredClone(o) : JSON.parse(JSON.stringify(o)));

function constOf(autos, type) {
  const list = (autos || []).filter((a) => a && a.type === type);
  if (!list.length) return null;
  if (list.length > 1 || list[0].v5_window) return 'curva';
  const pts = list[0].points || [];
  if (!pts.length) return null;
  const v = pts[0][1];
  return pts.every((p) => p[1] === v) ? v : 'curva';
}

/** The distinct notes a sound track plays (hit, part and track notes as the engine resolves them). */
export function trackNotes(t) {
  const notes = new Set();
  let fallsBack = false;
  for (const p of t.parts || []) {
    const n0 = p.note != null ? p.note : t.note;
    if (Array.isArray(p.hits)) {
      for (const h of p.hits) {
        const n = h.length > 3 && h[3] != null ? h[3] : n0;
        if (n != null) notes.add(Number(n));
        else fallsBack = true;
      }
    } else if (n0 != null) notes.add(Number(n0));
    else fallsBack = true;
  }
  return { notes: [...notes].sort((a, b) => a - b), fallsBack };
}

/** What a track is now, read straight from the arrangement: the values the handles move. */
export function trackValues(arr, id) {
  const t = (arr && arr.tracks || []).find((x) => x.id === id);
  if (!t) return null;
  const isSound = t.sound != null;
  const snd = isSound ? (arr.sounds || {})[t.sound] || null : null;
  const own = (t.parts || []).map((p) => p.max_s).filter((v) => v != null);
  const { notes } = isSound ? trackNotes(t) : { notes: [] };
  return {
    id,
    kind: isSound ? 'sound' : 'stem',
    soundKey: isSound ? t.sound : null,
    ref: isSound ? (snd ? snd.file : null) : t.stem,
    root: snd && snd.root_midi != null ? Number(snd.root_midi) : null,
    note: notes.length === 1 ? notes[0] : notes.length > 1 ? 'varie' : null,
    max_s: t.max_s != null ? t.max_s : own.length && own.every((v) => v === own[0]) ? own[0] : null,
    lp: constOf(t.automation, 'lp'),
    reverb: constOf(t.automation, 'reverb'),
    gain_db: t.gain_db || 0,
    pan: t.pan || 0,
  };
}

/**
 * ALTEZZA for a sound with a root_midi: every note the track plays moves by k semitones (hit notes, part notes,
 * the track note; hits that fall back to no note get the track note root + k). Returns a new arrangement.
 */
export function transposeTrack(arr, id, k, root) {
  const out = clone(arr);
  const t = (out.tracks || []).find((x) => x.id === id);
  if (!t || !k) return out;
  const r2 = (v) => Math.round((Number(v) + k) * 100) / 100;
  const { fallsBack } = trackNotes(t);
  for (const p of t.parts || []) {
    if (p.note != null) p.note = r2(p.note);
    if (Array.isArray(p.hits)) for (const h of p.hits) if (h.length > 3 && h[3] != null) h[3] = r2(h[3]);
  }
  if (t.note != null) t.note = r2(t.note);
  else if (fallsBack && root != null) t.note = r2(root);
  return out;
}

/** Sets `key` on the parts of a track that already carry their own value (they would override the track's). */
export function setPartsField(arr, id, key, value) {
  const out = clone(arr);
  const t = (out.tracks || []).find((x) => x.id === id);
  if (!t) return out;
  for (const p of t.parts || []) {
    if (!(key in p)) continue;
    if (value == null) delete p[key];
    else p[key] = value;
  }
  return out;
}

/** Puts back a track (and its sound entry) exactly as it was: double click "torna com'era". */
export function restoreTrack(arr, primaTrack, primaSound) {
  const out = clone(arr);
  const i = (out.tracks || []).findIndex((x) => x.id === primaTrack.id);
  if (i < 0) return out;
  const nowKey = out.tracks[i].sound;
  out.tracks[i] = clone(primaTrack);
  if (primaTrack.sound != null && primaSound) {
    out.sounds = out.sounds || {};
    out.sounds[primaTrack.sound] = clone(primaSound);
  }
  if (nowKey != null && nowKey !== primaTrack.sound && out.sounds && !out.tracks.some((t) => t.sound === nowKey)) {
    delete out.sounds[nowKey];
  }
  return out;
}

// ------------------------------------------------------------------ layout and halo

/** Where things go on the canvas. ins = {left, right, top, bottom} free edges in CSS px. */
export function scolpisciLayout(w, h, ins = {}) {
  const left = ins.left ?? 28;
  const right = ins.right ?? 28;
  const top = ins.top ?? 64;
  const bottom = ins.bottom ?? 56;
  const valoriW = w - left - right > 900 ? 230 : 170;
  const valoriX = w - right - valoriW;
  const x0 = left + 110;
  const x1 = Math.max(x0 + 160, valoriX - 110);
  const cy = Math.round(top + 70 + (h - top - bottom - 150) * 0.46);
  const hh = Math.max(40, Math.min(170, (h - top - bottom - 230) * 0.36));
  return {
    left, right, top, bottom, x0, x1, cx: (x0 + x1) / 2, cy, hh,
    sporcoX: x0 - 64, luceX: x1 + 64, axisY: cy + hh + 56,
    valoriX, valoriW, titleY: top + 22, wordsY: Math.min(h - bottom - 40, cy + hh + 132),
  };
}

/** The halo's scale (1 = hugging the cloud) for a reverb send. */
export function haloScale(send) {
  return 1 + 0.4 * ((send || 0) / REVERB_MAX);
}

/** The halo's radii around the cloud for a reverb send. */
export function haloRadii(L, send = 0) {
  const k = haloScale(send);
  return { rx: ((L.x1 - L.x0) / 2 + 36) * k, ry: (L.hh + 24) * k };
}

/** Normalized elliptic distance of (x, y) from the cloud centre (1 = on the base halo). */
export function haloDist(x, y, L) {
  const { rx, ry } = haloRadii(L, 0);
  return Math.hypot((x - L.cx) / rx, (y - L.cy) / ry);
}

/** SPAZIO from the pointer: dragging the halo outward opens the send. */
export function spazioFromPoint(x, y, L) {
  return spazioFromNorm((haloDist(x, y, L) - 1) / 0.4);
}

// ------------------------------------------------------------------ effects on the wave (a stem section, §10.6)

/** The effects offered as words, one big handle each (n 0..1, top = more): the fx_apply processor they bake to. */
export const EFFETTI = [
  { k: 'filtro', w: 'FILTRO', fx: 'filter_sweep', su: 'più scuro', giu: 'aperto', n: 0.5 },
  { k: 'riverbero', w: 'RIVERBERO', fx: 'convolution_reverb', su: 'più lontano', giu: 'vicino', n: 0.4 },
  { k: 'eco', w: 'ECO', fx: 'echo_throw', su: 'più ripetizioni', giu: 'poche', n: 0.4 },
  { k: 'stutter', w: 'STUTTER', fx: 'stutter', su: 'più fitto', giu: 'largo', n: 0.5 },
  { k: 'tapestop', w: 'TAPE STOP', fx: 'tape_stop', su: 'più lento', giu: 'di colpo', n: 0.4 },
  { k: 'reverse', w: 'REVERSE', fx: 'reverse', su: null, giu: null, n: 0 },
  { k: 'sottacqua', w: "SOTT'ACQUA", fx: 'underwater', su: 'più giù', giu: 'a galla', n: 0.6 },
  { k: 'radio', w: 'RADIO', fx: 'radio', su: 'più fruscio', giu: 'pulita', n: 0.4 },
  { k: 'sporco', w: 'SATURAZIONE', fx: 'saturate', su: 'più sporco', giu: 'poco', n: 0.4 },
  { k: 'bitcrush', w: 'BITCRUSH', fx: 'bitcrush', su: 'meno bit', giu: 'più bit', n: 0.5 },
  { k: 'altezza', w: 'ALTEZZA', fx: 'pitch_shift', su: 'più acuta', giu: 'più grave', n: 0.5 + 5 / 24 },
  { k: 'stira', w: 'STIRA', fx: 'stretch', su: 'più lenta', giu: 'più veloce', n: 0.8 },
];
export const EFFETTO = Object.fromEntries(EFFETTI.map((e) => [e.k, e]));
export const CHAIN_MAX = 12; // the server's limit (studio/sculpt.py MAX_STEPS)

const r2 = (x) => Math.round(x * 100) / 100;
const STUTTER_GRID = [['1/8', 0.5], ['1/16', 0.25], ['1/32', 0.125]];
const ROOMS = [['room-medium', 'STANZA'], ['plate-medium', 'PIASTRA'], ['hall-large', 'SALA']];

/** Semitones of the ALTEZZA handle: −12..+12, 0 in the middle. */
export const ondaSemis = (n) => Math.round((clamp(n, 0, 1) - 0.5) * 24);
/** Length ratio of the STIRA handle: 0.5 (twice as fast) .. 2 (twice as slow). */
export const ondaRatio = (n) => r2(2 ** ((clamp(n, 0, 1) - 0.5) * 2));

/** One effect of the chain as fx_apply {effetto, parametri}. ctx = {durS: section seconds, bpm}. */
export function effettoBake(k, n, ctx = {}) {
  const u = clamp(n ?? 0, 0, 1);
  const durS = ctx.durS > 0 ? ctx.durS : 2;
  const bpm = ctx.bpm > 0 ? ctx.bpm : 120;
  switch (k) {
    case 'filtro': {
      const hz = luceFromNorm(1 - u) ?? LP_MAX;
      return { effetto: 'filter_sweep', parametri: { mode: 'lp', from_hz: hz, to_hz: hz, resonance: 0.2 } };
    }
    case 'riverbero':
      return { effetto: 'convolution_reverb', parametri: { ir: ROOMS[Math.min(2, Math.floor(u * 3))][0], mix: r2(0.08 + 0.5 * u), tail_s: Math.round((1 + 3 * u) * 10) / 10 } };
    case 'eco':
      return { effetto: 'echo_throw', parametri: { repeats: Math.round(3 + 9 * u), feedback: r2(0.35 + 0.4 * u), division: '1/8d', degrade: true } };
    case 'stutter': {
      const [grid, beats] = STUTTER_GRID[Math.min(2, Math.floor(u * 3))];
      const step = (60 / bpm) * beats;
      return { effetto: 'stutter', parametri: { grid, repeats: Math.round(clamp(durS / step, 1, 256)), pitch_from_st: 0, pitch_to_st: 0 } };
    }
    case 'tapestop': {
      const d = r2(Math.min(durS, 0.25 + 2.25 * u));
      return { effetto: 'tape_stop', parametri: { duration_s: d, start_s: Math.round(Math.max(0, durS - d) * 1000) / 1000 } };
    }
    case 'reverse':
      return { effetto: 'reverse', parametri: {} };
    case 'sottacqua':
      return { effetto: 'underwater', parametri: { amount: r2(0.2 + 0.8 * u) } };
    case 'radio':
      return { effetto: 'radio', parametri: { degrade: u >= 0.3, static: r2(0.5 * u) } };
    case 'sporco':
      return { effetto: 'saturate', parametri: { drive: Math.round((1.5 + 6 * u) * 10) / 10 } };
    case 'bitcrush':
      return { effetto: 'bitcrush', parametri: { bits: Math.round(12 - 9 * u), decimate: Math.round(1 + 7 * u), mix: 1 } };
    case 'altezza':
      // a section must keep its bars: the pitch moves, the length stays (unlike the sampler-style ALTEZZA of a hit)
      return { effetto: 'pitch_shift', parametri: { semitones: ondaSemis(u) } };
    case 'stira':
      return { effetto: 'stretch', parametri: { ratio: ondaRatio(u) } };
    default:
      throw new Error(`effetto sconosciuto: ${k}`);
  }
}

/** What the handle of an effect says, under it: "LP 2,4 kHz", "SALA · 38 %", "+5 st"… */
export function effettoValue(k, n, ctx = {}) {
  const { parametri: p } = effettoBake(k, n, ctx);
  switch (k) {
    case 'filtro': {
      const v = val.luce(p.to_hz >= LP_MAX ? null : p.to_hz);
      return v.u ? `LP ${v.n} ${v.u}` : 'APERTO';
    }
    case 'riverbero':
      return `${ROOMS.find((r) => r[0] === p.ir)[1]} · ${fmtNum(p.mix * 100, 0)} %`;
    case 'eco':
      return `${p.repeats} RIPETIZIONI`;
    case 'stutter':
      return `${p.grid} × ${p.repeats}`;
    case 'tapestop':
      return `SI FERMA IN ${fmtNum(p.duration_s, 2)} s`;
    case 'reverse':
      return 'AL CONTRARIO';
    case 'sottacqua':
      return `${fmtNum(p.amount * 100, 0)} %`;
    case 'radio':
      return p.static ? `FRUSCIO ${fmtNum(p.static * 100, 0)} %` : 'PULITA';
    case 'sporco':
      return `drive ${fmtNumT(p.drive, 1)}×`;
    case 'bitcrush':
      return `${p.bits} BIT`;
    case 'altezza':
      return `${p.semitones > 0 ? '+' : p.semitones < 0 ? '−' : ''}${Math.abs(p.semitones)} st · la durata resta`;
    case 'stira':
      return `× ${fmtNumT(p.ratio, 2)}${p.ratio > 1 ? ' più lenta' : p.ratio < 1 ? ' più veloce' : ''}`;
    default:
      return '';
  }
}

/** The chain as /api/scolpisci "catena". */
export function chainBake(chain, ctx = {}) {
  return (chain || []).map((s) => effettoBake(s.k, s.n, ctx));
}

/** A short name for the baked file: "filtro-eco", at most three effects. */
export function chainName(chain) {
  const ks = (chain || []).map((s) => s.k);
  return ks.length > 3 ? `${ks.slice(0, 3).join('-')}-ecc` : ks.join('-') || 'onda';
}

/** The chain drawn on the cloud: envelope columns transformed roughly as each effect would (a picture, not the
 * sound). Columns keep their duration (ctx.durS / cols.length): an effect that lengthens adds columns.
 * Returns {cols, lp, semis}: a low-pass that dims the bright points and a vertical shift. */
export function chainColumns(cols, chain, ctx = {}) {
  let c = (cols || []).map((x) => ({ ...x }));
  let lp = null;
  let semis = 0;
  if (!c.length) return { cols: c, lp, semis };
  const dt = (ctx.durS > 0 ? ctx.durS : 2) / c.length;
  const bpm = ctx.bpm > 0 ? ctx.bpm : 120;
  const zero = { peak: 0, rms: 0, zcr: null };
  const at = (arr, i) => arr[i] || zero;
  const smear = (arr, mix, tailS) => {
    const extra = Math.round(tailS / dt);
    const dec = Math.exp((-6.9 * dt) / tailS);
    const out = [];
    let acc = 0;
    let z = null;
    for (let i = 0; i < arr.length + extra; i++) {
      const s = at(arr, i);
      if (s.zcr != null) z = s.zcr;
      acc = Math.max(acc * dec, s.rms);
      const wet = acc * mix * 1.5;
      out.push({ peak: Math.max(s.peak, wet), rms: Math.max(s.rms, wet), zcr: s.zcr ?? z });
    }
    return out;
  };
  for (const step of chain || []) {
    const { parametri: p } = effettoBake(step.k, step.n, ctx);
    switch (step.k) {
      case 'filtro': {
        const f = hzToNorm(p.to_hz);
        lp = Math.min(lp ?? Infinity, p.to_hz);
        c = c.map((x) => ({ ...x, peak: x.peak * (0.7 + 0.3 * f), rms: x.rms * (0.55 + 0.45 * f) }));
        break;
      }
      case 'riverbero':
        c = smear(c, p.mix, p.tail_s);
        break;
      case 'eco': {
        const d = Math.max(1, Math.round(((60 / bpm) * 0.75) / dt));
        const out = c.map((x) => ({ ...x }));
        for (let k = 1; k <= p.repeats; k++) {
          const g = p.feedback ** k;
          for (let i = 0; i < c.length; i++) {
            const j = i + k * d;
            while (out.length <= j) out.push({ ...zero, zcr: c[c.length - 1].zcr });
            out[j].peak = Math.max(out[j].peak, c[i].peak * g);
            out[j].rms = Math.max(out[j].rms, c[i].rms * g);
            if (out[j].zcr == null) out[j].zcr = c[i].zcr;
          }
        }
        c = out;
        break;
      }
      case 'stutter': {
        const beats = STUTTER_GRID.find((g) => g[0] === p.grid)[1];
        const g = Math.max(1, Math.round(((60 / bpm) * beats) / dt));
        const n = Math.max(1, Math.round((p.repeats * (60 / bpm) * beats) / dt));
        c = Array.from({ length: n }, (_, i) => {
          const s = at(c, i % g);
          const v = 0.75 + 0.25 * (i / n);
          return { ...s, peak: s.peak * v, rms: s.rms * v };
        });
        break;
      }
      case 'tapestop': {
        const i0 = Math.round(p.start_s / dt);
        const m = Math.max(1, Math.round(p.duration_s / dt));
        const out = c.slice(0, i0);
        let pos = 0;
        for (let j = 0; j < m; j++) {
          const u = j / m;
          const rate = Math.max(0, 1 - u ** 1.6);
          const s = at(c, i0 + Math.floor(pos));
          out.push({ peak: s.peak * Math.sqrt(1 - u), rms: s.rms * Math.sqrt(1 - u), zcr: s.zcr == null ? null : s.zcr * rate });
          pos += rate;
        }
        c = out;
        break;
      }
      case 'reverse':
        c = c.slice().reverse();
        break;
      case 'sottacqua':
        lp = Math.min(lp ?? Infinity, 600 + (1 - p.amount) * 6000);
        c = smear(c.map((x) => ({ ...x, rms: x.rms * (1 - 0.3 * p.amount) })), 0.28, 2);
        break;
      case 'radio':
        lp = Math.min(lp ?? Infinity, 3200);
        c = c.map((x) => ({ ...x, rms: x.rms * 0.85, peak: x.peak * 0.9 }));
        break;
      case 'sporco':
      case 'bitcrush': {
        const k = step.k === 'sporco' ? clamp((p.drive - 1) / 6, 0, 1) : clamp((12 - p.bits) / 9, 0, 1);
        c = c.map((x) => ({ ...x, rms: x.rms + (x.peak - x.rms) * 0.45 * k, zcr: x.zcr == null ? null : Math.min(0.5, x.zcr * (1 + 0.5 * k)) }));
        break;
      }
      case 'altezza':
        semis += p.semitones;
        break;
      case 'stira': {
        const n = Math.max(1, Math.round(c.length * p.ratio));
        c = Array.from({ length: n }, (_, j) => ({ ...at(c, Math.min(c.length - 1, Math.floor(j / p.ratio))) }));
        break;
      }
      default:
        break;
    }
  }
  return { cols: c, lp: Number.isFinite(lp) ? lp : null, semis };
}

// The same stroke everywhere. Work from the snapshot at pointer-down,
// so crossing instruments, returning to zero or losing capture is harmless.
export function formStroke(base, dx, dy, width) {
  const travel = (d, dead) => Math.sign(d)*Math.max(0, Math.abs(d)-dead);
  const x = clamp(base.x + travel(dx,10)/Math.max(135,width*.32),-1,1);
  const y = clamp(base.y + travel(dy,7)/165,-1,1);
  return {x:+x.toFixed(3), y:+y.toFixed(3)};
}

// Open a space around transient and melodic parts while keeping the low
// end centred. Never replace authored curves with a constant on a macro.
export function formChange(base, family, {x,y}) {
  const core = family==='kick' || family==='bass';
  const air = family==='fx' || family==='melody' || family==='stem';
  const gain = y*(y>0 ? (core ? 1.8 : 3) : (core ? 5 : 8));
  const result = {};
  if (gain) result.gain_db = +clamp(base.gain_db+gain, Math.min(-60,base.gain_db),Math.max(12,base.gain_db)).toFixed(2);
  if (base.lp!=='curva') {
    const cutoff = base.lp ?? LP_MAX;
    const shift = (y*.50 + Math.min(0,x)*.25)*(core ? .62 : 1);
    const hz = Math.round(clamp(cutoff*Math.exp(shift*4),Math.min(300,cutoff),Math.max(cutoff,LP_MAX)));
    if (hz!==cutoff) result.lp=hz;
  }
  if (x && base.reverb!=='curva') {
    const start=base.reverb || 0;
    const depth=core ? .035 : air ? .36 : family==='voice' ? .19 : .23;
    const send=+(x>0 ? start+depth*x*(1-start) : start*(1+x)).toFixed(3);
    if (send!==start) result.reverb=send;
  }
  if (x && !core && base.pan) {
    const pan=+clamp(base.pan*(1+.7*x),-1,1).toFixed(3);
    if (pan!==base.pan) result.pan=pan;
  }
  return result;
}
