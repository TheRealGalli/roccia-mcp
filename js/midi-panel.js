import { onProjectChange } from './store.js';

export function installMidiPanel(store, midi) {
  let dialog, badge;

  function showArm() {
    if (!midi.armed && !midi.problem) {
      badge?.remove();
      badge = null;
      return;
    }
    const bar = globalThis.document?.querySelector?.('#alto .hud-versione');
    if (!bar) return;
    if (!badge) {
      badge = document.createElement('button');
      badge.type = 'button';
      badge.className = 'hud-numero';
      badge.onclick = () => midi.openPanel();
      bar.appendChild(badge);
    }
    badge.textContent = midi.problem ? '! MIDI' : store.state.playing ? '● MIDI' : '○ MIDI';
    badge.title = (midi.problem || (store.state.playing ? 'Registrazione MIDI' : 'MIDI armato')) + ' · ⇧M per le impostazioni';
    badge.setAttribute('aria-label', badge.title);
  }

  midi.openPanel = () => {
    if (!globalThis.document || !store.state.model || store.state.voiceRec || dialog?.open) return;
    dialog = openMidi(store, midi);
  };
  store.on('midiChange', showArm);
  store.on('playing', showArm);
  const close = () => { if (dialog?.open) dialog.close(); };
  onProjectChange(store, close);
  for (const event of ['version', 'voiceRec', 'view']) store.on(event, close);

  globalThis.window?.addEventListener?.('keydown', e => {
    if (e.key?.toLowerCase() !== 'm' || !e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.repeat ||
        e.defaultPrevented || e.target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName) ||
        store.state.view !== 'tela' || !store.state.model || store.state.voiceRec || store.services.actions?.placingSound?.() ||
        document.querySelector?.('dialog[open], #palette:not([hidden]), #tasti:not([hidden]), #avvio:not([hidden]), body.showcase')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    midi.openPanel();
  }, true);
}

