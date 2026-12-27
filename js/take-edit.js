// The WAVs stay on disk. A take is just a reference and its own timeline parts.
import { clone, edit, buildModel, barSeconds } from './model.js';
import { printedVoice, isVoice } from './vista-geo.js';
import { assertLocks } from './protezioni.js';
import { equal } from './gesto.js';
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

// Alignment changes only the timeline. Keep a per-take origin so a reset
// also restores material hidden before zero. Never undo a subsequent trim,
// montage or BPM change by silently reusing an out-of-date origin.
function alignmentState(arr, id) {
  const track = arr.tracks.find(t => t.id === id);
  if (!isVoice(track) || printedVoice(track) || !track?.stem || !track.parts?.length)
    throw Error('Scegli una take vocale originale.');
  if (arr.meta?.roccia_locks?.[id]?.includes('timing'))
    throw Error('Tempo bloccato su ' + id + '. Sbloccalo in Alternative per allineare la voce.');
  const key = JSON.stringify([id, track.stem]);
  const saved = arr.meta?.voice_alignment?.[key];
  const entry = saved && saved.bpm === arr.bpm && saved.bars === arr.bars && Array.isArray(saved.original) && saved.original.length &&
    equal(saved.applied, track.parts) && Number.isInteger(saved.ms) ? saved : null;
  return { track, key, ms: entry?.ms ?? 0, original: entry?.original ?? track.parts };
}

// Reuse the scheduler's placement rules, including the implicit period of
// an imported loop. A negative start trims only that particular occurrence.
export function planTakeAlignment(arr, id, milliseconds, duration, planner) {
  if (!Number.isInteger(milliseconds) || Math.abs(milliseconds) > 250)
    throw Error('Scegli un valore intero fra −250 e +250 ms.');
  const { track, key, original } = alignmentState(arr, id);
  const barS = barSeconds(arr.bpm);
  if (!(duration > 0 && Number.isFinite(duration) && barS > 0)) throw Error('Durata della take non disponibile.');
  const shift = milliseconds / 1000;
  const hits = p => planner.planStem(planner.stemPlacements([p], barS, duration), duration);
  let head = 0, tail = 0;
  const parts = !shift ? clone(original) : original.flatMap(p => {
    const source = hits(p);
    if (!source.length) throw Error('La take contiene una parte senza audio. Controlla i tagli in Tela.');
    const moved = { ...p, from: p.from + shift / barS, to: Math.min(arr.bars, p.to + shift / barS) };
    if (moved.from >= 0 && moved.from < moved.to) {
      // Preserve repeated parts and any ringing tail. Floating-point addition
      // at a loop edge must not accidentally turn a full repeat into a cut.
      const check = hits(moved);
      if (check.length === source.length && check.every((h,i) => Math.abs(h.dur - source[i].dur) < 1e-8))
        return [moved];
    }
    return source.map(h => {
      const start = h.start + shift, end = start + h.dur;
      const from = Math.max(0, start / barS);
      const to = Math.min(arr.bars, end / barS);
      if (to - from < 1e-6) throw Error('Una parte uscirebbe dal brano. Riduci lo spostamento.');
      head = Math.max(head, -start);
      tail = Math.max(tail, end - arr.bars * barS);
      return { ...p, from, to, length_bars: to - from, offset_s: (p.offset_s || 0) + Math.max(0, -start) };
    });
  });
  const shifted = { ...track, parts };
  const tracks = arr.tracks.map(t => t === track ? shifted : t);
  const meta = { ...arr.meta };
  const saved = { ...meta.voice_alignment };
  if (shift) saved[key] = { bpm:arr.bpm, bars:arr.bars, original:clone(original), applied:clone(parts), ms:milliseconds };
  else delete saved[key];
  if (Object.keys(saved).length) meta.voice_alignment = saved;
  else delete meta.voice_alignment;
  // Keep the stored alternatives and the active row consistent before a switch.
  if (meta.voice_takes?.[id]) meta.voice_takes = { ...meta.voice_takes,
    [id]:voiceTakes({ ...arr, tracks }, id) };
  const next = { ...arr, tracks, meta };
  assertLocks(arr, next);
  return { arr:next, head:Math.round(head*1000), tail:Math.round(tail*1000) };
}

