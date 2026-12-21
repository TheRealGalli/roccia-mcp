// Roccia Studio: the ⌘K palette (#palette). A filtered list of commands; free text goes first to the active view's
// query(text), and when the view does not take it, it becomes a request to Claude carrying the context (selected
// tracks, bars, cell). Arrows and Enter choose, ESC goes back or closes.

import { versionLabel, barsLabel, fmtNum, escapeHtml as esc } from './model.js';

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function matches(item, words) {
  const hay = norm(`${item.label} ${item.keys || ''}`);
  return words.every((w) => hay.includes(w));
}

function contextLine(store, c) {
  const bits = [];
  if (Number.isFinite(c.secondi)) bits.push(c.secondi.toFixed(1) + ' s');
  if (c.tracce && c.tracce.length) bits.push(`tracce ${c.tracce.join(', ')}`);
  if (c.battute) bits.push(`battute ${barsLabel(c.battute)}`);
  if (c.colpi && c.colpi.length) bits.push(c.colpi.length === 1 ? '1 colpo' : `${c.colpi.length} colpi`);
  else if (c.cella) bits.push(`passo ${c.cella.passo}`);
  if (store.state.version) bits.push(versionLabel(store.state.version).toLowerCase());
  return bits.join(' · ') || 'tutto il brano';
}

