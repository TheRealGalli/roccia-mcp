// Local samples are always stored as 48 kHz, 24-bit PCM. Web Audio decodes the
// actual bytes, so an extension alone never decides if a file is usable.
import { encodeWav, parseWav } from './wav.js';
import { melodicCategory } from './libreria-locale.js';
export { melodicCategory };
import { fingerprint } from './impronta.js';
import { guessRole, noteTerm } from './costellazione-geo.js';

const RATE = 48000;
export const CATEGORIES = Object.freeze({
  kick: 'Cassa', snare: 'Rullante', clap: 'Clap', hat: 'Hi-hat', shaker: 'Shaker',
  perc: 'Percussioni', drums: 'Batteria', bass: 'Basso', keys: 'Tastiere',
  guitar: 'Chitarra', strings: 'Archi', brass: 'Ottoni', woodwinds: 'Fiati',
  world: 'Strumenti del mondo', synth: 'Synth', pad: 'Pad', vocal: 'Voce',
  choir: 'Coro', ambience: 'Ambiente', foley: 'Rumori', fx: 'Effetti', loop: 'Loop',
});

function fromName(filename) {
  const name = filename.replace(/\.[^.]+$/, '').normalize('NFD').replace(/[\u0300-\u036f]/g,'')
    .replace(/([a-z])([A-Z])/g,'$1 $2').toLowerCase().replace(/[^a-z]+/g,' ').trim();
  // Prefer specific instrument names over ambiguous tags such as "bass",
  // "808", "perc" and "bpm". A tempo stamp alone can also name an effect.
  if (/\b(loops?|groove)\b/.test(name)) return 'loop';
  if (/^(vox|voce|voice|vocals?)\b/.test(name)) return 'vocal';
  if (/\b(bass drum|drum bass|gran ?cassa|[a-z]*kick[s]?)\b/.test(name)) return 'kick';
  if (/\b(sn|[a-z]*snares?|rullant[ei])\b/.test(name)) return 'snare';
  if (/\b([a-z]*claps?|battito di mani)\b/.test(name)) return 'clap';
  if (/\b(noisehat|ophat|clsdhat|clhat|hatopen|charleston)\b/.test(name)) return 'hat';
  if (/\b([a-z]*shakers?|maracas?|sonagli)\b/.test(name)) return 'shaker';
  if (/\b(djembe|[a-z]*congas?|tumba|tabla|[hl]?bongos?[lh]?|hand bell|ballwhistle|cowbell|agogo|claves|triangle|triangolo|cajon[a-z]*|timpani|vibraslap|castanets?|nacchere|darbouka|log ?drum|percussion[ei]?)\b/.test(name)) return 'perc';
  if (/\b(erhu|dizi|dan tranh|didgeridoo|sitar|oud|shamisen|koto)\b/.test(name)) return 'world';
  if (/\b(choir|coro|chorale|corale)\b/.test(name) || /^[satb] (ah|oh|oo|ee|uh) (pp?|mp|mf|ff?)\b/.test(name)) return 'choir';
  if (/\b(contrabass|contrabbasso|violas?|violoncell[oi]|violini)\b/.test(name)) return 'strings';
  if (/\b(tuba|horns?|corno|trombe|ottoni)\b/.test(name)) return 'brass';
  if (/\b(harmonica|armonica|piccolo|ottavino|ocarina|oboe|fagotto|bassoon|clarinet[a-z]*|sax[a-z]*)\b/.test(name)) return 'woodwinds';
  if (/\b(mbira|kalimba|balafon|vibraphone|vibrafono|xylophone|xilofono|glockenspiel|marimba|organo?|tubular bells?)\b/.test(name)) return 'keys';
  if (/\b(modbass|upright pizz|reese|subbass)\b/.test(name)) return 'bass';
  if (/\bpads?\b/.test(name)) return 'pad';
  if (/\b(riser|cine ?hit|sub ?drop|siren[as]?|downlifter|whoosh|sweep|impact|sfx)\b/.test(name)) return 'fx';
  if (/\b(shouts?|screams?|yells?|url[ioa]|grid[ioa])\b/.test(name) &&
      !/\b(synth|leads?|bass|basso|guitar|chitarra|pluck|saw)\b/.test(name)) return 'vocal';
  if (/\bbpm\b/.test(name)) return 'loop';
  if (/\b(foley|rumori?|scatto|cigolio|tintinnio|tonfo|passi|footsteps?|porta|lattina)\b/.test(name)) return 'foley';
  if (/\b(ambiente|ambience|paesaggio|pioggia|vento|ronzio|soundscape)\b/.test(name)) return 'ambience';
  const { categoria, ruolo } = guessRole(name.replace(/ /g, '-') + (/(^|\D)808(\D|$)/.test(filename) ? '-808' : ''));
  if (ruolo?.startsWith('hat')) return 'hat';
  if (Object.hasOwn(CATEGORIES, ruolo)) return ruolo;
  if (Object.hasOwn(CATEGORIES, categoria)) return categoria;
  const hints = {
    keys: /\b(piano(forte)?|keys|organs?|tastier[ae]|rhodes)\b/, guitar: /guitar|chitarra|gtr/,
    strings: /\b(strings?|archi|violins?|violino|cellos?)\b/, woodwinds: /\b(flute?s?|flaut[oi])\b/,
    brass: /brass|tromba|trumpet|trombone/,
    synth: /synth|pluck|lead|\barp\b/, drums: /drum|batteria/,
    vocal: /vocal|cantat|acapella/, ambience: /ambien|atmos/, foley: /foley|rumor/,
    fx: /\bfx\b|sfx|effett|impact|whoosh|sweep/,
  };
  return Object.keys(hints).find(key => hints[key].test(name));
}