export async function openTakeAlignment(store, id) {
  const { model, version, selection } = store.state;
  const { audio, actions, midi, ascolta } = store.services;
  const project = store.state.project?.p;
  const warn = testo => store.emit('toast', { testo, tipo:'info' });
  if (!model || version === 'live' || store.state.voiceRec || midi?.armed || midi?.pending?.length)
    return warn('Prima termina la registrazione e apri una versione modificabile.');
  if (actions?.placingSound?.() || ascolta?.active) return warn('Concludi la prova o l’ascolto isolato prima di allineare la voce.');
  if (!audio?.sample || !audio?.update || audio.stub) return warn('Audio non disponibile per il confronto.');
  if (document.querySelector('dialog[open]')) return;
  let timing;
  try { timing = alignmentState(model.arr,id); }
  catch (e) { return warn(e.message); }
  const { track, original, ms:initial } = timing;
  const dlg = document.createElement('dialog');
  dlg.className = 'sc-report take-alignment';
  dlg.setAttribute('aria-labelledby','take-align-title');
  dlg.innerHTML = `
    <header><strong id="take-align-title">Allinea voce</strong><button aria-label="Chiudi allineamento" data-close></button></header>
    <p data-row></p>
    <p>Se la voce è in ritardo, anticipala. Se parte prima della base, ritardala. Sposti tutta la take.</p>
    <fieldset disabled>
      <legend>Spostamento</legend>
      <div class="ta-scale"><span>Anticipa</span><output data-ms></output><span>Ritarda</span></div>
      <input type="range" min="-250" max="250" step="1" aria-label="Spostamento in millisecondi" data-slider>
      <div class="ta-nudges">
        <button data-left10>−10 ms</button><button data-left>−1 ms</button>
        <button data-right>+1 ms</button><button data-right10>+10 ms</button>
      </div>
      <button data-zero>Ripristina origine</button>
    </fieldset>
    <p data-boundary></p>
    <label class="ta-from">Ascolta con la base<select data-loop></select></label>
    <div class="ta-listen">
      <button data-before>A · Attuale</button><button data-after>B · Prova</button><button data-stop>Ferma</button>
    </div>
    <p role="status">Carico la take…</p>
    <details><summary>Ritardo del microfono</summary><p data-latency></p></details>
    <footer><button data-cancel>Annulla</button><button class="pieno" data-save>Applica B</button></footer>`;
  const get = name => dlg.querySelector('[data-' + name + ']');
  const status = dlg.querySelector('[role=status]');
  const slider = get('slider');
  const fieldset = dlg.querySelector('fieldset');
  const label = n => (n > 0 ? '+' : '') + n + ' ms';
  const take = voiceTakes(model.arr,id).findIndex(t => t.stem === track.stem) + 1;
  get('row').textContent = id + ' · Take ' + take + ' · A ' + label(initial);
  const rec = model.arr.meta?.capture_latency?.[track.stem];
  const latency = ms => Number.isFinite(ms) ? ms + ' ms' : 'non disponibile';
  get('latency').textContent = (rec ? 'Stime già usate in registrazione · ingresso ' + latency(rec.input_ms) +
    ' · uscita ' + latency(rec.output_ms) + '. ' : 'Stime di registrazione assenti per questa take. ') +
    'Verifica a orecchio con A e B. Il file originale resta intatto.';
  const starts = new Map();
  function choice(name, pos) {
    if (!Number.isFinite(pos)) return;
    const start = Math.max(0, Math.min(model.bars - 1, Math.floor(pos)));
    if (starts.has(start)) return;
    starts.set(start, name);
    const option = document.createElement('option');
    option.value = String(start);
    option.textContent = name + ' · battute ' + start + '–' + Math.min(model.bars, start+2);
    get('loop').appendChild(option);
  }
  const first = Math.min(...original.map(p => p.from));
  const selected = selection?.bars;
  if (selected && selection.scope !== 'riga' && original.some(p => p.to > selected[0] && p.from < selected[1]))
    choice('Selezione', selected[0]);
  choice('Ingresso voce', first - .25);
  choice('Cursore', audio.position?.() / model.barS);
  get('loop').value = String(starts.keys().next().value);

  let planner, duration, draft, source = '', transport, closed = false, token = 0;
  const same = () => store.state.model === model && store.state.version === version && store.state.project?.p === project;
  const ready = () => !closed && same() && !store.state.voiceRec && !midi?.armed && !midi?.pending?.length;
  const busy = () => store.state.mute?.includes(id) || track.mute ||
    (store.state.solo?.length && !store.state.solo.includes(id));
  function sync() {
    get('before').disabled = !planner || !duration;
    get('after').disabled = !draft;
    get('stop').disabled = !source;
    get('save').disabled = !draft || initial === Number(slider.value);
    get('zero').disabled = Number(slider.value) === 0;
    get('before').setAttribute('aria-pressed',String(source === 'a'));
    get('after').setAttribute('aria-pressed',String(source === 'b'));
  }
  function auditionModel(arr) {
    // Both sides use the same sampler and routing, never a pre-rendered vocal bus.
    const preview = buildModel(arr, model);
    preview.timingTrial = id;
    audio.update(preview, null, true);
  }
  function restore() {
    token++;
    source = '';
    if (!transport) return;
    const saved = transport;
    transport = null;
    if (store.state.project?.p !== project || store.state.version !== version || store.state.voiceRec) return;
    audio.stop();
    audio.update(store.state.model);
    audio.setLoop(saved.loop);
    audio.seek(saved.position);
    if (saved.playing && same() && !midi?.armed) audio.play(saved.position)?.catch?.(e => warn(e.message));
  }
  function change(ms) {
    slider.value = Math.max(-250, Math.min(250, ms));
    ms = Number(slider.value);
    get('ms').textContent = label(ms);
    slider.setAttribute('aria-valuetext', label(ms));
    try {
      draft = planTakeAlignment(model.arr,id,ms,duration,planner);
      const hidden = [draft.head && draft.head + ' ms all’inizio',draft.tail && draft.tail + ' ms alla fine'].filter(Boolean);
      get('boundary').textContent = hidden.length ? 'Fuori dal brano · ' + hidden.join(' e ') + '. Il WAV resta intero.' : '';
      if (source === 'b') auditionModel(draft.arr);
      status.textContent = ms === initial ? 'A e B coincidono. Sposta B per confrontare.' :
        source === 'b' ? 'Ascolto B · ' + label(ms) : 'Confronta A e B sullo stesso passaggio.';
    } catch (e) {
      draft = null;
      get('boundary').textContent = '';
      if (source === 'b') restore();
      status.textContent = e.message;
    }
    sync();
  }
  async function listen(side) {
    if (!ready() || !duration || (side === 'b' && !draft)) return;
    if (busy()) {
      status.textContent = 'La voce è in muto o esclusa dal Solo. Riattivala in Tela per ascoltarla.';
      return;
    }
    const request = ++token;
    const from = Number(get('loop').value);
    const start = from * model.barS;
    if (!transport) transport = { position:audio.position(), loop:store.state.loop, playing:store.state.playing };
    try {
      audio.stop();
      source = side;
      auditionModel(side === 'b' ? draft.arr : model.arr);
      audio.setLoop([from, Math.min(model.bars,from+2)]);
      sync();
      status.textContent = 'Avvio il confronto…';
      await audio.play(start);
      if (request !== token || !ready()) return;
      status.textContent = side === 'b' ? 'Ascolto B · ' + label(Number(slider.value)) : 'Ascolto A · ' + label(initial);
    } catch (e) {
      if (request !== token) return;
      restore();
      sync();
      status.textContent = e.message;
    }
  }
  const off = [];
  function close() {
    if (closed) return;
    closed = true;
    for (const unsubscribe of off) unsubscribe();
    restore();
    if (dlg.open) dlg.close();
    dlg.remove();
  }
  function stop() {
    token++;
    source = '';
    audio.stop();
    sync();
    status.textContent = 'Ascolto fermo. Puoi cambiare lo spostamento o applicare B.';
  }
  get('before').onclick = () => listen('a');
  get('after').onclick = () => listen('b');
  get('stop').onclick = stop;
  get('loop').onchange = () => { if (source) listen(source); };
  slider.oninput = () => change(Number(slider.value));
  for (const [name,n] of [['left10',-10],['left',-1],['right',1],['right10',10]])
    get(name).onclick = () => change(Number(slider.value)+n);
  get('zero').onclick = () => change(0);
  get('close').onclick = get('cancel').onclick = close;
  get('save').onclick = () => {
    if (!ready() || !draft || Number(slider.value) === initial) return;
    const ms = Number(slider.value);
    restore();
    if (!ready()) return;
    const done = actions.apply('Allinea ' + id + ' · ' + label(ms),
      arr => planTakeAlignment(arr, id, ms, duration, planner).arr);
    if (done !== null) close();
    else { status.textContent = 'Modifica non applicata. Controlla i blocchi della traccia.'; sync(); }
  };
  dlg.onclose = close;
  dlg.onkeydown = e => e.stopPropagation();
  for (const key of ['project','version','model','voiceRec','midiChange','view'])
    off.push(store.on(key, () => { if (!ready() || store.state.view !== 'tela') close(); }));
  document.body.appendChild(dlg);
  dlg.showModal();
  sync();
  try {
    const [engine, sample] = await Promise.all([import('./audio.js'), audio.sample(track.stem,project)]);
    if (!ready()) return;
    if (!(sample?.duration > 0)) throw Error('Take non disponibile.');
    planner = engine;
    duration = sample.duration;
    fieldset.disabled = false;
    change(initial);
  } catch (e) {
    if (!closed) status.textContent = 'Impossibile caricare la take. ' + e.message;
  }
}
