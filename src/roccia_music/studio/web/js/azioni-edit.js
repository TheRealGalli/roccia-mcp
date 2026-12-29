import { t as txt } from './lingua.js';
// Tela addresses a cell at a time, including every note of a chord. Preserve
// the precise onset of each event even when several share a drawn cell.
import { cellOf, clone, partToHits } from './model.js';
import { assertLocks } from './protezioni.js';
import { busRank, selHits } from './vista-geo.js';

const at = h => h[0] * 16 + h[1];
const round = n => Math.round(n * 1e6) / 1e6;

export function targets(model, selection) {
  const tracks = (selection?.tracks || []).map(id => model.byId.get(id)).filter(Boolean);
  const hits = new Map(tracks.map(t => [t.id, new Set()]));
  for (const h of selection?.hits || []) hits.get(h.track)?.add(cellOf(h.bar, h.step));
  function includes(id, cell) {
    if (selection.scope === 'riga') return true;
    if (selection.scope === 'zona') return cell >= selection.bars[0]*16 && cell < selection.bars[1]*16;
    return hits.get(id)?.has(cell);
  }
  const sounds = tracks.filter(t => t.kind === 'sound');
  const active = sounds.filter(t => t.events.some(e => includes(t.id, cellOf(e.bar,e.step))));
  return { tracks, active, includes };
}

export function editChoices(model, selection, {active, includes} = targets(model,selection)) {
  if (!active.length) return [];
  const choices = [
    ['velocity', txt('Intensità', 'Velocity'), '%', 90, 1, 200, txt('La velocity regola la forza dei colpi. Al 90% li alleggerisci mantenendo gli accenti.', 'Velocity controls how hard each hit is played. At 90% the hits soften while keeping the accents.')],
  ];
  if (active.every(t => Number.isFinite(t.root_midi)))
    choices.push(['pitch', txt('Trasponi', 'Transpose'), txt('semitoni', 'semitones'), 1, -24, 24, txt('Sposta tutte le note, compresi gli accordi.', 'Shift every note, including those in chords.')]);
  if (active.some(t => t.events.some(e => {
    const cell = cellOf(e.bar,e.step);
    return cell % 2 && includes(t.id,cell);
  }))) choices.push(['swing', 'Swing', '%', 20, -45, 45, txt('Sposta i sedicesimi deboli di una frazione di passo. I valori negativi anticipano.', 'Shift offbeat sixteenths by a fraction of a step. Negative values move them earlier.')]);
  if (active.every(t => busRank(t.bus) === 0))
    choices.push(['ghost', txt('Varia batteria', 'Ghost notes'), '%', 35, 1, 90, txt('Aggiungi un colpo leggero un sedicesimo prima di ogni accento sul quarto, nelle celle libere.', 'Add a soft hit one sixteenth before each quarter-note accent if the cell is empty.')]);
  const offset = selection.scope === 'zona' ? Math.round((selection.bars[1]-selection.bars[0])*16) : 16;
  choices.push(['copy', txt('Duplica', 'Duplicate'), txt('sedicesimi', 'sixteenths'), Math.max(1,offset), 1, model.bars*16,
    txt('Copia avanti nel brano, solo su celle libere. Una battuta vale 16 passi.', 'Copy to empty cells later in the song. Each bar has 16 steps.')]);
  return choices.map(([key,label,unit,value,min,max,hint]) => ({key,label,unit,value,min,max,hint}));
}

export function editableChoices(model,selection,scope=targets(model,selection)) {
  const locks = new Set(scope.active.flatMap(t=>model.arr.meta?.roccia_locks?.[t.id] || []));
  return editChoices(model,selection,scope).filter(({key})=>{
    if (key !== 'swing' && locks.has('notes')) return false;
    return !locks.has('timing') || ['pitch','velocity'].includes(key);
  });
}

function occupied(model,track) {
  const taken = new Set(track.events.map(e => cellOf(e.bar,e.step)));
  for (const p of model.arr.meta?.roccia_pauses || []) if (p.id === track.id) taken.add(p.cell);
  return taken;
}

function ghostFits(selection,includes,id,taken,pos,cell) {
  return cell % 4 === 0 && pos >= 1 && !taken.has(cell-1) &&
    (selection.scope !== 'zona' || includes(id,cell-1));
}