// Compare repeated sections at 12 kHz. A period between samples can score
// lower than its double at an integer lag, particularly for high notes.
// Compare interpolated peaks, and stop once the first one cannot be beaten.
function pitchAt(data, start, length) {
  const x = new Float32Array(length);
  let mean = 0;
  for (let i = 0; i < length; i++) {
    const j = start + i * 4;
    x[i] = (data[j] + data[j+1] + data[j+2] + data[j+3]) / 4;
    mean += x[i];
  }
  for (let i = 0; i < length; i++) x[i] -= mean / length;
  const maxLag = Math.min(441, Math.floor(length / 3));
  const n = length - maxLag;
  const peaks = [];
  let a = 0, b = 0, best = 0;
  for (let lag = 2; lag <= maxLag; lag++) {
    let cross = 0, power = 0;
    for (let i = 0; i < n; i++) {
      const l = x[i], r = x[i + lag];
      cross += l * r;
      power += l * l + r * r;
    }
    const c = power ? 2 * cross / power : 0;
    if (lag >= 4 && b > a && b >= c) {
      const offset = .5 * (a-c) / (a-2*b+c);
      const score = Math.min(1, b + (c-a)*offset/4);
      if (score >= .88) {
        const note = 69 + 12 * Math.log2(12000 / (lag-1+offset) / 440);
        peaks.push({score,note});
        best = Math.max(best,score);
        if (score >= .96) break;
      }
    }
    a = b;
    b = c;
  }
  return peaks.find(p => p.score >= .96*best)?.note ?? null;
}

function stableNote(channel, first, last, conservative = false) {
  const frames = last - first + 1;
  if (frames < 3840) return null;
  const length = Math.min(1440, Math.floor(frames / 6));
  const span = frames - length * 4;
  const notes = [.1,.45,.8].map(t=>pitchAt(channel,first+Math.round(t*span),length));
  const valid = notes.filter(Number.isFinite).sort((a,b)=>a-b);
  if (valid.length < (conservative ? 3 : 2) || valid.at(-1)-valid[0] > .55) return null;
  return Math.round(valid.length===3 ? valid[1] : (valid[0]+valid[1])/2);
}

