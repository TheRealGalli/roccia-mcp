import { isVoice } from './vista-geo.js';
import { onProjectChange } from './store.js';

// Track isolation follows the transport. Only the explicit passage command borrows the loop.
export function listeningRange({ model, selection }, passage = false) {
  if (!model?.tracks.length || !selection) return null;
  const ids = new Set(selection.tracks);
  const solo = model.tracks.filter(t => !t.mute && (ids.has(t.id) || (passage && !ids.size))).map(t => t.id);
  if (!solo.length) return null;
  if (!passage) return { solo };
  const [a, b] = selection.bars || [];
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || a >= b || b > model.bars) return null;
  return { solo, loop: [a, b] };
}

export function createAscolta(store) {
  let previous = null;
  let current = null;
  let paused = false;
  const audio = () => store.services.audio;

  function switchTracks(range, transport) {
    current = range;
    audio().setIsolation(range, transport);
    store.set({ ...transport, ascolta: !!range, passaggio: !!range?.loop });
  }

  function stop() {
    if (!previous) return false;
    const { solo, mute, loop } = previous;
    previous = null;
    if (store.state.pinnedRows) store.set({ pinnedRows: null });
    if (store.state.quickSolo) store.set({ quickSolo: false, selection: { scope: null, tracks: [], bars: null, hits: null, cell: null } });
    // Invalidate pending play/decode without pausing a running song.
    if (!store.state.playing) audio().stop();
    switchTracks(null, { solo, mute, loop: current?.loop ? loop : store.state.loop });
    return true;
  }

  function rangeFor(passage, backing) {
    const {model,selection} = store.state;
    // The orange handles own a listening set independent of the edit selection.
    if (!backing && !passage && store.state.pinnedRows) {
      return listeningRange({model,selection:{tracks:store.state.pinnedRows}});
    }
    if (!backing) return listeningRange(store.state,passage);
    if (!selection?.tracks?.length || !selection.tracks.every(id => model?.byId.has(id) && isVoice(model.byId.get(id)))) return null;
    const solo = model.tracks.filter(t => !t.mute && !isVoice(t)).map(t => t.id);
    return solo.length ? {solo, backing:true} : null;
  }

  function start(passage = false, backing = false) {
    const a = audio();
    const range = rangeFor(passage,backing);
    if (!range || !a?.setIsolation || !a.ctx) return false;
    const { solo, mute, mode, playing, loop } = store.state;
    if (!previous) paused=false;
    const snapshot = previous ??= { solo, mute, mode, loop };
    if (!current?.loop) snapshot.loop = loop;
    const failed = () => {
      if (previous !== snapshot || range !== current) return;
      stop();
      store.emit('toast', { testo: 'Non riesco ad ascoltare queste tracce', tipo: 'errore' });
    };
    try {
      if (!playing && !current) a.stop();
      a.preview(null);
      switchTracks(range, { solo: range.solo, mute: store.state.pinnedRows ? mute : [], loop: range.loop ?? snapshot.loop });
      if (!playing && !paused) a.play().catch(failed);
      return true;
    } catch {
      failed();
      return false;
    }
  }

  // A mixer adjustment replaces the model, while the instruments stay the same.
  function followSelection() {
    if (!previous) return;
    const passage = !!current.loop && !!store.state.selection?.bars;
    const next = rangeFor(passage,current.backing);
    if (!next) return stop();
    if (JSON.stringify(next) !== JSON.stringify(current)) start(passage,current.backing);
  }
  store.on('selection', followSelection);
  store.on('model', followSelection);
  onProjectChange(store, stop);
  store.on('version', stop);
  store.on('mute', mute => {
    if (previous && store.state.pinnedRows) previous.mute = mute;
  });
  store.on('playing', playing => { if (playing) paused=false; });
  store.on('isolationStop', () => {
    if (store.state.pinnedRows) paused=true;
    else stop();
  });
  return {
    get active() { return !!previous; },
    get previous() { return previous; },
    get backing() { return !!current?.backing; },
    available: (passage = false, backing = false) => !!audio()?.setIsolation && !!rangeFor(passage,backing),
    compare: backing => current && !current.loop && !!current.backing === backing ? stop() : start(false,backing),
    start, stop, toggle: (passage = false) => current && !!current.loop === passage ? stop() : start(passage),
  };
}
