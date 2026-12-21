import { cellOf, edit } from './model.js';
import { addHitsPart } from './midi.js';

const names = ['Do', 'Do♯', 'Re', 'Re♯', 'Mi', 'Fa', 'Fa♯', 'Sol', 'Sol♯', 'La', 'La♯', 'Si'];
const label = n => n == null ? '·' : names[n % 12] + (Math.floor(n / 12) - 1);
const valid = n => Number.isInteger(n) && n >= 0 && n <= 127;

export function pianoStart(selection) {
  const { cell, bars } = selection;
  return Math.max(0, cell ? cellOf(cell.bar, cell.step) : (bars?.[0] ?? 0) * 16);
}

export function pianoTarget(track) {
  const melodic = t => t?.kind === 'sound' && t.ref && Number.isFinite(t.root_midi)
    && t.bus !== 'drums' && !['kick', 'snare', 'hat_closed', 'hat_open', 'clap', 'tom', 'perc'].includes(t.role);
  if (melodic(track)) return track;
  return { ref: 'starter:synth/misc/beat-oneshots-scr-a', root_midi: 66.01 };
}

export function writeMelody(arr, target, start, notes) {
  const hits = [];
  notes.forEach((note, i) => {
    if (note == null) return;
    if (!valid(note) || start + i >= arr.bars * 16) throw new Error('Nota fuori dal brano.');
    hits.push([Math.floor((start + i) / 16), (start + i) % 16, 0.78, note]);
  });
  if (!hits.length) throw new Error('Suona almeno una nota.');
  if (target.id) return addHitsPart(arr, target.id, hits);
  const out = edit.addSoundTrack(arr, { ...target, id: 'melodia', bus: 'music', parts: [{ hits }] });
  Object.assign(out.tracks.at(-1), { choke: true, max_s: 1.2 });
  return out;
}

