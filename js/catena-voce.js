import { setVoiceTake } from './linee-voce.js';
import { edit } from './model.js';
import { isVoice, printedVoice } from './vista-geo.js';
import { encodeWav } from './wav.js';
import { processVoice } from './voce-dsp.js';

const fields = [
  ['clarity', 'Sibilanti', 'Dolci', 'Attenuate', .5],
  ['presence', 'Presenza', 'Uniforme', 'Decisa', .5],
  ['tune', 'Intonazione', 'Leggera', 'Precisa', 0],
  ['double', 'Doppia', 'Stretta', 'Larga', 0],
  ['space', 'Eco e spazio', 'Vicino', 'Lontano', 0],
];

export function targets(model, ids) {
  const tracks = ids.map(id => model.byId.get(id));
  if (!tracks.length || tracks.length > 2 || !tracks.every(t => t?.ref && isVoice(t))) return [];
  const voices = model.tracks.filter(t=>isVoice(t) && !printedVoice(t));
  if (voices.length === 2 && tracks.length === 1 && !printedVoice(tracks[0])) tracks.push(voices.find(t => t !== tracks[0]));
  return tracks;
}

// The same DSP powers short previews and complete WAVs. Transfer private channel copies,
// never detach a cached AudioBuffer. A single worker handles one voice at a time.
function runWorker(buffer, params, preview, signal) {
  const source = `const processVoice = ${processVoice.toString()};
    const encodeWav = ${encodeWav.toString()};
    onmessage = ({ data: { channels, sr, params, preview } }) => {
      const out = processVoice(channels, sr, params);
      if (preview) postMessage(out, out.map(c => c.buffer));
      else {
        const wav = encodeWav(out, sr, 24);
        postMessage(wav, [wav]);
      }
    };`;
  const length = preview ? Math.min(buffer.length, buffer.sampleRate * 8) : buffer.length;
  const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) },
    (_, c) => buffer.getChannelData(c).slice(0, length));
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  return new Promise((resolve, reject) => {
    const worker = new Worker(url);
    const stop = () => { worker.terminate(); signal.removeEventListener('abort', cancel); };
    const cancel = () => { stop(); reject(new Error('Annullato')); };
    signal.addEventListener('abort', cancel, { once: true });
    worker.onmessage = e => { stop(); resolve(e.data); };
    worker.onerror = () => { stop(); reject(new Error('Elaborazione della voce non riuscita')); };
    worker.postMessage({ channels, sr: buffer.sampleRate, params, preview }, channels.map(x => x.buffer));
  }).finally(() => URL.revokeObjectURL(url));
}

export async function applyVoices(store, tracks, params, signal, progress, process = runWorker) {
  const { model, project, version } = store.state;
  const { api, audio, actions } = store.services;
  const check = () => {
    const st = store.state;
    if (signal.aborted || st.voiceRec || st.model !== model || st.project?.p !== project.p || st.version !== version) {
      throw new Error('Il progetto è cambiato. Riapri Voce.');
    }
  };
  if (!api?.saveProcessed) throw new Error('Il salvataggio delle voci elaborate non è disponibile.');
  if (!tracks.length || tracks.some(t => model.byId.get(t.id) !== t || !isVoice(t))) throw new Error('Seleziona una voce.');
  const replacements = [];
  for (const track of tracks) {
    check();
    progress(track.id);
    const buffer = await audio.sample(track.ref, project.p);
    check();
    const wav = await process(buffer, params, false, signal);
    check();
    const saved = await api.saveProcessed(project.p, 'voce-mix', wav, track.ref, params);
    if (!saved?.file || saved.file === track.ref) throw new Error('Impossibile creare la copia della voce.');
    replacements.push([track.id, saved.file]);
  }
  check();
  // One undo restores every original stem, including any previous chain.
  if (!actions.apply('Effetti voce', arr => replacements.reduce((a, [id, file]) => {
    const track = a.tracks.find(t=>t.id === id);
    // Keep the dry take reachable even after saving a processed version.
    if (track?.parts?.length) return setVoiceTake(a, id, null, {stem:file, parts:track.parts});
    return edit.setSound(a, id, file);
  }, arr))) {
    throw new Error('Impossibile aggiornare le voci.');
  }
}