export function initPalette({ store, actions, el, views = {}, viewInfo = {} }) {
  if (!el) return { open() {}, close() {}, isOpen: () => false };
  el.innerHTML = `<div class="pal">
    <div class="pal-testa"><span class="pal-k">⌘K</span><input class="pal-in" type="text" spellcheck="false" autocomplete="off"
      aria-label="comando, ricerca o richiesta all’AI" placeholder="un comando, una ricerca, o chiedi all’AI"></div>
    <div class="pal-domanda" hidden></div>
    <div class="pal-lista" role="listbox"></div>
    <div class="pal-piede">↑↓ scegli · INVIO fai · ESC chiudi</div>
  </div>`;
  const input = el.querySelector('.pal-in');
  const domanda = el.querySelector('.pal-domanda');
  const lista = el.querySelector('.pal-lista');
  let mode = 'comandi'; // 'brani' | 'versioni' | 'chiedi' | 'conferma'
  let items = [];
  let active = 0;
  let pending = '', focusContext;
  let confirmItems = null;

  const isOpen = () => !el.hidden;

  function close() {
    el.hidden = true;
    mode = 'comandi';
    input.blur();
  }

  let entryMode = 'comandi';
  function open(prefill = '', entry = 'comandi') {
    el.hidden = false;
    entryMode = mode = entry;
    input.value = prefill || '';
    update();
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }

  function go(next, text = '') {
    if (next === 'chiedi') focusContext = actions.context?.();
    mode = next;
    input.value = text;
    update();
    input.focus();
  }

  const run = (fn) => () => {
    close();
    fn();
  };

  function commands() {
    const st = store.state;
    const has = !!st.model;
    const proj = st.project;
    const sel = st.selection || {};
    const L = [];
    L.push({ label: 'APRI BRANO…', keys: 'apri brano progetto canzone pezzo', run: () => go('brani') });
    if (proj) L.push({ label: 'VERSIONE…', keys: 'versione versioni apri vecchia', run: () => go('versioni') });
    if (has && proj && actions.compareVersion) {
      L.push({ label: 'CONFRONTA RENDER A/B…', keys: 'confronta confronto ascolta versioni ab a/b render', run: () => go('confronto') });
    }
    L.push({ label: 'NUOVO BRANO', keys: 'nuovo brano crea progetto', run: run(() => actions.newProjectForm()) });
    for (const [id, info] of Object.entries(viewInfo)) {
      const ok = !!views[id];
      L.push({
        label: `VISTA ${info.nome}`, hint: info.tasto, keys: `vista vai ${id}`, tipo: ok ? '' : 'spenta',
        run: run(() => actions.openView(id)),
      });
    }
    if (has && st.view === 'tela' && !st.quickSolo && sel.hits?.length) {
      L.push({ label: 'TOGLI I COLPI SELEZIONATI', hint: 'CANC', keys: 'togli cancella elimina colpi', run: run(() => actions.removeSelectedHits()) });
    }
    L.push({ label: 'I TASTI', hint: '?', keys: 'tasti aiuto scorciatoie', run: run(() => actions.toggleKeys(true)) });
    if (has) {
      const voices = st.model?.tracks?.filter(t => t.kind === 'stem' && ['voce','vocals'].includes(t.bus)) || [];
      if (voices.length && st.view === 'tela') {
        const ids = voices.filter(t => sel.tracks?.includes(t.id)).map(t => t.id);
        const load = (module,fn) => run(() => module().then(fn).catch(e => actions.toast(e.message,'errore')));
        L.push({label:'BILANCIA VOCE E BASE',keys:'mix voce',run:load(() => import('./bilancia.js'),m => m.openBalance(store))});
        if (ids.length) L.push({label:'EFFETTI VOCE',keys:'intonazione voce',run:load(() => import('./catena-voce.js'),m => m.openVoiceChain(store,ids))});
        if (ids.length===1 && sel.tracks.length===1) L.push({label:'VOCE → NOTE',keys:'melodia',run:load(() => import('./da-voce.js'),m => m.daVoce(store))});
      }
      if (actions.addVoice) L.push({ label: 'AGGIUNGI LINEA VOCALE', keys: 'voce registra microfono canta traccia', run: run(() => actions.addVoice()) });
      if (sel.scope && st.view === 'tela') L.push({ label: st.ascolta && !st.passaggio ? 'TORNA AL MIX' : 'SOLO TRACCE', hint: '⇧ SPAZIO', keys: 'ascolta solo selezione zona', run: run(() => actions.listenSelection()) });
      L.push({ label: st.playing ? 'FERMA' : 'SUONA', hint: 'SPAZIO', keys: 'suona ferma play stop ascolta', run: run(() => actions.togglePlay()) });
      L.push({ label: 'SALVA VERSIONE', hint: '⌘S', keys: 'salva versione', run: run(() => actions.save()) });
      L.push({ label: 'ANNULLA', hint: '⌘Z', keys: 'annulla indietro undo', run: run(() => actions.undo()) });
      L.push({ label: 'RIFAI', hint: '⇧⌘Z', keys: 'rifai avanti redo', run: run(() => actions.redo()) });
    }
    if (actions.isProposal && actions.isProposal(st.version)) {
      L.push({ label: 'TIENI LA PROPOSTA DELL’AI', hint: 'INVIO', keys: 'tieni proposta accetta claude', tipo: 'blu', run: run(() => actions.keep()) });
      L.push({ label: 'RIFIUTA LA PROPOSTA DELL’AI', keys: 'rifiuta proposta claude', tipo: 'blu', run: run(() => actions.reject()) });
    }
    if (has) {
      L.push({
        label: 'RENDER', keys: 'render mix suono vero', run: () => {
          if (!st.caps || !st.caps.render) {
            close();
            actions.render();
            return;
          }
          confirmItems = [
            { label: 'SÌ, FAI IL RENDER', run: run(() => actions.render()) },
            { label: 'NO', run: () => go('comandi') },
          ];
          mode = 'conferma';
          input.value = '';
          update(st.dirty ? 'SALVO UNA NUOVA VERSIONE E PREPARO IL RENDER?' : 'PREPARO IL RENDER DI QUESTA VERSIONE?');
        },
      });
      L.push({
        label: 'ESPORTA · WAV, MP3, MIDI, STEM E REAPER', keys: 'esporta consegna daw export',
        run: run(() => actions.exportMix()),
      });
      L.push(st.mode === 'render'
        ? { label: 'ASCOLTA L’ANTEPRIMA', keys: 'anteprima modo ascolta', run: run(() => actions.setMode('anteprima')) }
        : { label: 'ASCOLTA IL RENDER', keys: 'render modo ascolta', run: run(() => actions.setMode('render')) });
      if (sel.bars) L.push({ label: st.passaggio ? 'TORNA AL MIX' : 'ASCOLTA SOLO IL PASSAGGIO', keys: 'ascolta solo zona ripeti', run: run(() => actions.listenSelection(true)) });
      if (sel.bars) L.push({ label: `LOOP SULLE BATTUTE ${barsLabel(sel.bars)}`, hint: 'L', keys: 'loop ripeti', run: run(() => actions.toggleLoop()) });
    }
    const track = (sel.tracks && sel.tracks[0]) || (sel.cell && sel.cell.track);
    if (track) {
      L.push({
        label: `LIBRERIA PER «${track}»`, hint: 'TAB', keys: 'costellazione suono cambia libreria', tipo: views.costellazione ? '' : 'spenta',
        run: run(() => actions.openView('costellazione', { track, selection: sel })),
      });
      L.push({
        label: `SUONO DI «${track}»`, hint: viewInfo.scolpisci?.tasto, keys: 'suono scolpisci effetti onda', tipo: views.scolpisci ? '' : 'spenta',
        run: run(() => actions.openView('scolpisci', { track, selection: sel })),
      });
    }
    L.push({ label: 'I TUOI BRANI', keys: 'brani progetti lista elenco', run: run(() => actions.showProjects()) });
    if (store.services.api?.mode !== 'cartella') L.push({ label: 'COPIA L’INTERFACCIA NELLA CARTELLA', keys: 'copia interfaccia pagina modifica', run: run(() => actions.copyInterface()) });
    L.push({ label: 'CAMBIA CARTELLA', keys: 'cambia cartella folder', run: run(() => actions.changeFolder()) });
    return L;
  }

  function freeItem(text) {
    const view = store.services.views && store.services.views[store.state.view];
    const canQuery = !!(view && typeof view.query === 'function');
    return {
      label: !store.state.liveClaude ? `CERCA «${text}»` : canQuery ? `«${text}» · CERCA O CHIEDI` : `CHIEDI ALL’AI: «${text}»`,
      hint: 'INVIO', tipo: 'blu libero',
      run: () => {
        if (canQuery) {
          let handled = false;
          try {
            handled = view.query(text) === true;
          } catch (err) {
            console.error('[palette] query', err);
          }
          if (handled) {
            close();
            return;
          }
        }
        if (!store.state.liveClaude) return;
        pending = text;
        go('chiedi', text);
      },
    };
  }

  function update(question = '') {
    const text = input.value.trim();
    const words = norm(text).split(/\s+/).filter(Boolean);
    const st = store.state;
    domanda.hidden = !question && mode !== 'chiedi';
    if (mode === 'comandi') {
      const L = commands().filter((c) => matches(c, words));
      if (words.length) {
        L.sort((a, b) => Number(norm(b.label).startsWith(words[0])) - Number(norm(a.label).startsWith(words[0])));
        if (st.liveClaude || ['tela','costellazione'].includes(st.view)) L.push(freeItem(text));
      }
      items = L;
      input.placeholder = st.liveClaude ? 'Comando, ricerca o messaggio per Claude' : 'Cerca un comando o una sezione';
    } else if (mode === 'brani') {
      items = (st.projects || []).filter((p) => matches({ label: p.titolo, keys: `${p.genere || ''} ${p.p}` }, words)).map((p) => ({
        label: String(p.titolo || p.p).toUpperCase(),
        hint: [p.genere, p.bpm ? `${fmtNum(p.bpm)} BPM` : '', p.versioni ? `${p.versioni} V` : ''].filter(Boolean).join(' · '),
        run: run(() => actions.openProject(p.p)),
      }));
      if (!items.length) items = [{ label: 'NESSUN BRANO: NUOVO BRANO', run: run(() => actions.newProjectForm()) }];
      input.placeholder = 'quale brano?';
    } else if (mode === 'confronto') {
      const versions = st.project?.versioni || [];
      const current = versions.find(v => v.nome === st.version);
      const others = versions.filter(v => v.nome !== st.version && v.render?.mix);
      const message = st.dirty || !current?.render?.mix ? 'Salva e prepara il render della versione aperta.' :
        !others.length ? 'Servono due versioni con il render.' : null;
      items = message ? [{ label: message, run: close }] : others.reverse()
        .filter(v => matches({ label: versionLabel(v.nome), keys: v.nome }, words))
        .map(v => ({ label: 'B · ' + versionLabel(v.nome), hint: 'A · ' + versionLabel(st.version),
          run: run(() => actions.compareVersion(v.nome)) }));
      input.placeholder = 'Con quale versione vuoi confrontare il render?';
    } else if (mode === 'versioni') {
      const proj = st.project;
      const vs = proj ? [...proj.versioni].reverse() : [];
      items = vs.filter((v) => matches({ label: versionLabel(v.nome), keys: v.nome }, words)).map((v) => {
        const prop = actions.isProposal && actions.isProposal(v.nome);
        const tags = [prop ? 'proposta AI' : v.studio ? 'studio' : 'esterna', v.render ? 'render' : '', v.nome === st.version ? 'aperta' : ''];
        return {
          label: versionLabel(v.nome), hint: tags.filter(Boolean).join(' · '), tipo: prop ? 'blu' : '',
          run: run(() => actions.openVersion(v.nome)),
        };
      });
      input.placeholder = 'quale versione?';
    } else if (mode === 'chiedi') {
      const ctx = focusContext || {};
      const t = text || pending;
      domanda.innerHTML = `<span class="pal-etichetta">CHIEDI ALL’AI</span><span class="pal-ctx">${esc(contextLine(store, ctx))}</span>`;
      items = t ? [{
        label: `CHIEDI ALL’AI: «${t}»`, hint: 'INVIO', tipo: 'blu',
        run: run(() => actions.ask(t, ctx)),
      }] : [];
      input.placeholder = 'cosa vuoi che faccia l’AI?';
    } else if (mode === 'conferma') {
      if (question) domanda.innerHTML = `<span class="pal-etichetta">${esc(question)}</span>`;
      domanda.hidden = false;
      items = confirmItems || [];
      input.placeholder = 'INVIO sì · ESC no';
    }
    active = 0; // typing or a new list: back to the first row
    draw();
  }

  function draw() {
    lista.innerHTML = items.map((it, i) => `<div class="pal-voce ${it.tipo || ''}${i === active ? ' attiva' : ''}" role="option" data-i="${i}"
      aria-selected="${i === active}"><span>${esc(it.label)}</span>${it.hint ? `<kbd>${esc(it.hint)}</kbd>` : ''}</div>`).join('');
    const a = lista.children[active];
    if (a && a.scrollIntoView) a.scrollIntoView({ block: 'nearest' });
  }

  function choose(i) {
    const it = items[i];
    if (!it) return;
    try {
      it.run();
    } catch (err) {
      console.error('[palette]', err);
    }
  }

  input.addEventListener('input', () => {
    if (mode === 'conferma') return;
    if (mode === 'chiedi') pending = input.value.trim();
    update();
  });

  input.addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation?.();
      if (mode === entryMode) close();
      else if (mode === 'chiedi') go('comandi', pending);
      else go('comandi');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      active = items.length ? (active + 1) % items.length : 0;
      draw();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      active = items.length ? (active - 1 + items.length) % items.length : 0;
      draw();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(active);
    } else if (mod && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      close();
    } else if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      close();
      actions.save();
    }
  });

  lista.addEventListener('mousemove', (e) => {
    const v = e.target.closest('.pal-voce');
    if (!v) return;
    const i = Number(v.dataset.i);
    if (i !== active) {
      active = i;
      for (const c of lista.children) c.classList.toggle('attiva', Number(c.dataset.i) === i);
    }
  });
  lista.addEventListener('click', (e) => {
    const v = e.target.closest('.pal-voce');
    if (v) choose(Number(v.dataset.i));
  });
  document.addEventListener('pointerdown', (e) => {
    if (isOpen() && !el.contains(e.target)) close();
  }, true);

  return { open, close, isOpen, versions() { open('', 'versioni'); }, ask() { open(); pending = ''; go('chiedi'); } };
}

export default { initPalette };