export function openPiano(store) {
  const { model, selection } = store.state;
  const { audio, actions, midi } = store.services;
  if (!model || model.legacy) return store.emit('toast', { testo: 'Apri un brano modificabile.', tipo: 'info' });
  if (document.querySelector('dialog.piano[open]')) return;
  const track = model.byId.get(selection.cell?.track ?? selection.tracks[0]);
  const start = pianoStart(selection);
  const limit = model.bars * 16 - start;
  const notes = [];
  const target = pianoTarget(track);
  let base = Math.min(108, Math.max(0, Math.floor(target.root_midi / 12) * 12));
  let busy = false, timer, previous;
  const dialog = document.createElement('dialog');
  dialog.className = 'piano';
  dialog.setAttribute('aria-labelledby', 'piano-title');
  dialog.innerHTML = `
    <header><h2 id="piano-title">Piano</h2><span data-sound></span>
      <button data-close aria-label="Chiudi">×</button></header>
    <p>Suona un tasto per aggiungere una nota. Ogni battuta ha 16 passi.</p>
    <section><button data-down>Più grave</button><button data-up>Più acuto</button>
      <button data-midi>Collega MIDI</button><button data-voice>Da voce</button></section>
    <div class="piano-keys"></div>
    <div class="piano-line" aria-label="Melodia"></div>
    <section><span data-position></span><button data-rest>Pausa</button>
      <button data-back>Togli ultima</button><button data-clear>Svuota</button></section>
    <p role="status"></p>
    <footer><button data-play>Riascolta</button><button class="pieno" data-save>Aggiungi al brano</button></footer>`;
  const get = name => dialog.querySelector('[data-' + name + ']');
  const keys = dialog.querySelector('.piano-keys');
  const line = dialog.querySelector('.piano-line');
  const status = dialog.querySelector('[role=status]');
  get('voice').hidden = track?.kind !== 'stem';
  get('midi').hidden = !midi;
  function refresh() {
    const pos = start + notes.length;
    const full = notes.length >= limit;
    get('position').textContent = full ? 'Fine brano' : `Battuta ${Math.floor(pos / 16)} · Passo ${pos % 16}`;
    line.textContent = notes.map(label).join('  ') || 'Suona la prima nota';
    line.scrollLeft = line.scrollWidth;
    get('down').disabled = base <= 0;
    get('up').disabled = base >= 108;
    get('rest').disabled = busy || full;
    get('clear').disabled = get('back').disabled = busy || !notes.length;
    get('voice').disabled = busy || notes.length > 0;
    get('save').disabled = get('play').disabled = busy || !notes.some(valid);
    for (const key of keys.children) key.disabled = busy;
  }
  function stop() {
    clearTimeout(timer);
    timer = null;
    get('play').textContent = 'Riascolta';
    audio.preview(null);
  }
  function sound(note) {
    audio.preview(note == null ? null : target.ref, { p: store.state.project?.p, note, root_midi: target.root_midi });
    const key = keys.children[note - base];
    if (note != null && key) key.animate([{ background: 'var(--arancio)' }, {}], 300);
  }
  function append(note) {
    if (busy || !dialog.open) return;
    if (timer) stop();
    sound(note);
    if (notes.length >= limit) {
      status.textContent = 'Brano finito. Togli una nota per fare spazio.';
      return;
    }
    status.textContent = '';
    notes.push(note);
    refresh();
  }
  function keyboard() {
    keys.replaceChildren();
    let whites = 0;
    for (let n = base; n <= base + 12; n++) {
      const key = document.createElement('button');
      const black = names[n % 12].includes('♯');
      key.className = black ? 'black' : 'white';
      if (black) key.style.left = (whites * 12.5) + '%';
      else whites++;
      key.textContent = names[n % 12];
      key.setAttribute('aria-label', label(n));
      key.onclick = () => append(n);
      keys.append(key);
    }
    refresh();
  }
  get('up').onclick = () => { base += 12; keyboard(); };
  get('down').onclick = () => { base -= 12; keyboard(); };
  get('rest').onclick = () => append(null);
  function remove(count) {
    stop();
    notes.splice(-count);
    status.textContent = '';
    refresh();
  }
  get('back').onclick = () => remove(1);
  get('clear').onclick = () => remove(notes.length);
  get('play').onclick = () => {
    if (timer) return stop();
    get('play').textContent = 'Ferma';
    let index = 0;
    function next() {
      if (index >= notes.length) return stop();
      sound(notes[index++]);
      timer = setTimeout(next, model.stepS * 1000);
    }
    next();
  };
  get('voice').onclick = async () => {
    busy = true;
    refresh();
    status.textContent = 'Ascolto la voce…';
    try {
      const { melodiaVoce } = await import('./voce.js');
      const melody = (await melodiaVoce(store)).slice(0, limit);
      if (!melody.some(valid)) throw new Error('Non trovo note in questa voce.');
      for (const n of melody) notes.push(valid(n) ? n : null);
      status.textContent = 'Riascolta le note prima di aggiungerle al brano.';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = false;
      refresh();
    }
  };
  get('midi').onclick = async () => {
    get('midi').disabled = true;
    try {
      await midi.init();
      if (!dialog.open) return;
      if (!midi.available) throw new Error(midi.nota || 'MIDI non disponibile.');
      previous = midi.noteOn;
      midi.noteOn = n => { if (valid(n)) append(n); };
      get('midi').textContent = 'MIDI attivo';
      if (!midi.inputs.some(i => i.attivo)) status.textContent = 'Collega una tastiera MIDI.';
    } catch (error) {
      status.textContent = error.message;
      get('midi').disabled = false;
    }
  };
  get('save').onclick = () => {
    if (model !== store.state.model) {
      status.textContent = 'Il brano è cambiato. Riapri il piano.';
      return;
    }
    const result = actions.apply('Aggiungi melodia', arr => writeMelody(arr, target, start, notes));
    if (result) {
      const id = target.id || result.tracks.at(-1).id;
      const hits = result.byId.get(id).parts.at(-1).hits.map(([bar, step]) => ({ track: id, bar, step }));
      actions.select({ scope: 'zona', tracks: [id], hits, cell: null,
        bars: [Math.floor(start / 16), Math.ceil((start + notes.length) / 16)] });
      dialog.close();
    }
  };
  get('close').onclick = () => dialog.close();
  dialog.onkeydown = e => e.stopPropagation();
  dialog.onclose = () => {
    if (previous) midi.noteOn = previous;
    stop();
    dialog.remove();
  };
  document.body.append(dialog);
  get('sound').textContent = target.id || 'Nuova traccia · Sintetizzatore';
  keyboard();
  dialog.showModal();
}
