// Roccia MCP, COSTELLAZIONE: pure helpers (no DOM, no audio). Guessing a sound's role from its ref, map
// coordinates ↔ screen, nearest neighbours (by direction, k nearest), cluster labels and ⌘K words → moves on the map.
// Node-testable (tests/studio/js/costellazione.test.mjs).

import { fmtNum } from './scolpisci-geo.js';

// ------------------------------------------------------------------ names

const ROLE_ALIAS = {
  hihat: 'hat', 'hi-hat': 'hat', hh: 'hat', hats: 'hat', hat: 'hat',
  'hat-closed': 'hat_closed', hatclosed: 'hat_closed', 'closed-hat': 'hat_closed', hat_closed: 'hat_closed',
  'hat-open': 'hat_open', hatopen: 'hat_open', 'open-hat': 'hat_open', hat_open: 'hat_open',
  kicks: 'kick', snares: 'snare', claps: 'clap', toms: 'tom', cymbals: 'cymbal', percussion: 'perc',
};

const ROLE_CATEGORY = {
  kick: 'drums', snare: 'drums', clap: 'drums', hat: 'drums', hat_closed: 'drums', hat_open: 'drums', rim: 'drums',
  tom: 'drums', cymbal: 'drums', crash: 'drums', ride: 'drums', '808': 'bass', bass: 'bass', perc: 'perc',
  shaker: 'perc', riser: 'fx', impact: 'fx', downlifter: 'fx', whoosh: 'fx', vocal: 'vocal',
};

// Words in a file name → [categoria, ruolo]. Order matters (808 before bass, ohat before hat).
const NAME_HINTS = [
  [/(^|[^a-z])(kick|bd|bassdrum|cassa)([^a-z]|$)/, 'drums', 'kick'],
  [/(^|[^a-z])(snare|sd|rullante)([^a-z]|$)/, 'drums', 'snare'],
  [/(^|[^a-z])(clap|claps|palmas)([^a-z]|$)/, 'drums', 'clap'],
  [/(^|[^a-z])(ohat|openhat|open-hat|hat-open)([^a-z]|$)/, 'drums', 'hat_open'],
  [/(^|[^a-z])(hat|hats|hh|hihat|hi-hat|hatclosed)([^a-z]|$)/, 'drums', 'hat'],
  [/808/, 'bass', '808'],
  [/(^|[^a-z])(bass|basso|sub)([^a-z]|$)/, 'bass', 'bass'],
  [/(^|[^a-z])(rim|rimshot)([^a-z]|$)/, 'drums', 'rim'],
  [/(^|[^a-z])(tom|toms)([^a-z]|$)/, 'drums', 'tom'],
  [/(^|[^a-z])(crash|ride|cym|cymbal|piatto)([^a-z]|$)/, 'drums', 'cymbal'],
  [/(^|[^a-z])(shaker|tamb|tambourine)([^a-z]|$)/, 'perc', 'shaker'],
  [/(^|[^a-z])(perc|conga|bongo|darbuka|timbale)([^a-z]|$)/, 'perc', 'perc'],
  [/(^|[^a-z])(vox|vocal|voce|voice)([^a-z]|$)/, 'vocal', null],
  [/(^|[^a-z])(riser)([^a-z]|$)/, 'fx', 'riser'],
];

function normRole(s) {
  if (!s) return null;
  const k = String(s).toLowerCase();
  return ROLE_ALIAS[k] || k.replace(/-/g, '_');
}

/**
 * The categoria and ruolo of a sound, for /api/suoni/mappa. `entry` = arr.sounds[key] (its `role` wins).
 * pack:core/drums/kick/x → drums, kick · starter:drums/clap/clap → drums, clap · parts/kick_hard.wav → drums, kick.
 */