export function openVoiceChain(store, ids) {
  const { model, project } = store.state;
  const tracks = targets(model, ids);
  if (!tracks.length || !project || document.querySelector('dialog[open]')) return;
  const { audio } = store.services;
  const params = { bpm: model.bpm };
  const dialog = document.createElement('dialog');
  dialog.className = 'voce-chain';
  dialog.setAttribute('aria-labelledby', 'voce-chain-title');
  dialog.innerHTML = `
    <header><h2 id="voce-chain-title">${tracks.length === 2 ? 'Due voci' : 'Voce'}</h2>
      <button type="button" class="vc-close" aria-label="Chiudi">×</button></header>
    <p>Effetti sulle linee intere · ${model.bpm} BPM</p>
    <fieldset>
      ${fields.map(([id, name, low, high, initial]) => {
        params[id] = initial;
        return `<div role="group" aria-label="${name}"><span>${name}</span>${['Off', low, high].map((s, i) =>
          `<button type="button" data-param="${id}" data-level="${i/2}" aria-pressed="${initial === i/2}">${s}</button>`
        ).join('')}</div>`;
      }).join('')}
      <p>Intonazione verso il semitono più vicino. Eco e riverbero seguono il tempo.</p>
      <div class="vc-listen"><select aria-label="Voce da ascoltare"></select>
        <button type="button" class="vc-before">▶ Prima</button>
        <button type="button" class="vc-after">▶ Dopo</button>
        <button type="button" class="vc-pause">Pausa base</button></div>
    </fieldset>
    <p class="vc-status" role="status"></p>
    <footer><span>Gli originali restano nel progetto.</span>
      <button type="button" class="vc-apply pieno">Applica${tracks.length === 2 ? ' a entrambe' : ''}</button></footer>`;
  const get = cls => dialog.querySelector('.vc-' + cls);
  const select = dialog.querySelector('select');
  tracks.forEach((t, i) => select.add(new Option(t.id, i)));
  select.disabled = tracks.length === 1;
  const controller = new AbortController();
  const { signal } = controller;
  let playing = null;
  let busy = false;
  function refresh() {
    const running = store.state.playing;
    get('pause').hidden = !running;
    get('before').hidden = get('after').hidden = running;
    get('apply').disabled = busy || !fields.some(([name]) => params[name]);
    dialog.querySelector('fieldset').disabled = busy;
    get('status').textContent = running ? 'Metti in pausa la base per confrontare la voce.' : 'Confronta i primi 8 secondi della presa.';
  }
  function stop() {
    if (!playing) return;
    playing.src.onended = null;
    playing.src.stop();
    playing.gain.disconnect();
    playing.button.textContent = playing.label;
    playing = null;
  }
  const off = store.on('playing', () => { stop(); if (!busy) refresh(); });
  dialog.onclose = () => { controller.abort(); stop(); off(); dialog.remove(); };
  get('close').onclick = () => dialog.close();
  get('pause').onclick = () => audio.stop();
  select.onchange = stop;
  for (const btn of dialog.querySelectorAll('[data-param]')) {
    btn.onclick = () => {
      stop();
      params[btn.dataset.param] = Number(btn.dataset.level);
      for (const option of btn.parentElement.querySelectorAll('button')) option.setAttribute('aria-pressed', String(option === btn));
      refresh();
    };
  }
  async function perform(button) {
    if (busy) return;
    const same = playing?.button === button;
    stop();
    if (same) return;
    busy = true;
    refresh();
    let error = '';
    try {
      if (store.state.model !== model || store.state.voiceRec) throw new Error('Il progetto è cambiato. Riapri Voce.');
      if (button === get('apply')) {
        await applyVoices(store, tracks, { ...params }, signal, id => { get('status').textContent = 'Elaboro ' + id + '…'; });
        dialog.close();
        store.emit('toast', { testo: 'Effetti voce applicati · ⌘Z annulla' });
        return;
      }
      get('status').textContent = 'Preparo l’ascolto…';
      await audio.unlock();
      const raw = await audio.sample(tracks[select.selectedIndex].ref, project.p);
      if (signal.aborted) return;
      let buf = raw;
      const ctx = audio.ctx;
      if (button === get('after')) {
        const out = await runWorker(raw, params, true, signal);
        buf = ctx.createBuffer(out.length, out[0].length, raw.sampleRate);
        out.forEach((ch, i) => buf.copyToChannel(ch, i));
      }
      if (signal.aborted || store.state.playing || store.state.model !== model) return;
      const src = ctx.createBufferSource(), gain = ctx.createGain();
      const t = ctx.currentTime, duration = Math.min(8, buf.duration);
      gain.gain.setValueAtTime(.8, t);
      gain.gain.setValueAtTime(.8, t + duration * .98);
      gain.gain.linearRampToValueAtTime(0, t + duration);
      gain.connect(audio.masterIn);
      src.buffer = buf;
      src.connect(gain);
      src.start(t, 0, duration);
      playing = { src, gain, button, label: button.textContent };
      button.textContent = '■ Ferma';
      src.onended = stop;
    } catch (e) {
      error = e.message;
    } finally {
      busy = false;
      refresh();
      if (error) get('status').textContent = error;
    }
  }
  for (const cls of ['before', 'after', 'apply']) get(cls).onclick = () => perform(get(cls));
  document.body.appendChild(dialog);
  refresh();
  dialog.showModal();
}
