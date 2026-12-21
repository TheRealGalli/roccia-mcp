// The WAVs stay on disk. A take is just a reference and its own timeline parts.
import { clone, edit } from './model.js';
import { availableSlots, setVoiceTake, voiceTakes, voiceSlot } from './linee-voce.js';

function freeLane(arr, slot) {
  const tracks = arr.tracks;
  if (!availableSlots({ tracks }).includes(slot)) throw new Error('Linea vocale non disponibile.');
  const id = slot === 2 ? 'voce-2' : 'voce';
  // Tela uses these identifiers to place even a single voice in the right slot.
  if (tracks.some(t => t.id === id)) throw new Error('Il nome della linea è già in uso · ' + id);
  return id;
}

function newLane(arr, source, take, slot, only) {
  const id = freeLane(arr, slot);
  const saved = arr.meta?.voice_takes;
  if (saved) delete saved[id];   // an old row may have had this id
  const shapes = arr.meta?.roccia_vertices;
  if (shapes) {
    const shape = shapes[source.id];
    delete shapes[id];
    if (shape?.ref === source.stem) shapes[id] = { ...clone(shape), ref: take.stem };
    if (only) delete shapes[source.id];
  }
  const mix = arr.meta?.voice_mix;
  if (Array.isArray(mix?.changes)) {
    mix.changes = mix.changes.filter(c => c.id !== id);
    const prior = mix.changes.find(c => c.id === source.id);
    if (prior) {
      if (only) prior.id = id;
      else mix.changes.push({ ...clone(prior), id });
    }
  }
  if (only) {
    // The entire lane moved. Keep routing and the original mixer settings.
    const rename = key => key === source.id ? id : key;
    if (Array.isArray(arr.main)) arr.main = arr.main.map(rename);
    else if (arr.main === source.id) arr.main = id;
    for (const sc of [arr.sidechain].flat()) {
      if (Array.isArray(sc?.from)) sc.from = sc.from.map(rename);
    }
    if (saved) delete saved[source.id];
    source.id = id;
  } else {
    // A separate lane starts with the same mix, without duplicating main.
    const row = { ...clone(source), id, stem: take.stem, parts: take.parts };
    delete row.main;
    arr.tracks.push(row);
  }
  const moved = arr.tracks.find(t=>t.id===id);
  if (voiceSlot(moved)!==slot) moved.role=slot===2 ? 'double' : 'lead';
  return { arr: setVoiceTake(arr, id, 0), activeId: id };
}

/** Delete a take or make it active on another lane. Never mutate the undo snapshot. */
export function editTake(arr, sourceId, index, targetId = null, targetSlot = null) {
  let next = clone(arr);
  const takes = voiceTakes(next, sourceId);
  if (!Number.isInteger(index) || !takes[index]?.stem) throw new Error('Take non disponibile.');
  const source = next.tracks.find(t => t.id === sourceId);
  const take = takes[index];
  const only = takes.length === 1;
  let activeId = only ? null : sourceId;
  if (targetId != null) {
    if (sourceId === targetId) throw new Error('Scegli un’altra linea vocale.');
    next = setVoiceTake(next, targetId, null, take);
    activeId = targetId;
  } else if (targetSlot != null) {
    const moved = newLane(next, source, take, targetSlot, only);
    if (only) return moved;
    ({ arr: next, activeId } = moved);
  }
  if (only) return { arr: edit.removeTrack(next, sourceId), activeId };

  // Switch before removing the active entry. Otherwise voiceTakes treats the
  // remaining list as stale, and would forget all the alternative recordings.
  if (source.stem === take.stem) {
    next = setVoiceTake(next, sourceId, index + 1 < takes.length ? index + 1 : index - 1);
  }
  next.meta.voice_takes[sourceId] = takes.filter((_, i) => i !== index);
  return { arr: next, activeId };
}
