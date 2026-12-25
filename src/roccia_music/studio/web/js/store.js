// Roccia Studio: the shared state and event bus (contract §6.1). Frozen: change it only through the architect.

export const TOKENS = {
  nero: '#000000',
  testo: '#F3EDE4',
  testo2: '#D9D2C7',
  hitX: '#EFE8DD',
  hitO: '#BDB5A9',
  hitG: '#8F887F',
  grigio2: '#8F887F',
  grigio3: '#3A3631',
  grigio4: '#1A1816',
  crema: '#FFF3C4',
  arancio: '#FF6A1A',
  blu: '#62B8F2',
  font: {
    mono: "'RocciaMono', 'JetBrains Mono', ui-monospace, Menlo, monospace",
    sans: "'Manrope', system-ui, sans-serif",
    title: "'Anton', Impact, sans-serif",
  },
};

export function hitColor(vel) {
  return vel >= 0.9 ? TOKENS.hitX : vel >= 0.6 ? TOKENS.hitO : TOKENS.hitG;
}

function initialState() {
  return {
    backend: null,
    caps: {},
    folder: null,
    library: null,
    projects: [],
    project: null,
    version: null,
    followLive: true,
    model: null,
    base: null,
    diff: null,
    dirty: false,
    view: 'tela',
    selection: { tracks: [], bars: null, cell: null },
    hover: null,
    playing: false,
    ascolta: false,
    passaggio: false,
    voiceRec: null,
    voiceDrafts: [],
    mode: 'anteprima', liveOnly: true,
    loop: null,
    mute: [],
    solo: [],
    requests: [],
    jobs: [],
    status: { browser: 'attesa', claude: 'attesa' },
    hints: '',
    loading: null,
  };
}

const listeners = new Map();

export const store = {
  state: initialState(),
  services: { api: null, audio: null, actions: null, views: null, midi: null },

  /** Current song time in seconds, or null. audio.js replaces it. */
  clock: () => null,

  /** Shallow merge; one event per changed key (with the new value), then 'change' with the keys. */
  set(patch) {
    const changed = [];
    for (const [k, v] of Object.entries(patch || {})) {
      if (this.state[k] !== v) {
        this.state[k] = v;
        changed.push(k);
      }
    }
    for (const k of changed) this.emit(k, this.state[k]);
    if (changed.length) this.emit('change', changed);
    return changed;
  },

  on(event, fn) {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event).add(fn);
    return () => listeners.get(event)?.delete(fn);
  },

  emit(event, payload) {
    const set = listeners.get(event);
    if (!set) return;
    for (const fn of [...set]) {
      try {
        fn(payload);
      } catch (err) {
        console.error(`[store] listener for "${event}" failed`, err);
      }
    }
  },

  /** Tests only. */
  _reset() {
    this.state = initialState();
    this.services = { api: null, audio: null, actions: null, views: null, midi: null };
    this.clock = () => null;
    listeners.clear();
  },
};

// File watchers also refresh the project descriptor for the same song.
// A new descriptor alone must not tear down a gesture, a Solo or a draft.
export function onProjectChange(store, fn) {
  let path = store.state.project?.p;
  return store.on('project', project => {
    if (path === project?.p) return;
    path = project?.p;
    fn(project);
  });
}

export default store;
