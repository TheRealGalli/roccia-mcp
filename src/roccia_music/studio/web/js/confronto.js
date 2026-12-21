import { buildModel, versionLabel } from './model.js';

let active = null;
let loading = false;

export function compatible(a, b) {
  return !a.legacy && !b.legacy && a.bpm === b.bpm && a.end.bar === b.end.bar;
}

export async function compare(store, name) {
  if (loading) throw new Error('Sto già caricando un render per il confronto.');
  const { audio, api } = store.services;
  const { project, version, model } = store.state;
  const a = project?.versioni.find(v => v.nome === version);
  const b = project?.versioni.find(v => v.nome === name);
  if (!model || !a?.render?.mix || !b?.render?.mix || a === b) throw new Error('Servono due versioni con il render.');
  function ready() {
    const s = store.state;
    return s.model === model && s.project?.p === project.p && s.version === version && !s.dirty && !s.voiceRec &&
      s.mode === 'render' && !s.solo?.length && !s.mute?.length && !s.ascolta;
  }
  if (!ready()) throw new Error('Passa al render completo e disattiva Solo e Muto per il confronto.');
  if (!audio?.compareBuffer) throw new Error('Audio non disponibile.');
  active?.();
  loading = true;
  let buffer;
  try {
    const other = buildModel(await api.readJSON(b.file, project.p));
    if (!compatible(model, other)) throw new Error('Per allineare i render servono gli stessi BPM e la stessa battuta finale.');
    store.emit('toast', { testo: 'Carico il confronto · ' + name });
    await audio.load();
    if (!ready()) return;
    buffer = await audio.ctx.decodeAudioData(await api.readFile(b.render.mix, project.p));
    if (!ready()) return;
  } finally { loading = false; }

  const root = document.createElement('div');
  root.className = 'confronto';
  root.innerHTML = '<button type="button"></button><button type="button"></button><button type="button" aria-label="Chiudi confronto e torna ad A">×</button>';
  const [first, second, close] = root.children;
  first.textContent = 'A · ' + version;
  second.textContent = 'B · ' + name;
  first.title = 'Torna al render aperto · ' + versionLabel(version);
  second.title = 'Ascolta il render di confronto · ' + versionLabel(name);
  close.title = 'Chiudi confronto e torna ad A';
  const levels = document.querySelector('.hud-lufs');
  function choose(useB) {
    audio.compareBuffer(useB ? buffer : null);
    first.setAttribute('aria-pressed', String(!useB));
    second.setAttribute('aria-pressed', String(useB));
    if (levels) levels.hidden = useB;
  }
  function finish() {
    active = null;
    off();
    files();
    root.remove();
    choose(false);
    buffer = null;
  }
  choose(true);
  first.onclick = () => choose(false);
  second.onclick = () => {
    try { choose(true); } catch (e) { finish(); store.emit('toast', { testo: e.message, tipo: 'errore' }); }
  };
  close.onclick = finish;
  document.querySelector('.hud-trasporto').prepend(root);
  active = finish;
  const off = store.on('change', () => { if (!ready()) finish(); });
  const files = store.on('files', paths => {
    if (paths.some(p => [a,b].some(v => p.endsWith('/' + v.render.mix) || p === v.render.mix))) finish();
  });
}