// A named octave can disambiguate a strong subharmonic. Never infer a
// note from text alone, or split a glissando's two endpoints into a root.
function reconcilePitch(measured, filename) {
  if (measured == null) return { detected_midi:null };
  const labels = filename.toLowerCase().split(/[^a-z0-9#♯♭]+/)
    .map(word => noteTerm(word.replace(/^([a-g])s(\d)$/,'$1#$2')))
    .filter(n => n != null && n <= 127);
  if (labels.length !== 1 || labels[0] === measured) return { detected_midi:measured };
  const diff = Math.abs(labels[0]-measured);
  if (diff === 12 || diff === 24) return { detected_midi:measured, octave:labels[0] };
  return { detected_midi:null, pitch_hint:'conflict' };
}

function analyse(channels, filename, forcedCategory) {
  const frames = channels[0].length;
  const duration_s = frames / RATE;
  const peaks = Array(64).fill(0);
  let peak = 0, power = 0, slope = 0, loudest = channels[0];
  for (const data of channels) {
    for (let i = 0; i < frames; i++) {
      const v = data[i], amplitude = Math.abs(v);
      if (!Number.isFinite(v)) throw new Error('Il suono contiene campioni non validi.');
      const bin = Math.floor(i * peaks.length / frames);
      if (amplitude > peaks[bin]) peaks[bin] = amplitude;
      if (amplitude > peak) { peak = amplitude; loudest = data; }
      power += v * v;
      if (i) slope += (v - data[i-1]) ** 2;
    }
  }
  if (peak < 1 / 8388608) throw new Error('Il file è silenzioso. Scegli un altro suono.');
  let first = 0, last = frames - 1;
  while (Math.abs(loudest[first]) < peak * .05) first++;
  while (Math.abs(loudest[last]) < peak * .05) last--;
  // The RMS derivative gives a frequency-like brightness axis for the map.
  const hz = RATE / Math.PI * Math.asin(Math.min(1, .5 * Math.sqrt(slope / power)));
  const hint = forcedCategory || fromName(filename);
  // Keep the estimate even for drums. Correcting a category can then enable
  // pitch following without decoding the file again or editing existing songs.
  const measured = stableNote(loudest, first, last, !hint);
  const {octave, ...pitch} = reconcilePitch(measured, filename);
  const {bands, supportsOctave} = fingerprint(channels, RATE, first, loudest, octave);
  if (supportsOctave) {
    pitch.detected_midi = octave;
    pitch.pitch_hint = 'octave';
  }
  const detected_midi = pitch.detected_midi;
  const note = (!hint || melodicCategory(hint)) ? detected_midi : null;
  const short = last - first < RATE * .6;
  let category = hint;
  if (!category) {
    // A conflicting label can still be a clearly pitched recording. Keep
    // the note chooser available, leaving transposition off until corrected.
    if (measured != null) category = (note ?? measured) < 48 ? 'bass' : 'synth';
    else if (short) category = hz < 180 ? 'kick' : hz > 5800 ? 'hat' : 'perc';
    else category = 'fx';
  }
  // Apply one gain across channels only if the decoded signal would clip PCM.
  if (peak > 1) for (const ch of channels) for (let i = 0; i < frames; i++) ch[i] /= peak;
  return {
    name: (forcedCategory ? filename : filename.replace(/\.[^.]+$/, '')).trim().slice(0, 160) || 'Suono',
    category, root_midi: note, ...pitch, duration_s,
    bands, peaks: peaks.map(p => p / peak),
    x: .1 + .8 * Math.min(1, Math.log1p(hz / 50) / Math.log(201)),
    y: .1 + .8 * Math.min(1, Math.log1p(duration_s / .035) / Math.log(401)),
  };
}

const tooLong = 'Scegli un campione di massimo 60 secondi.';
// Reject long compressed tracks before allocating the full PCM buffer when
// the browser exposes duration. Web Audio does the final check after decoding.
async function preflight(file) {
  if (typeof Audio === 'undefined' || !(file instanceof Blob)) return;
  const el = new Audio(), url = URL.createObjectURL(file);
  try {
    await new Promise(resolve => {
      const timer = setTimeout(resolve, 2000);
      el.onloadedmetadata = el.onerror = () => { clearTimeout(timer); resolve(); };
      el.preload = 'metadata';
      el.src = url;
    });
    if (Number.isFinite(el.duration) && el.duration > 60.1) throw new Error(tooLong);
  } finally {
    el.onloadedmetadata = el.onerror = null;
    el.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

// Chromium may lack native AIFF support. Decode only bounded, uncompressed PCM
// here and use Web Audio for sample-rate conversion, just like native imports.
async function decodeAiff(bytes) {
  const view = new DataView(bytes);
  const u32 = offset => view.getUint32(offset);
  const invalid = () => { throw new Error('File AIFF incompleto o non valido.'); };
  const end = 8 + u32(4);
  if (end > bytes.byteLength) invalid();
  const aifc = u32(8) === 0x41494643;
  let frames, count, bits, rate, little = false, start, stop;
  for (let i = 12; i + 8 <= end;) {
    const tag = u32(i), size = u32(i+4), p = i+8;
    if (p + size > end) invalid();
    if (tag === 0x434f4d4d) { // COMM
      if (count != null || size < (aifc ? 22 : 18)) invalid();
      count = view.getUint16(p);
      frames = u32(p+2);
      bits = view.getUint16(p+6);
      const exponent = view.getUint16(p+8) - 16383;
      rate = Math.round((u32(p+10) / 2**31 + u32(p+14) / 2**63) * 2**exponent);
      const codec = aifc ? u32(p+18) : 0x4e4f4e45;
      little = codec === 0x736f7774; // sowt
      if (!little && codec !== 0x4e4f4e45 && codec !== 0x74776f73)
        throw new Error('AIFF compresso non supportato. Esporta in AIFF PCM o WAV.');
    } else if (tag === 0x53534e44) { // SSND
      if (start != null || size < 8) invalid();
      start = p + 8 + u32(p);
      stop = p + size;
    }
    i = p + size + (size & 1);
  }
  if (!frames || !start || ![8,16,24,32].includes(bits) || !(rate >= 8000 && rate <= 192000)) invalid();
  if (![1,2].includes(count)) throw new Error('Scegli un file mono o stereo.');
  if (frames > rate * 60) throw new Error(tooLong);
  const stride = bits / 8;
  if (start + frames * count * stride > stop) invalid();
  const ctx = new OfflineAudioContext(count, Math.round(frames * RATE / rate) || 1, RATE);
  const pcm = ctx.createBuffer(count, frames, rate);
  for (let ch = 0; ch < count; ch++) {
    const out = pcm.getChannelData(ch);
    for (let i = 0, pos = start + ch * stride; i < frames; i++, pos += count * stride) {
      // Accumulate into a signed 32-bit word, retaining the original sign bit.
      let word = 0;
      for (let j = 0; j < stride; j++)
        word = (word << 8) | view.getUint8(pos + (little ? stride-1-j : j));
      out[i] = (word << (32-bits)) / 2**31;
    }
  }
  if (rate === RATE) return pcm;
  const source = ctx.createBufferSource();
  source.buffer = pcm;
  source.connect(ctx.destination);
  source.start();
  return ctx.startRendering();
}

export async function decodeSample(file, onStep) {
  if (!file?.size) throw new Error('Il file è vuoto.');
  if (file.size > 24 * 1024 ** 2) throw new Error('Scegli un campione di massimo 24 MB.');
  if (typeof OfflineAudioContext === 'undefined') throw new Error('Questo browser non supporta la conversione audio.');
  await preflight(file);
  const bytes = await file.arrayBuffer();
  const header = bytes.byteLength >= 12 && new DataView(bytes);
  const aiff = header && header.getUint32(0) === 0x464f524d && [0x41494646,0x41494643].includes(header.getUint32(8));
  let buffer;
  try {
    // Native decode detaches the input. Keep bytes only for the AIFF fallback.
    buffer = await new OfflineAudioContext(2, 1, RATE).decodeAudioData(aiff ? bytes.slice(0) : bytes);
  } catch {
    if (!aiff) throw new Error('Il browser non riesce a leggere il file. Prova con un WAV o un MP3 valido.');
    buffer = await decodeAiff(bytes);
  }
  if (!buffer.length) throw new Error('Il file è vuoto.');
  if (buffer.length > RATE * 60) throw new Error(tooLong);
  if (![1, 2].includes(buffer.numberOfChannels)) throw new Error('Scegli un file mono o stereo.');
  onStep?.('analisi');
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  const result = analyse(channels, file.name);
  onStep?.('conversione', result.peaks);
  return { ...result, wav: encodeWav(channels, RATE, 24) };
}

// Subtle low/high shelves and a transient contour. Always start with the
// original sample and preserve duration, channel layout and relative balance.
const PROFILES = {
  //          lows, highs, attack (dB)
  kick:      [1.6, -.5, 1.4], snare: [-1, 1, 1.4], clap: [-2, 1, .8],
  hat:       [-3, 1.2, .5], shaker: [-2, .8, -.4], perc: [-.5, .5, 1],
  drums:     [1, .6, .8], bass: [1.8, -1.5, -.5], keys: [-.5, .8, .5],
  guitar:    [-1, 1, .4], strings: [-.5, .6, -2], brass: [.5, .7, .3],
  woodwinds: [-1, .5, -.8], world: [-.5, .7, .2], synth: [.5, .8, 0],
  pad:       [.5, -1, -3], vocal: [-1.5, 1, 0], choir: [-1, .8, -2],
  ambience:  [-.5, -.5, -2], foley: [-1, 1, .8], fx: [.5, 1, .5], loop: [.5, .5, 0],
};

export function adaptSample(channels, sampleRate, category) {
  if (!Object.hasOwn(PROFILES, category)) throw new Error('Scegli una categoria della libreria.');
  const [lo, hi, attack] = PROFILES[category].map(db => 10 ** (db / 20) - 1);
  const a = 1 - Math.exp(-2 * Math.PI * 180 / sampleRate);
  const b = 1 - Math.exp(-2 * Math.PI * 3200 / sampleRate);
  const decay = Math.exp(-1 / (.03 * sampleRate));
  // A phone recording may contain a quiet lead-in. Anchor the transient
  // control at the first audible attack with one shared time for both ears.
  let peak = 0, onset = 0;
  if (attack) {
    for (const data of channels) for (let i=0; i<data.length; i++) peak = Math.max(peak,Math.abs(data[i]));
    while (onset < channels[0].length && Math.max(Math.abs(channels[0][onset]),
      Math.abs(channels[1]?.[onset] || 0)) < peak * .05) onset++;
    peak = 0;
  }
  const out = channels.map(data => {
    const copy = new Float32Array(data.length);
    let low = 0, mid = 0, contour = attack;
    for (let i = 0; i < copy.length; i++) {
      const v = data[i];
      low += a * (v - low);
      mid += b * (v - mid);
      copy[i] = (v + lo * low + hi * (v - mid)) * (1 + contour);
      if (i >= onset) contour *= decay;
      peak = Math.max(peak, Math.abs(copy[i]));
    }
    return copy;
  });
  // Only derived copies: leave 1 dB of peak headroom and lift quiet takes by
  // at most 6 dB. A single fixed gain preserves transients and stereo balance.
  const gain = Math.min(10 ** (.3), 10 ** (-.05) / (peak || 1));
  if (gain !== 1) for (const ch of out) for (let i = 0; i < ch.length; i++) ch[i] *= gain;
  return out;
}

// Only accept our canonical, packed PCM output on this path. Arbitrary user
// files must go through the bounded decoder above before applying a profile.
export function adaptedSample(bytes, category, name) {
  const view = new DataView(bytes);
  const count = bytes.byteLength > 44 ? view.getUint16(22, true) : 0;
  if (![1, 2].includes(count) || view.getUint32(0) !== 0x52494646 || view.getUint32(8) !== 0x57415645 ||
      view.getUint32(12) !== 0x666d7420 || view.getUint32(16, true) !== 16 || view.getUint16(20, true) !== 1 ||
      view.getUint32(24, true) !== RATE || view.getUint16(34, true) !== 24 || view.getUint32(36) !== 0x64617461 ||
      view.getUint32(40, true) !== bytes.byteLength - 44 || (bytes.byteLength - 44) % (3 * count) ||
      bytes.byteLength - 44 > RATE * 60 * 3 * count) {
    throw new Error('Per adattare questo suono, carica di nuovo il file originale.');
  }
  const channels = adaptSample(parseWav(bytes).channels, RATE, category);
  return { ...analyse(channels, name, category), wav: encodeWav(channels, RATE, 24) };
}
