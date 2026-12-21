// A draft from the written score. No playback, state changes or file writes.
import { isolatedGain, rateFor } from './audio.js';
import { scoreEvents } from './spartito.js';
import { edit, keyToEnglish } from './model.js';
import { guessRole, roleWord } from './costellazione-geo.js';
import { busRank, sectionAt } from './vista-geo.js';

const midi = n => Number.isFinite(n) && n >= 0 && n <= 127;
const position = e => e.bar + e.step / 16;
const roundStep = step => Math.round(step * 1e6) / 1e6;

function family(category, root) {
  if (['drums', 'perc'].includes(category)) return 'drums';
  if (['fx', 'foley', 'ambience', 'ir'].includes(category)) return 'fx';
  if (category === 'bass') return 'bass';
  // Unpitched vocals, glissandi and bowed textures belong with the
  // instruments, even when there is no reliable pitch to transpose.
  return (category || root != null) ? 'music' : 'drums';
}

// A sample with a known pitch on an unpitched rhythm follows the song key.
// No invented melody when there is neither a written note nor a key.
export function layerTonic(key, root, category) {
  if (!midi(root) || !['music','bass'].includes(family(category, root))) return null;
  const match = /^([A-G])([b#]?)(?:\s|$)/.exec(keyToEnglish(key) || '');
  if (!match) return null;
  const pc = 'C D EF G A B'.indexOf(match[1]) + (match[2] === '#' ? 1 : match[2] ? -1 : 0);
  const n = pc + 12 * Math.round((root - pc) / 12);
  return n < 0 ? n + 12 : n > 127 ? n - 12 : n;
}

function chooseSource(model, trackId, from, to, bus, role, score) {
  const selected = model.byId.get(trackId);
  const hits = t => t.events.filter(e => {
    const b = position(e);
    // Reverse cymbals and risers are written at the boundary they lead into.
    return e.vel > 0 && (e.align_end ? b > from && b <= to : b >= from && b < to);
  });
  const events = selected && hits(selected);
  if (events?.length) return { track: selected, events };

  const written = scoreEvents(score, selected, model, from, to);
  if (written.length) return { track: selected, events: written, midi: true };

  // Prefer an audible sibling of the same role, then the same family.
  // Without a matching score, never infer pitches from an audio filename.
  let best = null;
  for (const t of model.tracks) {
    if (t.kind !== 'sound' || t.mute || t === selected) continue;
    const sameRole = role && guessRole(t.ref, t).ruolo === role;
    const sameBus = busRank(t.bus) === busRank(bus);
    const pitched = ['bass', 'music'].includes(bus) && [1, 2].includes(busRank(t.bus));
    if (!sameRole && !sameBus && !pitched) continue;
    const rank = (sameRole ? 4 : 0) + (sameBus ? 2 : 0) + (selected?.bus === t.bus ? 1 : 0);
    if (best && best.rank >= rank) continue;
    const phrase = hits(t);
    if (phrase.length) best = { track: t, events: phrase, rank };
  }
  return best;
}

// Move the phrase as a whole by octaves only if the new sample would be
// stretched by over an octave. Keep the intervals of chords and melodies.
function octaveShift(notes, root) {
  if (!notes.length || root == null) return 0;
  const sorted = notes.slice().sort((a,b) => a-b);
  const delta = root - sorted[Math.floor(sorted.length / 2)];
  if (Math.abs(delta) <= 12) return 0;
  const low = Math.ceil(-sorted[0] / 12), high = Math.floor((127 - sorted.at(-1)) / 12);
  return 12 * Math.max(low, Math.min(high, Math.round(delta / 12)));
}

// Keep the strongest onset in each occupied beat, including its whole
// chord. Equal accents favour the earlier attack. No grid quantisation.
function accentsOf(events) {
  const best = new Map();
  for (const e of events) {
    const beat = Math.floor(position(e) * 4 + 1e-8);
    if (!best.has(beat) || e.vel > best.get(beat).vel) best.set(beat, e);
  }
  const times = new Set([...best.values()].map(e => e.t));
  return events.filter(e => times.has(e.t));
}

// Sum the voices actually overlapping in time (including staggered chords).
// This is a conservative gain estimate, not a limiter on the master.
function layerGain(track, hits, stepS, root, clip) {
  const edges = [];
  let played = 0;
  for (const [bar, step, vel, note, duration] of hits) {
    const rate = rateFor(note, root);
    played = Math.max(played, duration * stepS * rate);
    const start = bar * 16 + step;
    const length = clip?.duration > 0 ? clip.duration / rate / stepS : Infinity;
    edges.push([start, vel], [roundStep(start + Math.min(duration, length)), -vel]);
  }
  return layerLevel(track, edges, clip, played);
}

// A borrowed phrase and a simultaneous layer use the same headroom.
export function layerLevel(track, edges, clip, played) {
  edges.sort((a,b) => a[0] - b[0] || a[1] - b[1]);
  let sum = 0, peak = 1;
  for (const [, delta] of edges) {
    sum += delta;
    peak = Math.max(peak, sum);
  }
  const base = Math.min(-9, track.gain_db - 4);
  return Math.floor(10 * (base + 20 * Math.log10(isolatedGain(clip, played) / peak)) + 1e-8) / 10;
}

/**
 * Return a projected V5 arrangement and the actual source id. Positions are
 * zero-based, [from, to). The caller owns audition, confirmation and undo.
 */
export function proposePhrase(model, sound, trackId, bar, { accents = false, clip, score, durationOf } = {}) {
  if (!model?.arr || model.legacy || !model.byId) return { error: 'Apri un brano modificabile.' };
  if (typeof sound?.ref !== 'string' || !sound.ref.trim()) return { error: 'Scegli un suono della Libreria.' };
  if (!Number.isFinite(bar) || bar < 0 || bar >= model.bars) return { error: 'Scegli una battuta dentro il brano.' };
  const section = sectionAt(model, bar);
  const from = Math.max(0, section?.from ?? Math.floor(bar));
  const to = Math.min(model.bars, section?.to ?? Math.floor(bar) + 1);
  const { categoria, ruolo } = guessRole(sound.ref, null, sound);
  const root = midi(sound.root_midi) ? sound.root_midi : null;
  const bus = family(categoria, root);
  const source = chooseSource(model, trackId, from, to, bus, ruolo, score);
  if (!source) return { error: 'Qui manca una frase compatibile. Scegli una riga con dei punti in questa sezione.' };

  const { track } = source;
  // The recorder's end can be earlier than max_s (a ceiling, not a
  // written note length). Do not fill that rest with a much longer layer.
  // Ask only about the actual source, including a fallback on another row.
  const sourceSeconds = track.kind === 'sound' ? durationOf?.(track) : null;
  const strong = accentsOf(source.events);
  const canThin = strong.length < source.events.length;
  const events = accents && canThin ? strong : source.events;
  const melodic = root != null && (bus === 'music' || bus === 'bass');
  // The pitches of percussion MIDI can be instrument selectors (e.g.
  // different darbuka strokes). Transfer only the rhythm in that case.
  const drumKeys = source.midi && busRank(track.bus) === 0;
  const tune = !drumKeys && (melodic || (root != null && bus === 'drums' && busRank(track.bus) === 0));
  const sourceNote = e => midi(e.note) ? e.note : midi(track.root_midi) && [1,2].includes(busRank(track.bus)) ? track.root_midi : null;
  const notes = tune ? source.events.map(sourceNote).filter(midi) : [];
  const shift = octaveShift(notes, root);
  const base = layerTonic(model.key, root, categoria);
  const following = new Map();
  if (accents && canThin) {
    const all = source.events;
    for (let i = 1; i < all.length; i++) {
      if (all[i-1].t !== all[i].t) following.set(all[i-1].t, position(all[i]));
    }
  }
  const hits = [];
  for (let i = 0; i < events.length;) {
    // Preserve fractional swing and simultaneous notes. A chord becomes a
    // single accent on a drum, rather than stacked identical copies.
    let j = i + 1;
    while (j < events.length && events[j].t === events[i].t) j++;
    const chord = events.slice(i,j);
    const voices = melodic && !drumKeys ? chord : [chord.reduce((a,b) => a.vel >= b.vel ? a : b)];
    const next = j < events.length ? position(events[j]) : to;
    for (const e of voices) {
      const pitch = sourceNote(e);
      const note = tune && pitch != null ? pitch + shift : base;
      let start = position(e);
      if (e.align_end) {
        const rate = rateFor(note, root);
        start = Math.max(from, start - (clip?.duration || sound.duration_s || model.stepS) / rate / model.barS);
      }
      const end = e.align_end ? position(e) : to;
      // A file without an explicit duration cannot cover the next accent.
      const gate = e.max_s > 0 ? e.max_s / model.stepS : Infinity;
      // Removing an onset can give the preceding sample some air, but
      // must not stretch it through an existing rest or undo a choke.
      let until = e.choke || !e.max_s ? next : end;
      if (accents && canThin && !e.align_end) {
        const original = following.get(e.t) ?? to;
        if (e.choke) until = original;
        else if (!e.max_s && original < next) until = Math.min(next, start + .25);
      }
      const available = 16 * (Math.min(end, until) - start);
      // Preserve explicit durations, including a long written note whose
      // original instrument died away early. Reverse hits land on their end.
      const natural = !e.align_end && !e.durSteps && sourceSeconds > 0
        ? sourceSeconds / rateFor(e.note, track.root_midi) / model.stepS : Infinity;
      const duration = roundStep(Math.min(gate, available, natural));
      if (duration <= 0) continue;
      const pos = roundStep(start * 16);
      const b = Math.floor(pos / 16);
      hits.push([b, roundStep(pos - b * 16), e.vel, note, duration]);
    }
    i = j;
  }
  if (!hits.length) return { error: 'Scegli una riga con note in questa sezione.' };

  const id = (roleWord(ruolo || categoria) || 'suono').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24);
  const arr = edit.addSoundTrack(model.arr, { id, bus, ref: sound.ref, root_midi: root, parts: [{ hits }] });
  const added = arr.tracks.pop();
  added.gain_db = layerGain(track, hits, model.stepS, root, clip);
  const entry = arr.sounds[added.sound];
  if (ruolo) entry.role = ruolo;
  if (sound.licence) entry.licence = sound.licence;
  if (sound.description) entry.description = sound.description;
  arr.tracks.splice(track.index + 1, 0, added);
  return { arr, id: added.id, source: track.id, from, to, count: hits.length,
    ...(source.midi ? { score: melodic && !drumKeys ? 'note MIDI' : 'ritmo MIDI' } : {}),
    canThin, accents: accents && canThin };
}
