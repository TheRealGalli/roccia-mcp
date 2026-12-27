// "Idea a voce": record how the beat should be, read back what was understood, correct it, build the base.
//
// openIdea(store)                      a new project, created only when the first recording is kept
// openIdea(store, { p, title })        a new idea in that project
// openIdea(store, { p, title, n })     the idea already recorded under that number
//
// With the local server the whole way happens here. In folder mode the browser records and the AI in chat listens:
// what it understood comes back through references/idea-N.json.
import { chooseInput, describeInput } from './ingressi.js';
import { createIdeaRecorder, encodeIdea, HOP } from './idea-rec.js';
import { drawLevel, drawVoice } from './idea-disegno.js';
import * as T from './idea-testo.js';

let page = null;

function node(tag, parent, text, css) {
  const el = document.createElement(tag);
  if (css) el.className = css;
  if (text) el.textContent = text;
  parent?.append(el);
  return el;
}

const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const tempo = (value) => Number(value) > 0
  ? Math.max(T.TEMPO[0], Math.min(T.TEMPO[1], Math.round(Number(value) * 10) / 10)) : null;

export function openIdea(store, { p = null, title = '', n = null } = {}) {
  if (page?.dialog.open) return page.dialog;
  const { api, audio, actions } = store.services;
  if (api?.demo) { actions.toast('Nella demo il microfono resta spento.'); return null; }
  if (!api?.saveIdea) { actions.toast('Apri prima la cartella Roccia MCP.'); return null; }
  if (store.state.voiceRec) { actions.toast('Ferma la registrazione prima di cominciare un’idea.'); return null; }
  const server = api.mode !== 'cartella';
  const known = store.state.project?.p === p && p ? store.state.model?.bpm || store.state.project?.progetto?.bpm : null;
  const inputs = store.services.voiceInputs ||= new Map();
  const recorder = createIdeaRecorder(audio);
  const s = {
    p, n, title: title || T.ideaTitle(), phase: 'pronto', ideas: [], take: null, previous: null, click: false,
    bpm: tempo(known) || 90, report: null, style: null, want: {}, roles: {}, genre: null, playing: null, from: 0, level: 0,
    closed: false, leaving: false, abort: new AbortController(), pass: 0,
  };
  audio?.stop?.();

  const dialog = node('dialog', document.body, null, 'idea-voce');
  dialog.setAttribute('aria-labelledby', 'iv-titolo');
  dialog.innerHTML = `
    <header><div><small>Idea a voce</small><h2 id="iv-titolo"></h2></div>
      <button type="button" class="iv-chiudi" aria-label="Chiudi">×</button></header>
    <main>
      <div class="iv-invito"><strong>Come la vuoi?</strong><p></p></div>
      <canvas class="iv-onda" role="img"></canvas>
      <div class="iv-registra">
        <span class="iv-tasto"><canvas aria-hidden="true"></canvas><button type="button" class="iv-rec"><i></i></button></span>
        <time role="timer" aria-live="off">0:00</time>
      </div>
      <div class="iv-capito" hidden></div>
    </main>
    <p class="iv-dice" role="status"></p>
    <footer></footer>`;
  const find = (q) => dialog.querySelector(q);
  const ui = {
    title: find('h2'), hint: find('.iv-invito p'), wave: find('.iv-onda'), ring: find('.iv-tasto canvas'), rec: find('.iv-rec'),
    time: find('time'), read: find('.iv-capito'), says: find('.iv-dice'), foot: find('footer'), close: find('.iv-chiudi'),
  };
  ui.title.textContent = ui.title.title = s.title;
  ui.hint.textContent = T.PROMPT;

  const say = (text = '', wrong = false) => {
    if (ui.says.textContent !== text) ui.says.textContent = text;
    ui.says.classList.toggle('errore', wrong);
  };

  function buttons(rows, focus = 0) {
    ui.foot.innerHTML = '';
    const made = rows.filter(Boolean).map(([label, run, css]) => {
      const b = node('button', ui.foot, label, css);
      b.type = 'button';
      b.onclick = run;
      return b;
    });
    if (focus != null) made[focus]?.focus({ preventScroll: true });
    return made;
  }

  // Once a write has started, Esc, the X and a second activation must not start another version.
  function writing(on) {
    s.writing = on;
    ui.close.disabled = on;
    ui.read.inert = ui.foot.inert = on;
  }

  function go(phase) {
    s.phase = dialog.dataset.fase = phase;
    find('textarea')?.remove();
    invalidate();
    const recording = phase === 'registro' || phase === 'conto';
    ui.rec.setAttribute('aria-label', recording ? 'Ferma la registrazione' : 'Registra l’idea');
    ui.rec.setAttribute('aria-disabled', String(phase === 'attesa'));
    ui.close.hidden = recording || phase === 'attesa';
    ui.read.hidden = !['partitura', 'costruisco'].includes(phase);
    ui.time.textContent = s.take && !recording && phase !== 'pronto' ? T.clock(s.take.seconds) : '0:00';
    describe();
  }

  function describe() {
    const parts = (s.report?.segments || []).map((x) => `${T.clock(x.start_s)} ${T.KINDS[x.kind]?.label || ''}`);
    ui.wave.setAttribute('aria-label', parts.length ? `La tua idea: ${parts.join(', ')}` : 'Il disegno della tua voce');
  }

  // ---------------------------------------------------------------- ready

  function ready() {
    ++turn;
    reading = null;
    delete dialog.dataset.leggo;
    s.from = 0;
    s.report = s.style = s.genre = null;
    s.want = {};
    s.roles = {};
    s.n = null;
    go('pronto');
    say();
    options();
    ui.rec.focus({ preventScroll: true });
  }

  function options() {
    if (s.phase !== 'pronto') return;
    ui.foot.innerHTML = '';
    const metronome = node('span', ui.foot, null, 'iv-opzione');
    const toggle = node('button', metronome, s.click ? 'Clic acceso' : 'Clic spento');
    toggle.type = 'button';
    toggle.setAttribute('aria-pressed', String(s.click));
    toggle.title = 'Senti il tempo nelle cuffie mentre registri';
    toggle.onclick = () => { s.click = !s.click; options(); ui.foot.querySelector('button').focus(); };
    if (s.click) {
      const label = node('label', metronome, null, 'iv-bpm-clic');
      const field = node('input', label);
      Object.assign(field, { type: 'number', min: T.TEMPO[0], max: T.TEMPO[1], step: 1, value: s.bpm });
      field.setAttribute('aria-label', 'BPM del clic');
      field.onchange = () => { s.bpm = tempo(field.value) || 90; field.value = s.bpm; };
      node('span', label, 'BPM');
      say('Usa le cuffie: il clic non deve finire nella registrazione.');
    } else say();
    const mic = node('span', ui.foot, null, 'iv-opzione');
    const chosen = inputs.get(1);
    node('span', mic, chosen?.name && chosen.id ? chosen.name : 'Microfono del sistema', 'iv-mic');
    const pick = node('button', mic, '↓');
    pick.type = 'button';
    describeInput(pick, 1, chosen);
    pick.onclick = () => {
      chooseInput(pick, 1, inputs, store.services, record);
      const panel = document.querySelector('.voice-input-pop');
      panel?.addEventListener('close', () => { if (!s.closed) options(); });
    };
    if (s.previous) node('button', ui.foot, `Torna alla registrazione · ${T.clock(s.previous.seconds)}`).onclick = () => {
      s.take = s.previous;
      s.previous = null;
      taken();
    };
    else for (const idea of s.ideas.slice(-3)) {
      node('button', ui.foot, `Idea ${idea.n} · ${T.clock(idea.durata_s)}`).onclick = () => load(idea);
    }
  }

  // ---------------------------------------------------------------- recording

  async function record() {
    if (s.closed || recorder.active || s.phase !== 'pronto') return;
    stopListening();
    const click = s.click ? s.bpm : null;
    go('attesa');
    ui.foot.innerHTML = '';
    say();
    const asking = setTimeout(() => { if (s.phase === 'attesa') say('Consenti il microfono nel browser per cominciare.'); }, 500);
    try {
      const started = await recorder.start({
        input: inputs.get(1), bpm: click,
        onPhase: (phase, beat) => {
          clearTimeout(asking);
          go(phase);
          if (phase === 'conto') ui.time.textContent = String(beat);
          else { say('Premi ancora per fermare.'); s.heard = 0; }
        },
        onEnd: ({ error, unplugged, full }) => {
          if (error) { back(); say(error.message, true); }
          else finish(unplugged ? 'Microfono scollegato. Ho tenuto quello che avevi già registrato.' :
            full ? 'Cinque minuti, il massimo per un’idea.' : '');
        },
      });
      if (!started && !s.closed && s.phase === 'attesa') back();
    } catch (error) {
      if (s.closed) return;
      back();
      say(error.message, true);
    } finally { clearTimeout(asking); }
  }

  /** Back to the red dot without losing the take that was already there. */
  function back() {
    go('pronto');
    options();
    ui.rec.focus({ preventScroll: true });
  }

  async function finish(message = '') {
    const early = !recorder.recording;
    const take = await recorder.stop();
    if (s.closed || recorder.active) return;
    if (!take) {
      back();
      if (!early) say('Troppo breve. Registra almeno un secondo.', true);
      else if (message) say(message, true);
      return;
    }
    s.take = take;
    s.previous = null;
    taken(message || (take.max < .004 ? 'Non ho sentito niente. Controlla il microfono e registra di nuovo.' :
      take.max < .03 ? 'Il volume è molto basso. Riascoltala prima di tenerla.' :
      take.clipped ? 'Il volume era troppo alto in alcuni punti. Riascoltala prima di tenerla.' :
      take.gaps ? 'Possibile interruzione del microfono. Riascoltala prima di tenerla.' : ''));
  }

  function taken(message = '') {
    go('presa');
    say(message);
    buttons([['Tieni', keep, 'pieno'], ['Riascolta', listen, 'iv-play'], ['Rifai', again]], 1);
  }

  function again() {
    stopListening();
    if (s.take && !s.take.saved) s.previous = s.take;
    s.take = null;
    ready();
  }

  // ---------------------------------------------------------------- keeping

  async function keep() {
    const take = s.take;
    if (!take || s.phase !== 'presa' || s.writing) return;
    writing(true);
    stopListening();
    go('salvo');
    ui.foot.innerHTML = '';
    say('Salvo la registrazione…');
    try {
      take.wav ||= await encodeIdea(take.samples, take.rate);
      if (!s.p) {
        const project = await api.newProject({ nome: s.title, inizio: 'claude' });
        s.p = project.p;
        s.title = project.progetto?.title || s.title;
        ui.title.textContent = ui.title.title = s.title;
      }
      const saved = await api.saveIdea(s.p, take.wav, take.click);
      take.saved = true;
      take.wav = null;
      s.n = saved.n;
      s.ideas = [...s.ideas, saved];
    } catch (error) {
      writing(false);
      if (s.closed) return;
      go('presa');
      say(`Non riesco a salvare: ${error.message}. La registrazione è ancora qui.`, true);
      buttons([['Riprova', keep, 'pieno'], ['Riascolta', listen, 'iv-play'], take.wav && ['Scarica il file', download]]);
      return;
    }
    if (s.closed) return;
    // Behind this page the new project takes its place, so closing at any point lands on it.
    try {
      if (store.state.project?.p !== s.p) await actions.openProject(s.p);
      else store.emit('ideas', s.p);
    } catch (error) {
      actions.toast(`Registrazione salva. ${error.message}`, 'errore');
    } finally { writing(false); }
    if (!s.closed) understand();
  }

  function download() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([s.take.wav], { type: 'audio/wav' }));
    a.download = `${s.title}.wav`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ---------------------------------------------------------------- understanding

  async function understand() {
    const pass = ++s.pass;
    s.report = s.style = null;
    go('ascolto');
    if (!server) return handover();
    say('Ascolto la tua idea: parole, ritmo e note.');
    buttons([['Riascolta', listen, 'iv-play']], null);
    const since = performance.now();
    // One job at a time on this computer: a render already running goes first.
    const onState = (state) => {
      if (s.closed || pass !== s.pass || s.phase !== 'ascolto') return;
      const passed = performance.now() - since;
      if (state === 'in coda' && passed > 2000) say('C’è un altro lavoro in corso. Appena finisce ascolto la tua idea.');
      else if (state === 'in corso') say(passed > 9000 ? 'Ancora qualche secondo: sto scrivendo le parole.' : 'Ascolto la tua idea: parole, ritmo e note.');
    };
    try {
      const heard = await api.listenIdea(s.p, s.n, { signal: s.abort.signal, onState });
      if (s.closed || pass !== s.pass || !heard) return;
      show(heard);
    } catch (error) {
      if (s.closed || pass !== s.pass) return;
      go('ascolto');
      dialog.dataset.fermo = '1';
      console.warn('[idea]', error);
      say('Non sono riuscito ad ascoltarla. La registrazione è salva: riprova, o falla ascoltare alla tua AI.', true);
      buttons([['Riprova', () => { delete dialog.dataset.fermo; understand(); }, 'pieno'], ['Continua in chat', toChat], ['Riascolta', listen, 'iv-play']]);
    }
  }

  function show({ analisi, stile }) {
    s.report = analisi;
    s.style = stile;
    s.genre ??= T.styleChoices(stile).first[0]?.[0] || null;
    go('partitura');
    score();
    say(T.doubt(analisi) || '');
    if (server) buttons([['Costruisci la base', build, 'pieno'], ['Riascolta', listen, 'iv-play'], ['Rifai', again], ['Continua in chat', toChat, 'iv-link']]);
    else buttons([['Copia per la chat', toChat, 'pieno'], ['Riascolta', listen, 'iv-play'], ['Rifai', again]]);
  }

  /** Folder mode: the browser cannot listen by itself, the AI in chat does it. */
  async function handover() {
    const heard = await api.listenIdea(s.p, s.n).catch(() => null);
    if (s.closed || s.phase !== 'ascolto') return;
    if (heard) return show(heard);
    go('chat');
    say('Registrazione salva nel progetto. Ora copia la richiesta e incollala nella chat della tua AI.');
    buttons([['Copia per la chat', toChat, 'pieno'], ['Riascolta', listen, 'iv-play'], ['Rifai', again]]);
  }

  // ---------------------------------------------------------------- the score

  function score() {
    const { report } = s;
    s.notes = T.noteMarks(report);
    ui.read.innerHTML = '';
    const section = (name, title) => {
      const el = node('section', ui.read, null, `iv-${name}`);
      node('h3', el, title);
      return el;
    };
    const speed = section('tempo', 'Tempo');
    const line = node('div', speed, null, 'iv-numero');
    const field = node('input', line);
    Object.assign(field, { type: 'number', min: T.TEMPO[0], max: T.TEMPO[1], step: 'any', value: s.want.bpm || report.tempo?.bpm || '', placeholder: '–' });
    field.setAttribute('aria-label', 'Tempo in BPM');
    node('span', line, 'BPM');
    const change = (bpm) => { if (!bpm) return; field.value = s.want.bpm = bpm; correct(); };
    field.onchange = () => { const bpm = tempo(field.value); if (bpm) change(bpm); else field.value = s.want.bpm || report.tempo?.bpm || ''; };
    const tools = node('div', speed, null, 'iv-riga');
    const tap = T.tapTempo();
    for (const [text, label, run] of [
      ['÷2', 'Dimezza il tempo', () => change(T.scaleTempo(Number(field.value), .5))],
      ['×2', 'Raddoppia il tempo', () => change(T.scaleTempo(Number(field.value), 2))],
      ['Batti', 'Batti il tempo: premi a ritmo', (e) => { const bpm = tap(e.timeStamp || performance.now()); if (bpm) change(bpm); else say('Continua a premere a ritmo.'); }],
    ]) {
      const b = node('button', tools, text);
      b.type = 'button';
      b.title = label;
      b.setAttribute('aria-label', label);
      b.onclick = run;
    }

    const options = (select, { first, rest }, group, chosen, empty) => {
      if (!chosen) node('option', select, empty).value = '';
      for (const [name, rows] of [[group, first], [first.length ? 'Altre' : '', rest]]) {
        const target = name && rows.length ? node('optgroup', select) : select;
        if (target !== select) target.label = name;
        for (const [value, label] of rows) node('option', target, label).value = value;
      }
      select.value = chosen || '';
    };
    const tone = section('tono', 'Tonalità');
    const key = node('select', tone);
    key.setAttribute('aria-label', 'Tonalità');
    options(key, T.keyChoices(report), 'Sentite', s.want.tonalita || report.key?.key, 'Non sentita');
    key.onchange = () => { if (key.value) { s.want.tonalita = key.value; correct(); } };

    const manner = section('stile', 'Stile');
    const styles = T.styleChoices(s.style);
    const chips = node('div', manner, null, 'iv-riga');
    const pressed = () => { for (const b of chips.children) b.setAttribute('aria-pressed', String(b.dataset.id === s.genre)); other.value = styles.rest.some(([id]) => id === s.genre) ? s.genre : ''; };
    for (const [id, label] of styles.first) {
      const b = node('button', chips, label);
      b.type = 'button';
      b.dataset.id = id;
      b.onclick = () => { s.genre = id; s.want.genere = id; pressed(); };
    }
    const other = node('select', manner);
    other.setAttribute('aria-label', 'Altro stile');
    node('option', other, styles.first.length ? 'Altro stile' : 'Scegli lo stile').value = '';
    for (const [id, label] of styles.rest) node('option', other, label).value = id;
    other.onchange = () => { s.genre = s.want.genere = other.value || styles.first[0]?.[0] || null; pressed(); };
    pressed();

    const drums = T.drumGrid(report);
    if (drums) {
      const beat = section('ritmo', 'Batteria');
      const bars = Math.min(2, drums.bars);
      const grid = node('div', beat, null, 'iv-griglia');
      for (const row of drums.rows.slice(0, 5)) {
        node('span', grid, row.label);
        const steps = node('span', grid, null, 'iv-passi');
        const text = Array.from({ length: bars }, (_, i) => (row.bars[i % row.bars.length] || '').padEnd(16, '.')).join('');
        steps.setAttribute('role', 'img');
        steps.setAttribute('aria-label', `${[...text].filter((c) => /[xog]/.test(c)).length} colpi`);
        [...text].forEach((c) => { node('i', steps).className = { x: 'forte', o: 'medio', g: 'lieve' }[c] || ''; });
      }
    }
    const tunes = T.melodyLines(report);
    if (tunes.length) {
      const sung = section('note', 'Note');
      for (const tune of tunes.slice(0, 3)) {
        const row = node('p', sung);
        const swap = node('button', row);
        swap.type = 'button';
        const show = () => {
          const role = s.roles[tune.segment] || tune.role;
          swap.textContent = T.roleName(role);
          swap.title = `Usa come ${T.roleName(role === 'bass' ? 'lead' : 'bass')}`;
          swap.setAttribute('aria-label', `${T.roleName(role)}. ${swap.title}`);
        };
        swap.onclick = () => { s.roles[tune.segment] = (s.roles[tune.segment] || tune.role) === 'bass' ? 'lead' : 'bass'; show(); };
        show();
        node('span', row, tune.notes);
      }
    }
    const words = section('parole', 'Parole');
    const text = report.words?.text?.trim();
    node('p', words, text || (report.words?.available === false ? 'Manca il modello che scrive le parole. Chiedi alla tua AI di completare l’installazione di Roccia MCP. Intanto scegli tu lo stile.' :
      'Nessuna parola. Puoi scegliere tu lo stile.'), text ? '' : 'vuoto');
  }

  /** The new tempo or key moves the grid and the notes, so the recording is read again. The words are not. */
  let turn = 0;
  let reading = null;
  function correct() {
    say(T.doubt({ ...s.report, tempo: { bpm: s.want.bpm || s.report.tempo?.bpm, confidence: 1 } }) || '');
    invalidate();
    if (!server) return;
    const mine = ++turn;
    reading = (async () => {
      await wait(450);
      if (mine !== turn || s.closed || s.phase !== 'partitura') return;
      dialog.dataset.leggo = '1';
      try {
        const heard = await api.listenIdea(s.p, s.n, { ...s.want, signal: s.abort.signal });
        if (mine !== turn || s.closed || !heard || s.phase !== 'partitura') return;
        s.report = heard.analisi;
        s.style = heard.stile || s.style;
        if (!s.want.genere) s.genre = T.styleChoices(s.style).first[0]?.[0] || s.genre;
        const focused = document.activeElement?.getAttribute('aria-label');
        score();
        if (focused) for (const el of ui.read.querySelectorAll('[aria-label]')) if (el.getAttribute('aria-label') === focused) el.focus();
        describe();
        invalidate();
      } catch (error) {
        if (mine === turn && !s.closed) say(error.message, true);
      } finally { if (mine === turn) delete dialog.dataset.leggo; }
    })();
  }

  // ---------------------------------------------------------------- building

  async function build() {
    if (s.phase !== 'partitura' || s.writing) return;
    stopListening();
    if (!s.report?.segments?.length && !s.want.genere) return say('Non ho sentito niente da cui partire. Registra di nuovo o scegli uno stile.', true);
    // This press is the gesture that lets the browser play the result.
    audio?.unlock?.();
    writing(true);
    await reading;
    if (s.closed) return;
    go('costruisco');
    say('Costruisco la base…');
    try {
      const { versione } = await api.draftIdea(s.p, s.n, { genere: s.genre || undefined, bpm: s.want.bpm, tonalita: s.want.tonalita, ruoli: s.roles });
      s.built = true;
      close();
      await actions.openProject(s.p, versione);
      let from = '';
      if (store.state.project?.p === s.p && store.state.version === versione) {
        from = T.draftNote(store.state.model?.arr);
        if (store.state.view !== 'tela') await actions.openView?.('tela');
        if (!store.state.playing) actions.togglePlay?.();
      }
      actions.toast(`${versione} pronta${from ? ` · ${from}` : ''}`, 'ok');
    } catch (error) {
      if (s.closed) return actions.toast(error.message, 'errore');
      go('partitura');
      writing(false);
      ui.foot.querySelector('button')?.focus({ preventScroll: true });
      const busy = store.state.project?.p === s.p && store.state.project.live;
      say(busy ? 'La tua AI sta lavorando su una bozza di questo progetto. Aspetta che la salvi, poi costruisci.' : `${error.message}. Riprova, o continua in chat.`, true);
    }
  }

  async function toChat() {
    const text = T.chatRequest({
      folder: store.state.folder?.nome, p: s.p, title: s.title, n: s.n, seconds: s.take?.seconds,
      bpm: s.want.bpm, key: s.want.tonalita, style: s.want.genere, roles: s.roles,
    });
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      if (s.closed) return;
      let box = find('textarea');
      if (!box) {
        box = node('textarea', null);
        box.readOnly = true;
        box.rows = 5;
        box.setAttribute('aria-label', 'Richiesta per la tua AI');
        ui.foot.before(box);
      }
      box.value = text;
      box.focus();
      box.select();
      say('Copia il testo selezionato e incollalo nella chat della tua AI.');
      return;
    }
    if (!server && !s.asked) {
      s.asked = true;
      await api.addRequest({ progetto: s.p, versione: null, testo: `Idea a voce ${s.n}: ascoltala e crea la base`, contesto: { idea: s.n } })
        .catch(() => { /* the copied text is enough */ });
      actions.refreshAI?.();
    }
    if (s.closed) return;
    close();
    actions.toast(`Copiato. Incollalo nella chat della tua AI: la ${store.state.version ? 'nuova' : 'prima'} versione comparirà qui.`, 'ok');
  }

  // ---------------------------------------------------------------- listening back

  function listen() {
    if (s.playing) return stopListening();
    const ctx = audio?.ctx;
    if (!ctx || !s.take?.samples) return;
    audio.unlock();
    const buffer = s.take.buffer ||= (() => {
      const b = ctx.createBuffer(1, s.take.samples.length, s.take.rate);
      b.copyToChannel(s.take.samples, 0);
      return b;
    })();
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(audio.masterIn || ctx.destination);
    const from = s.from < s.take.seconds - .05 ? s.from : 0;
    source.start(0, from);
    s.playing = { source, at: ctx.currentTime - from, ctx };
    source.onended = () => { if (s.playing?.source === source) { s.playing = null; s.from = 0; label(); invalidate(); } };
    label();
    invalidate();
  }

  function stopListening(keep = true) {
    const was = s.playing;
    if (!was) return;
    s.playing = null;
    s.from = keep ? was.ctx.currentTime - was.at : 0;
    try { was.source.stop(); } catch { /* finished */ }
    label();
    invalidate();
  }

  function label() {
    const b = find('.iv-play');
    if (b) b.textContent = s.playing ? 'Pausa' : 'Riascolta';
  }

  ui.wave.onclick = (e) => {
    if (!s.take?.samples || recorder.active) return;
    const box = ui.wave.getBoundingClientRect();
    const at = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * s.take.seconds;
    const was = !!s.playing;
    stopListening();
    s.from = at;
    invalidate();
    if (was) listen();
  };

  // ---------------------------------------------------------------- an idea recorded earlier

  async function load(idea) {
    s.n = idea.n;
    go('ascolto');
    ui.foot.innerHTML = '';
    say('Apro la registrazione…');
    try {
      const bytes = await api.readFile(idea.file, s.p);
      const buffer = await audio.ctx.decodeAudioData(bytes);
      if (s.closed) return;
      const samples = buffer.getChannelData(0);
      const step = Math.round(buffer.sampleRate * HOP);
      const peaks = new Float32Array(Math.ceil(samples.length / step));
      for (let i = 0; i < samples.length; i++) {
        const k = Math.floor(i / step);
        const v = Math.abs(samples[i]);
        if (v > peaks[k]) peaks[k] = v;
      }
      s.take = { samples, buffer, rate: buffer.sampleRate, seconds: buffer.duration, peaks, head: peaks.length, saved: true };
    } catch {
      if (s.closed) return;
      // The report can still be read and used without hearing the file here.
      s.take = { samples: null, seconds: idea.durata_s, peaks: null, head: 0, saved: true };
    }
    s.from = 0;
    if (idea.analisi) show(idea);
    else understand();
  }

  // ---------------------------------------------------------------- frame, keys, closing

  // No animation loop on a stationary recording or an idle microphone.
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let raf = null;
  function invalidate() {
    if (!s.closed && raf === null) raf = requestAnimationFrame(frame);
  }
  motion.addEventListener('change', invalidate, { signal: s.abort.signal });

  function frame(now) {
    raf = null;
    if (s.closed) return;
    const live = recorder.active;
    const sweeping = s.phase === 'ascolto' && server && !dialog.dataset.fermo && !motion.matches;
    if (live || s.playing || sweeping) {
      invalidate();
      if (now - (s.drawn || 0) < 30) return;
    }
    s.drawn = now;
    if (live) {
      const { head, seconds } = recorder;
      const recent = recorder.peaks.subarray(Math.max(0, head - 5), head);
      s.level = Math.max(Math.sqrt(Math.max(0, ...recent)), s.level * .82);
      drawLevel(ui.ring, s.level);
      if (recorder.recording) {
        const text = T.clock(seconds);
        if (ui.time.textContent !== text) ui.time.textContent = text;
        guide(head, seconds);
      }
      drawVoice(ui.wave, { peaks: recorder.peaks, head, hop: HOP, span: T.visibleSpan(seconds), at: recorder.recording ? seconds : null, live });
      return;
    }
    s.level = 0;
    drawLevel(ui.ring, 0);
    const take = s.phase === 'pronto' ? null : s.take;
    const at = s.playing ? s.playing.ctx.currentTime - s.playing.at : s.from;
    if (s.playing) ui.time.textContent = T.clock(at);
    const beat = s.want.bpm || s.report?.tempo?.bpm;
    drawVoice(ui.wave, {
      peaks: take?.peaks, head: take?.head, hop: HOP, span: take?.seconds || T.visibleSpan(0),
      segments: s.report?.segments, notes: s.report && s.notes,
      bar: beat && { length: 240 / beat, first: s.report?.tempo?.beat1_s || 0 },
      at: take && (s.playing || s.from) ? at : null, sweep: sweeping ? (now / 2600) % 1.1 : null,
    });
  }

  /** One short line while recording, only when something needs attention. */
  function guide(head, seconds) {
    if (seconds < 2.5) return;
    let max = 0;
    for (let k = Math.max(0, head - 125); k < head; k++) max = Math.max(max, recorder.peaks[k]);
    if (max < .012) s.heard += 1;
    else s.heard = 0;
    say(seconds > T.MAX_SECONDS - 30 ? `Ancora ${Math.max(0, Math.ceil(T.MAX_SECONDS - seconds))} secondi.` :
      max >= .999 ? 'Troppo forte. Allontanati un poco dal microfono.' :
      s.heard > 20 ? 'Ti sento poco. Avvicinati al microfono.' : 'Premi ancora per fermare.');
  }

  const unsaved = () => recorder.active || !!(s.take && !s.take.saved) || !!s.previous;

  function ask() {
    if (s.writing) return;
    if (recorder.active) return void finish();
    if (!unsaved()) return close();
    if (s.previous) { s.take = s.previous; s.previous = null; }
    stopListening();
    go('presa');
    say('Non hai ancora tenuto questa registrazione.');
    buttons([['Tieni', keep, 'pieno'], ['Chiudi senza tenerla', close]]);
  }

  function close() {
    s.leaving = true;
    if (dialog.open) dialog.close();
    else clean();
  }

  function clean() {
    if (s.closed) return;
    s.closed = true;
    if (raf !== null) cancelAnimationFrame(raf);
    s.abort.abort();
    stopListening();
    recorder.cancel();
    off();
    document.removeEventListener('keydown', keys, true);
    observer?.disconnect();
    dialog.remove();
    page = null;
    delete store.services.ideaUnsaved;
    delete store.services.ideaOpen;
    if (s.p && !s.built) store.emit('ideas', s.p);
  }

  ui.rec.onclick = () => (recorder.active ? finish() : record());
  ui.close.onclick = ask;
  dialog.oncancel = (e) => { if (e.target !== dialog) return; e.preventDefault(); ask(); };
  // Chrome closes on a second Esc whatever the page answers: a take still in memory brings it back.
  dialog.onclose = () => { if (s.leaving || (!s.writing && !unsaved())) clean(); else { dialog.showModal(); ask(); } };
  // A redrawn button can leave the focus on the page itself: the keys must still stop a recording.
  const keys = (e) => {
    if (s.writing || s.closed) return;
    if (e.target !== document.body && !dialog.contains(e.target) || document.querySelector('.voice-input-pop')) return;
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.target.matches('input, select, textarea, button, option')) return;
    if (e.key !== ' ' && e.key.toLowerCase() !== 'r') return;
    e.preventDefault();
    if (s.phase === 'pronto' || recorder.active) ui.rec.click();
    else if (e.key === ' ') find('.iv-play')?.click();
  };
  // The AI wrote what it understood, or another recording arrived.
  const off = store.on('files', async (paths) => {
    if (server || !s.n || !['chat', 'ascolto'].includes(s.phase) || !paths?.includes(`${s.p}/references/idea-${s.n}.json`)) return;
    const { p, n } = s;
    const heard = await api.listenIdea(p, n).catch(() => null);
    if (heard && !s.closed && p === s.p && n === s.n && s.phase === 'chat') show(heard);
  });
  const observer = globalThis.ResizeObserver && new ResizeObserver(invalidate);
  observer?.observe(ui.wave);
  store.services.ideaUnsaved = unsaved;
  store.services.ideaOpen = true;

  document.addEventListener('keydown', keys, true);

  page = { dialog };
  dialog.showModal();
  ready();
  if (p) {
    if (n) { go('ascolto'); ui.foot.innerHTML = ''; say('Apro la registrazione…'); }
    api.listIdeas(p).then(({ idee }) => {
      if (s.closed) return;
      s.ideas = idee;
      const wanted = n && idee.find((i) => i.n === n);
      if (wanted) load(wanted);
      else if (n) { back(); say(`L’idea ${n} non è più nella cartella.`, true); }
      else if (s.phase === 'pronto' && document.activeElement === ui.rec) options();
    }).catch(() => { if (n && !s.closed) back(); });
  }
  return dialog;
}
