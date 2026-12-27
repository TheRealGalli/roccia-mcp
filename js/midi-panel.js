import { onProjectChange } from './store.js';

export function installMidiPanel(store, midi) {
  let dialog, badge;

  function showArm() {
    if (!midi.armed) {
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
    badge.textContent = store.state.playing ? '● MIDI' : '○ MIDI';
    badge.title = (store.state.playing ? 'Registrazione MIDI' : 'MIDI armato') + ' · ⇧M per le impostazioni';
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
      <legend>Suona</legend>
      <label>Traccia<select data-track></select></label>
      <button data-connect>Attiva MIDI</button>
      <small data-inputs></small>
    </fieldset>
    <fieldset class="forma-field">
      <legend>Registra</legend>
      <label>Quantizza a 1/16 <output data-q></output><input data-quantize type="range" min="0" max="100"></label>
      <label>Dinamica <output data-v></output><input data-velocity type="range" min="50" max="150"></label>
      <small>A zero mantieni il tuo tempo. Al 100% ogni attacco cade sulla griglia.</small>
    </fieldset>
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
    </details>
    <p role="status"></p>
    <footer><button data-play></button><button class="pieno" data-arm></button></footer>`;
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

  let previous;
  function refresh() {
    const connected = midi.inputs.some(i => i.attivo);
    get('connect').hidden = !!midi.access;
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
    get('sound').textContent = midi.armed ? (playing ? '● In registrazione' : '○ Armato') : 'Solo ascolto';
    get('arm').disabled = !midi.armed && (live || !connected || !choices.value);
    get('arm').textContent = midi.armed ? 'Disarma' : 'Arma MIDI';
    get('play').textContent = playing ? 'Ferma' : 'Riproduci';
    status.textContent = midi.nota || (midi.learning ? 'Muovi una manopola sul controller.' :
      !midi.access ? 'Attiva MIDI per collegare la tastiera.' :
      !midi.inputs.length ? 'Collega un controller MIDI.' : !connected ? 'Attiva un ingresso MIDI.' :
      live ? 'Puoi registrare nella versione salvata.' :
      choices.disabled ? 'Aggiungi uno strumento in Tela per suonare.' :
      !choices.value ? 'Scegli una traccia strumento.' :
      !midi.armed ? 'Puoi già suonare. Arma MIDI per scrivere le note.' :
      playing ? 'Ferma per aggiungere le note in una nuova parte.' :
      'Avvia la riproduzione e suona. Allo stop verrà aggiunta una nuova parte.');
  }

  get('connect').onclick = async () => {
    get('connect').disabled = true;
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
  for (const target of ['quantize', 'velocity']) {
    get('learn-' + target).onclick = () => midi.learn(midi.learning === target ? null : target);
    get('forget-' + target).onclick = () => midi.forget(target);
  }

  const unsub = [store.on('midiChange', refresh), store.on('playing', refresh),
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