export function guessRole(ref, entry = null, sample = null) {
  // A pack path may encode its publisher instead of an instrument. A personal
  // file can even have an old family in its name after a manual correction.
  if (sample?.category) {
    const role = normRole(sample.role || sample.category);
    const category = personal(ref) ? ROLE_CATEGORY[role] || sample.category : sample.category;
    return { categoria: category, ruolo: role };
  }
  let categoria = null;
  let ruolo = null;
  const s = String(ref || '');
  let segs = null;
  if (/^pack:core\/drums\/hat-open\/epic-choir-s-oh-/.test(s)) return { categoria:'choir', ruolo:'choir' };
  if (s.startsWith('pack:scene/scene/')) segs = s.split('/').slice(2);
  else if (/^pack:(live|presets)\//.test(s)) segs = null;
  else if (s.startsWith('pack:')) segs = s.slice(5).split('/').slice(1);
  else if (s.startsWith('starter:')) segs = s.slice(8).split('/');
  if (segs && segs.length >= 2) {
    categoria = segs[0].toLowerCase() || null;
    if (segs.length >= 3) ruolo = normRole(segs[1]);
  } else {
    const base = s.split('/').pop().replace(/\.[a-z0-9]+$/i, '').toLowerCase();
    for (const [re, cat, role] of NAME_HINTS) {
      if (re.test(base)) {
        categoria = cat;
        ruolo = role;
        break;
      }
    }
  }
  if (entry && entry.role) {
    ruolo = normRole(entry.role);
    if (personal(ref)) categoria = ROLE_CATEGORY[ruolo] || ruolo;
  }
  if (!categoria && ruolo) categoria = ROLE_CATEGORY[ruolo] || ROLE_CATEGORY[ruolo.split('_')[0]] || null;
  return { categoria, ruolo };
}

const ROLE_WORD = {
  kick: 'CASSA', snare: 'RULLANTE', clap: 'CLAP', hat: 'HI-HAT', hat_closed: 'HI-HAT', hat_open: 'HI-HAT APERTO',
  '808': '808', bass: 'BASSO', perc: 'PERCUSSIONI', shaker: 'SHAKER', tom: 'TOM', cymbal: 'PIATTI', rim: 'RIM',
  riser: 'RISER', impact: 'IMPATTO', vocal: 'VOCE', fx: 'EFFETTI', pad: 'PAD', lead: 'LEAD', synth: 'SYNTH',
  drums: 'BATTERIA', loop: 'LOOP', ir: 'RIVERBERI', world: 'MONDO', foley: 'RUMORI', texture: 'TEXTURE',
  woodwinds: 'FIATI', choir: 'CORO', piano: 'PIANOFORTE', organ: 'ORGANO', bell: 'CAMPANA',
  melody: 'MELODIA', timbale: 'TIMBALES', cowbell: 'CAMPANACCIO', hand_drum: 'TAMBURO',
  ambience: 'AMBIENTI', keys: 'TASTIERE', strings: 'ARCHI', brass: 'OTTONI', woodwind: 'FIATI', guitar: 'CHITARRE',
};

/** The Italian word for a role or category ("kick" → "CASSA"), else the text in uppercase. */
export function roleWord(role) {
  if (!role) return '';
  const k = String(role).toLowerCase();
  if (ROLE_WORD[k]) return ROLE_WORD[k];
  const parts = k.split(/[_/ -]+/).filter(Boolean);
  if (parts.length > 1 && ROLE_WORD[parts[0]]) return `${ROLE_WORD[parts[0]]} ${parts.slice(1).join(' ').toUpperCase()}`;
  return String(role).toUpperCase();
}

/** "pack:core/drums/kick/hardtekk-01" → "hardtekk-01". */
export function shortName(ref) {
  const s = String(ref || '');
  const last = s.split('/').pop() || s;
  if (s.startsWith('pack:presets/')) return last.replace(/-[a-f0-9]{12}$/, '').replaceAll('-', ' ');
  return last.replace(/^(pack|starter|user):/, '').replace(/\.(wav|aif|aiff|flac|mp3|ogg)$/i, '');
}

export function personal(ref) {
  return String(ref || '').startsWith('../../suoni-miei/loops/');
}

// Keep meaningful variant, instrument and note information. Simplifying the
// label never affects the catalog identity, the sampler path or attribution.
const vocabulary = new Map(Object.entries({
  kick:'cassa', snare:'rullante', bd:'cassa', drum:'tamburo', bass:'basso',
  hatopen:'hi-hat aperto', hatclosed:'hi-hat chiuso', hihat:'hi-hat', cowbell:'campanaccio',
  vox:'voce', vocal:'voce', choir:'coro', strings:'archi', organ:'organo', brass:'ottoni',
  guitar:'chitarra', cellos:'violoncelli', bell:'campana', bells:'campane', trumpet:'tromba',
  keys:'tastiere', noise:'rumore', impact:'impatto', cymbal:'piatto', cymbals:'piatti',
  short:'breve', long:'lungo', dark:'scuro', bright:'brillante', hard:'duro', soft:'morbido',
  tight:'secco', clean:'pulito', saturated:'saturo', deep:'profondo', steel:'acciaio',
  reverse:'inverso', dirty:'sporco', warm:'caldo', punch:'incisivo', hollow:'cavo',
  muted:'smorzato', open:'aperto', closed:'chiuso', roll:'rullata', trill:'trillo',
  breathy:'soffiato', phrase:'frase', shout:'grido', harmonic:'armonico', gliss:'glissando',
  up:'su', down:'giù', slow:'lento', fast:'veloce', logdrum:'log drum',
  hardstylekick:'cassa hardstyle', rawstylekick:'cassa rawstyle', to:'→',
  marching:'da parata', vowel:'vocale', slowed:'rallentato', tenor:'tenore', baritone:'baritono',
  rumble:'rombo', from:'da', loud:'forte', hit:'colpo', synth:'synth', xylo:'xilofono',
  layered:'a strati', real:'acustico', hat:'hi-hat', toms:'tom', cym:'piatto',
}));
const vowels = {ah:'A', eh:'E', ee:'I', oh:'O', oo:'U'};
const feminine = new Set(['cassa','voce','chitarra','campana','tromba','frase']);
const adjectives = new Set('lungo scuro duro morbido secco pulito saturo profondo inverso sporco caldo incisivo cavo smorzato aperto chiuso soffiato lento acustico rallentato'.split(' '));
function readable(ref) {
  const name = shortName(ref);
  if (!/^(pack|starter):/.test(ref) || ref.startsWith('pack:presets/') || !/[-_]/.test(name)) return name;
  const raw = name.toLowerCase()
    .replace(/^(?:roccia-originals-roccia|roccia-synth-fx|roccia|erhu-dizi-techniques|vcsl-bells-kalimba-balafon|vcsl-winds-reeds|vsco2-brass-winds-timpani|vocal-chops-local-orks-vox-(?:chop|ork)|synth-jupiter4-hits|karoryfer-frankensnare|renoise-forum-cc0|retro-drum-kit|vcsl|discordgm)-/, '')
    .replace(/^(marching-kick|[a-z]+)-\1-/, '$1-')
    .replace(/-[a-f0-9]{8,12}$/, '');
  const source = raw.replace(/^(xpander|cs30l|jp4|sh2|monopoly)-(kick|snare)(.*)$/, '$2$3-$1')
    .replace(/^marching-kick-/, 'kick-marching-');
  const words = source.split(/[_-]+/).filter(Boolean).map(word => {
    if (source.startsWith('choir-') && Object.hasOwn(vowels, word)) return vowels[word];
    if (/^[a-g][bs]?\d$/.test(word)) return word[0].toUpperCase() + word.slice(1).replace('s', '♯');
    if (/^(?:[a-g]|jp4|sh2|cs30l|jx|jd)$/.test(word)) return word.toUpperCase();
    return vocabulary.get(word) ?? word;
  });
  const isFeminine = feminine.has(words[0]);
  if (ref.startsWith('pack:crate/vocal/vox-chop-choir') && words[0] === 'coro') words.splice(1, 0, 'breve');
  const label = words.map(word => isFeminine && adjectives.has(word) ? word.slice(0,-1) + 'a' : word).join(' ');
  return label ? label[0].toUpperCase() + label.slice(1) : name;
}

export function displayName(sound, custom) {
  const ref = sound?.ref;
  const label = ref?.startsWith('pack:presets/') || ref?.startsWith('pack:scene/') || (sound?.category === 'choir' && ref?.includes('/epic-choir-s-oh-'));
  const name = label ? sound.description?.split(' · ')[0] : personal(ref) && String(sound.description || '').trim();
  return custom?.get(ref) || (sound?.generated && sound.name) || name || readable(ref);
}

// Distinguish variants whose readable labels coincide. No decode required.
export function catalogNames(sounds, custom) {
  const groups = new Map(), labels = new Map();
  for (const sound of sounds) {
    const name = displayName(sound, custom);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(sound.ref);
  }
  for (const [name, refs] of groups) {
    refs.sort().forEach((ref,i) => labels.set(ref, refs.length === 1 ? name : name + ' · ' + (i+1)));
  }
  return labels;
}

// Keep literal name searches and add the same Italian instrument names the
// musician sees in Suono. Index the metadata once per immutable bank row.
const names = new WeakMap();
const clean = value => String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const aliases = {
  kick: 'casse', snare: 'rullanti', hat: 'charleston', cymbal: 'piatto',
  bass: 'bassi', vocal: 'voci vocale vocali', strings: 'arco', keys: 'tastiera',
  perc: 'percussione', guitar: 'chitarra', woodwinds: 'fiato', fx: 'effetto',
  phrase: 'frase frasi', shout: 'grido grida urlo urla', breathy: 'soffiato soffiata arioso',
  vowel: 'vocale vocali', formant: 'formante formanti', pitched: 'intonato intonata',
  trill: 'trillo trilli', slide: 'portamento', gliss: 'glissando', harmonic: 'armonico armonici',
  roll: 'rullata rullate', bell: 'campane', bells: 'campana campane', reverse: 'rovescio inverso',
  noise: 'rumore rumori', brass: 'ottone', choir: 'cori', ambience: 'ambiente', foley: 'rumore rumori',
};
function searchText(sound) {
  let text = names.get(sound);
  if (!text) {
    const tags = [sound.category, sound.role, sound.subcategory].filter(Boolean);
    // Compound catalog tags carry both instrument and articulation, e.g.
    // vox_chop_choir_breathy. Don't change the primary role used for swaps.
    const words = tags.flatMap(key => [roleWord(key), ...String(key).toLowerCase().split(/[_-]/)
      .flatMap(part => aliases[part] ? [roleWord(part), aliases[part]] : [])]);
    const ref = sound.category === 'choir' && sound.ref?.includes('/epic-choir-s-oh-') ? shortName(sound.ref) : sound.ref;
    text = clean([ref, displayName(sound), sound.name, sound.description, sound.preset, sound.genre_tags, ...tags, ...words].join(' '));
    names.set(sound, text);
  }
  return text;
}

// Parse only complete note + octave tokens. 'La' or 'Mi' alone is a
// common word, and an instrument's root can be a fractional MIDI value.
export function noteTerm(term) {
  const match = /^(do|re|mi|fa|sol|la|si|[a-g])([#♯b♭]?)([0-9])$/.exec(term);
  if (!match) return null;
  const pc = {do:0,re:2,mi:4,fa:5,sol:7,la:9,si:11,c:0,d:2,e:4,f:5,g:7,a:9,b:11}[match[1]];
  return (Number(match[3])+1)*12 + pc + (match[2] ? '#♯'.includes(match[2]) ? 1 : -1 : 0);
}

export function matchName(text, custom) {
  // In Italian "archi" denotes strings. A substring match on "marching"
  // would otherwise show marching drums as orchestral strings.
  const terms = clean(text).split(/[_\s-]+/).filter(Boolean);
  const pitches = terms.map(noteTerm);
  // A single vowel is meaningful when looking for a choir register.
  // Substring matching "o" in "coro" would always return the entire choir.
  const vowel = terms.some(t => ['coro','cori','choir'].includes(t)) && terms.find(t => /^[aeiou]$/.test(t));
  return sound => {
    if (vowel && !clean(displayName(sound)).split(' ').includes(vowel)) return false;
    const alias = custom?.get(sound.ref);
    const name = alias ? searchText(sound) + ' ' + clean(alias) : searchText(sound);
    return terms.every((t,i) => pitches[i] != null && Number.isFinite(sound.root_midi)
      ? Math.round(sound.root_midi) === pitches[i] : t === 'archi' ? /(?:^|[^a-z])archi(?:$|[^a-z])/.test(name) : name.includes(t));
  };
}

/** Where a sound comes from: the pack name, "starter", the user folder, or "brano" for the project's own files. */
export function packName(ref) {
  if (personal(ref)) return 'I miei';
  const s = String(ref || '');
  if (s.startsWith('pack:presets/surge/')) return 'Surge XT';
  if (s.startsWith('pack:presets/dexed/')) return 'Dexed';
  if (s.startsWith('pack:')) return s.slice(5).split('/')[0];
  if (s.startsWith('starter:')) return 'starter';
  if (s.startsWith('user:')) return s.slice(5).split('/')[0];
  return 'brano';
}

/** Licence in short + whether it is for drafts only (personal-only, unknown: blocked from a release). */
export function licenceInfo(sound) {
  const lic = String((sound && sound.licence) || 'unknown');
  const use = String((sound && sound.music_use) || 'unknown');
  const short = lic.replace(/^CC0-1\.0$/i, 'CC0').replace(/^user-declared:/i, '');
  return {
    short,
    use,
    bozze: use === 'personal-only' || use === 'unknown',
    credito: use === 'attribution' || use === 'share-alike',
  };
}

/** "4.147": counts with the Italian thousands separator. */
export function fmtCount(n) {
  return n == null ? '–' : fmtNum(n, 0);
}

/** Middle-truncate a label to `max` characters. */
export function trunc(s, max = 26) {
  s = String(s || '');
  if (s.length <= max) return s;
  const h = Math.floor((max - 1) / 2);
  return s.slice(0, h) + '…' + s.slice(s.length - (max - 1 - h));
}

// ------------------------------------------------------------------ map ↔ screen

/** The free drawing area inside the edges; ins = {left, right, top, bottom}. */
export function mapArea(w, h, ins = {}, pad = 26) {
  const x0 = (ins.left ?? 28) + pad;
  const x1 = Math.max(x0 + 40, w - (ins.right ?? 28) - pad);
  const y0 = (ins.top ?? 96) + pad;
  const y1 = Math.max(y0 + 40, h - (ins.bottom ?? 88) - pad);
  return { x0, y0, x1, y1 };
}

/** Map point (x, y in 0..1; x = brighter, y = longer) → screen (longer is higher up). */
export function toScreen(p, A) {
  return { x: A.x0 + (p.x ?? 0.5) * (A.x1 - A.x0), y: A.y1 - (p.y ?? 0.5) * (A.y1 - A.y0) };
}

/** Screen → map (clamped to 0..1). */
export function fromScreen(x, y, A) {
  const cl = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  return { x: cl((x - A.x0) / (A.x1 - A.x0)), y: cl((A.y1 - y) / (A.y1 - A.y0)) };
}

// Labels for small result sets. Reserve every point first, then place text
// on either side in the nearest free line. A ranked map only labels the
// leading few points but needs to leave room for every other star too.
export function resultLabels(points, labels, area, measure) {
  const taken = points.map(p => ({ left:p.x-12, right:p.x+12, y:p.y }));
  const center = (area.x0+area.x1)/2;
  const found = [];
  labels.forEach((name, index) => {
    const p = points[index];
    const text = trunc(name, Math.min(32, Math.max(6, Math.floor((area.x1-area.x0-24)/8))));
    const width = measure(text);
    const dir = p.x < center ? 1 : -1;
    for (const shift of [0,-22,22,-44,44,-66,66,-88,88,-110,110,-132,132,-154,154]) {
      const y = p.y + shift;
      if (y < area.y0+12 || y > area.y1-12) continue;
      for (const side of [dir,-dir]) {
        const start = side > 0 ? p.x+18 : p.x-18-width;
        const left = Math.max(area.x0, Math.min(area.x1-width, start));
        const right = left + width;
        if (right > area.x1 || taken.some(t => Math.abs(t.y-y)<20 && t.right+4 > left && t.left-4 < right)) continue;
        const label = { index, text, left, right, y };
        taken.push(label);
        found.push(label);
        return;
      }
    }
  });
  return found;
}

// ------------------------------------------------------------------ neighbours

/** The index of the screen point nearest to (x, y) within `radius` px, or -1. */
export function pickPoint(pts, x, y, radius = 16) {
  let best = -1;
  let bd = radius * radius;
  for (let i = 0; i < pts.length; i++) {
    const dx = pts[i].x - x;
    const dy = pts[i].y - y;
    const d = dx * dx + dy * dy;
    if (d <= bd) {
      bd = d;
      best = i;
    }
  }
  return best;
}

export const DIRS = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, up: { x: 0, y: -1 }, down: { x: 0, y: 1 } };

/**
 * The nearest point in a screen direction ('left'|'right'|'up'|'down') from `from` = {x, y}: inside a cone of about
 * ±68°, closest along the direction with side distance weighing double. -1 when there is none.
 */
export function nearestInDirection(pts, from, dir, exclude = -1) {
  const v = DIRS[dir];
  if (!v || !from) return -1;
  let best = -1;
  let bs = Infinity;
  for (let i = 0; i < pts.length; i++) {
    if (i === exclude) continue;
    const dx = pts[i].x - from.x;
    const dy = pts[i].y - from.y;
    const along = dx * v.x + dy * v.y;
    if (along <= 0.5) continue;
    const perp = Math.abs(dx * v.y - dy * v.x);
    if (perp > along * 2.5) continue;
    const score = along + 2 * perp;
    if (score < bs) {
      bs = score;
      best = i;
    }
  }
  return best;
}

/** The k nearest indexes to point i (or to a {x, y} when i is an object). */
export function nearestK(pts, i, k = 4) {
  const o = typeof i === 'object' ? i : pts[i];
  if (!o) return [];
  // Called as the pointer crosses the map. Retain only k distances instead
  // of allocating and sorting thousands of pairs on every move.
  const distances = [], result = [];
  if (k <= 0) return result;
  for (let j = 0; j < pts.length; j++) {
    if (j === i) continue;
    const dx = pts[j].x - o.x;
    const dy = pts[j].y - o.y;
    const d = dx * dx + dy * dy;
    if (result.length === k && d >= distances[k-1]) continue;
    let at = result.length;
    while (at > 0 && distances[at-1] > d) at--;
    distances.splice(at,0,d);
    result.splice(at,0,j);
    if (result.length > k) { result.pop(); distances.pop(); }
  }
  return result;
}

/** The group a sound belongs to on the map: 'category' | 'role' | 'subcategory'. */
export function groupOf(s, by) {
  const raw = by === 'category' ? s.category : by === 'role' ? s.role || s.subcategory : s.subcategory || s.role;
  if (!raw) return null;
  return String(raw).split(/[/(,]/)[0].trim().toLowerCase() || null;
}

/**
 * Cluster labels: the centroid of each group with at least `min` points (in screen px), biggest first, skipping
 * labels closer than `gap` px to one already placed. → [{key, label, x, y, n}]
 */
export function clusterLabels(pts, sounds, by, { min = 5, gap = 46, max = 14 } = {}) {
  const groups = new Map();
  for (let i = 0; i < pts.length; i++) {
    const g = groupOf(sounds[i] || {}, by);
    if (!g) continue;
    let e = groups.get(g);
    if (!e) groups.set(g, (e = { key: g, x: 0, y: 0, n: 0 }));
    e.x += pts[i].x;
    e.y += pts[i].y;
    e.n++;
  }
  const list = [...groups.values()].filter((e) => e.n >= min).sort((a, b) => b.n - a.n);
  const out = [];
  for (const e of list) {
    const x = e.x / e.n;
    const y = e.y / e.n;
    if (out.some((o) => Math.hypot(o.x - x, o.y - y) < gap)) continue;
    out.push({ key: e.key, label: trunc(roleWord(e.key), 18), x, y, n: e.n });
    if (out.length >= max) break;
  }
  return out;
}

/** Where a sound missing from the map probably sits: the mean of its similar sounds that are on the map. */
export function estimatePosition(similarRefs, byRef, n = 3) {
  const got = [];
  for (const r of similarRefs || []) {
    const p = byRef.get(r);
    if (p) got.push(p);
    if (got.length >= n) break;
  }
  if (!got.length) return null;
  return { x: got.reduce((a, p) => a + p.x, 0) / got.length, y: got.reduce((a, p) => a + p.y, 0) / got.length };
}

// ------------------------------------------------------------------ ⌘K words → moves on the map

const strip = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[«»"“”]/g, ' ');

// [pattern, move] on the map axes: x = darker → brighter, y = shorter → longer.
const MOVES = [
  [/\bpiu (cort[aoei]|brev[ei]|secc[aoh]i?e?)\b|\bmeno lung[aoei]\b|\baccorcia\w*/g, { dy: -1 }],
  [/\bpiu lung[aoh]i?e?\b|\bmeno cort[aoei]\b|\ballunga\w*/g, { dy: 1 }],
  [/\bpiu (brillant[ei]|chiar[aoei]|luminos[aoei]|acut[aoei]|aperta|aperto)\b|\bmeno scur[aoei]\b/g, { dx: 1 }],
  [/\bpiu (scur[aoei]|cup[aoei]|chius[aoei]|calda|caldo)\b|\bmeno brillant[ei]\b/g, { dx: -1 }],
];

// [pattern, search term]: Italian words → the English the library is tagged with.
const TERMS = [
  [/\b(piu )?dur[aoei]\b|\bhard\b|\bpiu cattiv[aoei]\b/g, 'hard'],
  [/\b(piu )?morbid[aoei]\b|\bsoft\b|\b(piu )?dolce\b/g, 'soft'],
  [/\banni ?['’]?80\b|\b80s\b|\bottanta\b/g, '80s'],
  [/\banni ?['’]?90\b|\b90s\b|\bnovanta\b/g, '90s'],
  [/\banni ?['’]?70\b|\b70s\b|\bsettanta\b/g, '70s'],
  [/\b(piu )?sporc[aoh]i?e?\b|\b(piu )?distort[aoei]\b|\bdirty\b|\bdistorted\b/g, 'distorted'],
  [/\b(piu )?pulit[aoei]\b|\bclean\b/g, 'clean'],
  [/\b(piu )?profond[aoei]\b|\bdeep\b/g, 'deep'],
  [/\b(piu )?(grass|gross|pien)[aoei]\b|\bfat\b/g, 'fat'],
  [/\b(piu )?incisiv[aoei]\b|\bpunch\w*\b/g, 'punch'],
  [/\bacustic[aoh]i?e?\b|\bacoustic\b/g, 'acoustic'],
  [/\belettronic[aoh]i?e?\b|\belectronic\b/g, 'electronic'],
  [/\bvintage\b|\b(piu )?vecchi[aoe]?\b|\bretro\b/g, 'vintage'],
  [/\blo-?fi\b/g, 'lofi'],
  [/\bmetallic[aoh]i?e?\b|\bmetal\w*\b/g, 'metal'],
  [/\b(di )?legno\b|\bwood\w*\b/g, 'wood'],
  [/\banalogic[aoh]i?e?\b|\banalog\b/g, 'analog'],
  [/\bsecc[aoh]i?e?\b|\bdry\b/g, 'dry'],
  [/\b(trap|house|techno|drill|reggaeton|dembow|garage|dubstep|jungle|afro|latin)\b/g, '$1'],
  [/\b(808|909|707|606|303)\b/g, '$1'],
];

const STOP = new Set(
  ('un una uno il lo la i gli le e ed o con di del della dello dei degli delle da a al alla allo ai che piu meno ' +
    'molto po poco un\' po\' suono suoni questo questa quello quella mi ci per cosa qualcosa voglio vorrei dammi ' +
    'metti fammi fai rendi trova cerca cassa rullante clap hat hihat basso').split(' '),
);

/**
 * ⌘K text in the constellation → {handled, dx, dy, terms, words}. "più corta/lunga" move on y, "più brillante/scura"
 * on x, known words become search terms, one or two unknown plain words are searched as they are. A longer sentence
 * the view cannot read returns handled: false (the palette sends it to Claude).
 */
export function parseQuery(text) {
  let s = ` ${strip(text)} `;
  let dx = 0;
  let dy = 0;
  const terms = [];
  const words = [];
  for (const [re, mv] of MOVES) {
    s = s.replace(re, (m) => {
      dx += mv.dx || 0;
      dy += mv.dy || 0;
      words.push(m.trim());
      return ' ';
    });
  }
  for (const [re, term] of TERMS) {
    s = s.replace(re, (m, ...g) => {
      const t = term.includes('$1') ? term.replace('$1', g[0] || m) : term;
      if (!terms.includes(t)) terms.push(t);
      words.push(m.trim());
      return ' ';
    });
  }
  const rest = s
    .split(/[^a-z0-9'-]+/)
    .filter(Boolean)
    .filter((w) => !STOP.has(w));
  const known = dx !== 0 || dy !== 0 || terms.length > 0;
  if (rest.length > 2) return { handled: false, dx: 0, dy: 0, terms: [], words: [] };
  if (!known) {
    if (!rest.length || /\bpiu\b|\bmeno\b/.test(strip(text))) return { handled: false, dx: 0, dy: 0, terms: [], words: [] };
    return { handled: true, dx: 0, dy: 0, terms: rest, words: rest };
  }
  return { handled: true, dx: Math.sign(dx), dy: Math.sign(dy), terms, words };
}

/**
 * The best point for a parsed query: near `from` moved by (dx, dy) × step on the map, among `allowed` refs when the
 * search found some (their search rank counts a little). Excludes `skip` (the current sound). → index or -1.
 */
export function targetForMove(mapPts, from, { dx = 0, dy = 0 }, { allowed = null, skip = null, step = 0.2 } = {}) {
  const tx = (from ? from.x : 0.5) + dx * step;
  const ty = (from ? from.y : 0.5) + dy * step;
  let best = -1;
  let bs = Infinity;
  for (let i = 0; i < mapPts.length; i++) {
    const p = mapPts[i];
    if (skip && p.ref === skip) continue;
    let rank = 0;
    if (allowed) {
      if (!allowed.has(p.ref)) continue;
      rank = allowed.get(p.ref);
    }
    if (from && (dx || dy)) {
      // stay on the asked side of where we are
      if (dx && Math.sign(p.x - from.x) !== Math.sign(dx)) continue;
      if (dy && Math.sign(p.y - from.y) !== Math.sign(dy)) continue;
    }
    const score = Math.hypot(p.x - tx, p.y - ty) + rank * 0.01;
    if (score < bs) {
      bs = score;
      best = i;
    }
  }
  return best;
}