// Check quick suggestions against events without cloning a song on dialog open.
export function canSuggest(model,selection,{active,includes},{key,value}) {
  if (key === 'velocity') return true;
  const end = Math.min(model.bars, model.end.bar)*16;
  for (const t of active) {
    const taken = key === 'copy' || key === 'ghost' ? occupied(model,t) : null;
    for (const e of t.events) {
      const pos = e.bar*16+e.step, cell = Math.round(pos);
      if (!includes(t.id,cell)) continue;
      if (key === 'ghost' && ghostFits(selection,includes,t.id,taken,pos,cell)) return true;
      if (key === 'copy' && (taken.has(cell+value) || pos+value >= end || cell+value >= end)) return false;
      if (key === 'swing' && cell%2 && (Math.round(pos+value/100) !== cell || pos+value/100 >= end)) return false;
      if (key === 'pitch' && (e.note ?? t.root_midi) + value > 127) return false;
    }
  }
  return key !== 'ghost';
}

export function editSelection(model, selection, key, value) {
  const choice = editChoices(model, selection).find(c => c.key === key);
  if (!choice) throw new Error(txt('Azione non disponibile per questa selezione.', 'This action is unavailable for the current selection.'));
  if (!Number.isInteger(value) || value < choice.min || value > choice.max)
    throw new Error(txt(`Usa un numero intero fra ${choice.min} e ${choice.max}.`,
      `Enter a whole number between ${choice.min} and ${choice.max}.`));
  const { active, includes } = targets(model, selection);
  const arr = clone(model.arr);
  const created = [];
  let count = 0;
  const end = Math.min(model.bars, model.end.bar) * 16;
  for (const track of active) {
    const taken = key === 'copy' || key === 'ghost' ? occupied(model,track) : null;
    const parts = arr.tracks[track.index].parts;
    parts.forEach((source, i) => {
      const part = source.hits ? source : partToHits(source);
      const extras = [];
      const before = count;
      for (const h of part.hits) {
        const pos = at(h), cell = Math.round(pos);
        if (!includes(track.id,cell)) continue;
        if (key === 'velocity') {
          if (value === 100 || !h[2]) continue;
          h[2] = round(h[2] * value / 100);
        } else if (key === 'pitch') {
          if (!value) continue;
          const note = (h[3] ?? part.note ?? track.note ?? track.root_midi) + value;
          if (!Number.isFinite(note) || note < 0 || note > 127) throw new Error(txt('Una nota uscirebbe dall’intervallo MIDI 0–127.', 'A note would fall outside the MIDI range of 0–127.'));
          h[3] = note;
        } else if (key === 'swing') {
          if (cell % 2 === 0 || !value) continue;
          const dest = round(pos + value / 100);
          if (Math.round(dest) !== cell || dest < 0 || dest >= end)
            throw new Error(txt('Un colpo uscirebbe dalla sua cella. Riduci lo swing.', 'A hit would leave its cell. Reduce the swing.'));
          h[0] = Math.floor(dest / 16);
          h[1] = round(dest - h[0]*16);
        } else {
          const ghost = key === 'ghost';
          const delta = ghost ? -1 : value;
          const dest = pos + delta;
          if (ghost && !ghostFits(selection,includes,track.id,taken,pos,cell)) continue;
          if (dest < 0 || dest >= end || cell + delta >= end)
            throw new Error(txt('La copia supera la fine del brano. Riduci la distanza o seleziona meno colpi.', 'The copy would go past the end of the song. Shorten the offset or select fewer hits.'));
          if (taken.has(cell + delta)) throw new Error(txt('La copia incontrerebbe un colpo attivo o spento. Scegli un’altra distanza.', 'The copy would overlap an active or muted hit. Choose a different offset.'));
          const b = Math.floor(dest/16);
          const copy = [b, round(dest - b*16), ...h.slice(2)];
          if (ghost) copy[2] = round(h[2] * value/100);
          extras.push(copy);
          created.push({track:track.id, bar:Math.floor((cell+delta)/16), step:(cell+delta)%16});
        }
        count++;
      }
      if (before === count) return;
      if (extras.length) part.hits = part.hits.concat(extras).sort((a,b) => at(a)-at(b));
      parts[i] = part;
    });
  }
  if (!count) throw new Error(key === 'ghost' ? txt('Nessun accento con spazio per un colpo leggero.', 'No accent has room for a ghost note.') : txt('Nessuna variazione.', 'No change.'));
  if (!arr.bars) arr.bars = model.bars;
  assertLocks(model.arr,arr);
  return {arr, count, label:choice.label + ' · ' + value + ' ' + choice.unit,
    selection:created.length ? selHits(created) : selection};
}