function openMidi(store, midi) {
  const panel = document.createElement('dialog');
  panel.className = 'sc-report forma-editor midi-panel';
  panel.setAttribute('aria-labelledby', 'midi-title');
  panel.innerHTML = `
    <header>
      <strong id="midi-title">MIDI</strong><span data-sound></span>
      <button data-close aria-label="Chiudi MIDI"></button>
    </header>
    <fieldset class="forma-field">
      <legend>1 · Collega la tastiera</legend>
      <button data-connect>Attiva MIDI</button>
      <small data-inputs></small>
    </fieldset>
    <fieldset class="forma-field">
      <legend>2 · Scegli lo strumento</legend>
      <label>Traccia<select data-track></select></label>
      <small data-signal hidden><meter data-meter min="0" max="127" value="0"></meter>
        <span data-note></span></small>
    </fieldset>
    <div class="midi-action">
      <p role="status"></p>
      <p data-count></p>
      <footer>
        <button data-play></button><button data-arm></button>
        <button class="pieno" data-record>● Registra MIDI</button>
        <button data-discard hidden>Scarta presa</button><button data-retry class="pieno" hidden>Riprova</button>
      </footer>
    </div>
    <details>
      <summary>Tempo e dinamica</summary>
      <fieldset class="forma-field">
      <legend>Regola l’esecuzione</legend>
      <label>Quantizza a 1/16 <output data-q></output><input data-quantize type="range" min="0" max="100"></label>
      <label>Dinamica <output data-v></output><input data-velocity type="range" min="50" max="150"></label>
      <small>A zero mantieni il tuo tempo. Al 100% ogni attacco cade sulla griglia.</small>
      </fieldset>
    </details>
    <details>
      <summary>Pedale, pitch bend e MIDI Learn</summary>
      <fieldset class="forma-field">
        <legend>Strumenti melodici</legend>
        <label>Pitch bend all’attacco · semitoni
          <select data-bend></select>
        </label>
        <small>Accordi e durate seguono tasti e pedale sustain. La durata del campione limita l’ascolto. La batteria mantiene un colpo per cella.</small>
      </fieldset>
      <fieldset class="forma-field">
        <legend>MIDI Learn</legend>
        <small>Premi Impara e muovi una manopola. I collegamenti restano in questo browser.</small>
        <article><strong>Quantizza</strong><span data-cc-quantize></span>
          <button data-learn-quantize>Impara</button><button data-forget-quantize>Rimuovi</button></article>
        <article><strong>Dinamica</strong><span data-cc-velocity></span>
          <button data-learn-velocity>Impara</button><button data-forget-velocity>Rimuovi</button></article>
      </fieldset>
    </details>`;
  const get = name => panel.querySelector('[data-' + name + ']');
  const status = panel.querySelector('[role=status]');
  const choices = get('track');
  function option(select, value, text) {
    const opt = document.createElement('option');
    opt.value = value;
    opt.textContent = text;
    select.appendChild(opt);
  }
  for (let i = 0; i <= 12; i++) option(get('bend'), i, i ? '±' + i : 'Disattivato');

  function tracks() {
    const rows = store.state.model?.tracks.filter(t => t.kind === 'sound') || [];
    const selected = store.state.selection?.tracks?.[0];
    choices.replaceChildren();
    option(choices, '', rows.length ? 'Scegli una traccia' : 'Nessuno strumento');
    for (const t of rows) option(choices, t.id, t.id);
    choices.value = rows.some(t => t.id === selected) ? selected : '';
    choices.disabled = !rows.length;
    refresh();
  }

  function signal() {
    const last = midi.last;
    const show = last && choices.value === last.track && midi.inputs.some(i => i.attivo);
    get('signal').hidden = !show;
    if (show) {
      get('meter').value = Math.round(last.vel * 127);
      get('note').textContent = 'Nota ' + last.note + ' · canale ' + last.channel + ' · intensità ' + get('meter').value;
    }
    const n = midi.pending.length;
    get('count').hidden = !n && !midi.added;
    get('count').textContent = n ? n + (n === 1 ? ' attacco ricevuto' : ' attacchi ricevuti') :
      midi.added ? midi.added + (midi.added === 1 ? ' nota aggiunta' : ' note aggiunte') +
      ' · Salva una versione per conservarle.' : '';
  }

  let previous;
  function refresh() {
    const connected = midi.inputs.some(i => i.attivo);
    get('connect').hidden = !!midi.access;
    get('connect').textContent = midi.nota ? 'Riprova' : 'Attiva MIDI';
    if (midi.inputs !== previous) {
      const area = get('inputs');
      area.replaceChildren();
      for (const i of midi.inputs) {
        const button = document.createElement('button');
        button.textContent = (i.attivo ? '✓ ' : '○ ') + i.nome;
        button.setAttribute('aria-pressed', String(i.attivo));
        button.onclick = () => midi.toggleInput(i.id);
        area.appendChild(button);
      }
      area.hidden = !midi.inputs.length;
      previous = midi.inputs;
    }

    const q = Math.round(midi.quantize * 100), v = Math.round(midi.velocity * 100);
    get('quantize').value = q;
    get('q').textContent = q + '%';
    get('velocity').value = v;
    get('v').textContent = v + '%';
    get('bend').value = midi.bendRange;
    for (const target of ['quantize', 'velocity']) {
      const cc = midi.mappings[target];
      get('learn-' + target).textContent = midi.learning === target ? 'Annulla' : 'Impara';
      get('learn-' + target).disabled = !connected && midi.learning !== target;
      get('forget-' + target).hidden = !cc;
      get('cc-' + target).textContent = cc ? 'CC ' + cc.controller + ' · canale ' + cc.channel : '';
    }

    const live = store.state.version === 'live';
    const playing = store.state.playing;
    const ready = connected && !!choices.value && !live && !midi.problem;
    const recording = midi.armed && playing;
    panel.dataset.recording = String(recording);
    get('sound').textContent = midi.problem ? 'Presa in memoria' : recording ? '● In registrazione' :
      midi.armed ? '○ Armato' : connected ? 'Solo ascolto' : 'Da collegare';
    get('arm').disabled = !midi.armed && !ready;
    get('arm').setAttribute('aria-pressed', String(midi.armed));
    get('arm').hidden = !!midi.problem || (!midi.armed && playing);
    get('arm').textContent = midi.armed ? 'Disarma' : 'Arma per dopo';
    get('arm').title = midi.armed ? 'Tieni le note senza fermare la base' : 'Registra solo quando parte la base';
    get('record').disabled = !ready;
    get('record').hidden = midi.armed || !!midi.problem;
    get('play').hidden = !!midi.problem && !playing;
    get('play').textContent = recording ? '■ Ferma e tieni' : playing ? 'Ferma base' :
      midi.armed ? '● Avvia registrazione' : 'Ascolta base';
    get('play').classList.toggle('pieno', midi.armed);
    get('discard').hidden = get('retry').hidden = !midi.problem;
    status.textContent = midi.problem || midi.nota || (midi.learning ? 'Muovi una manopola sul controller.' :
      !midi.access ? 'Premi Attiva MIDI e consenti l’accesso alla tastiera nel browser.' :
      !midi.inputs.length ? 'Collega una tastiera MIDI. Apparirà qui appena viene rilevata.' :
      !connected ? 'Scegli un ingresso MIDI qui sopra per attivarlo.' :
      live ? 'Puoi suonare in ascolto. Per registrare apri una versione salvata.' :
      choices.disabled ? 'Aggiungi uno strumento dalla Libreria e torna qui.' :
      !choices.value ? 'Scegli una traccia, poi suona un tasto per provarla.' :
      recording ? 'Suona ora. Ferma e tieni aggiunge la presa in una nuova parte.' :
      midi.armed ? 'Premi Avvia registrazione o torna in Tela e premi Spazio.' :
      'Prova i tasti liberamente. Registra MIDI scrive le note mentre suona la base.');
    signal();
  }

  get('connect').onclick = async () => {
    get('connect').disabled = true;
    status.textContent = 'Attendo il permesso MIDI del browser…';
    await midi.init();
    get('connect').disabled = false;
    refresh();
  };
  choices.onchange = () => {
    store.services.actions.select(choices.value ? { tracks: [choices.value], scope: 'riga' } : null);
    refresh();
  };
  get('quantize').oninput = e => midi.setQuantize(e.target.value / 100);
  get('velocity').oninput = e => midi.setVelocity(e.target.value / 100);
  get('bend').onchange = e => midi.setBendRange(e.target.value);
  get('arm').onclick = () => midi.arm(!midi.armed);
  get('play').onclick = () => store.services.actions.togglePlay();
  get('record').onclick = () => {
    if (midi.arm(true) && !store.state.playing) store.services.actions.togglePlay();
    get('play').focus?.();
  };
  get('retry').onclick = () => midi.commit();
  get('discard').onclick = () => {
    if (window.confirm('Scartare questa presa MIDI? Le note in memoria andranno perse.')) midi.discard();
  };
  for (const target of ['quantize', 'velocity']) {
    get('learn-' + target).onclick = () => midi.learn(midi.learning === target ? null : target);
    get('forget-' + target).onclick = () => midi.forget(target);
  }

  const unsub = [store.on('midiNote', signal), store.on('midiChange', refresh), store.on('playing', refresh),
    store.on('model', tracks), store.on('selection', tracks)];
  panel.onkeydown = e => e.stopPropagation();
  get('close').onclick = () => panel.close();
  panel.onclose = () => {
    for (const off of unsub) off();
    if (midi.learning) midi.learn(null);
    panel.remove();
  };
  tracks();
  document.body.appendChild(panel);
  panel.showModal();
  return panel;
}
