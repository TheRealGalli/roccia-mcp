import { melodiaVoce } from './voce.js';
import { pianoTarget, writeMelody } from './piano.js';
import { isVoice } from './vista-geo.js';

// Analyse only the region occupied by the take, even if the whole row was selected.
export async function daVoce(store) {
  const { model, selection, project } = store.state;
  const { actions } = store.services;
  const report = (testo, tipo = 'info') => store.emit('toast', { testo, tipo });
  try {
    const track = model?.byId.get(selection?.tracks?.[0]);
    if (!track || !isVoice(track) || selection.tracks.length !== 1) throw new Error('Scegli una sola linea vocale.');
    const range = selection.scope === 'zona' && selection.bars ? selection.bars : [0, model.bars];
    const parts = track.loops.filter(p => p.bar < range[1] && p.toBar > range[0] && p.gain > 0);
    if (!parts.length) throw new Error('Questa zona non contiene una voce.');
    const from = Math.max(0, range[0], Math.floor(Math.min(...parts.map(p => p.bar))));
    const to = Math.min(model.bars, range[1], Math.ceil(Math.max(...parts.map(p => p.toBar))));
    const state = { ...store.state, selection: { ...selection, cell: null, bars: [from, to] } };
    const notes = await melodiaVoce({ state, services: store.services });
    if (model !== store.state.model || project.p !== store.state.project?.p || selection !== store.state.selection ||
        store.state.voiceRec) return report('La selezione è cambiata. Riprova.');
    // Reuse a pitched instrument if available, without adding hits to its own pattern.
    const melodic = model.tracks.find(t => t.bus === 'music' && pianoTarget(t) === t);
    const { ref, root_midi } = pianoTarget(melodic);
    const result = actions.apply('Note dalla voce', arr => writeMelody(arr, { ref, root_midi }, from * 16, notes));
    if (!result) return;
    const id = result.tracks.at(-1).id;
    actions.select({ scope: 'riga', tracks: [id], bars: [from, to], cell: null });
    report(notes.filter(Number.isInteger).length + ' note · Cambia per scegliere il timbro · ⌘Z annulla', 'ok');
  } catch (e) { report(e.message, 'errore'); }
}
