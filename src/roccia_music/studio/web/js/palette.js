import { t as ui } from './lingua.js';
import { trashable } from './progetti-ui.js';
import { isVoice } from './vista-geo.js';
// Roccia MCP: the ⌘K palette (#palette). A filtered list of commands; free text goes first to the active view's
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
  if (c.tracce && c.tracce.length) bits.push(ui(`tracce ${c.tracce.join(', ')}`, `tracks ${c.tracce.join(', ')}`));
  if (c.battute) bits.push(ui(`battute ${barsLabel(c.battute)}`, `bars ${barsLabel(c.battute)}`));
  if (c.colpi && c.colpi.length) bits.push(c.colpi.length === 1 ? ui('1 colpo', '1 hit') : ui(`${c.colpi.length} colpi`, `${c.colpi.length} hits`));
  else if (c.cella) bits.push(ui(`passo ${c.cella.passo}`, `step ${c.cella.passo}`));
  if (store.state.version) bits.push(versionLabel(store.state.version).toLowerCase());
  return bits.join(' · ') || ui('tutto il brano', 'whole song');
}

export function initPalette({ store, actions, el, views = {}, viewInfo = {} }) {
  if (!el) return { open() {}, close() {}, isOpen: () => false };
  el.innerHTML = `<div class="pal">
    <div class="pal-testa"><span class="pal-k">⌘K</span><input class="pal-in" type="text" spellcheck="false" autocomplete="off"
      role="combobox" aria-controls="pal-risultati" aria-autocomplete="list" aria-expanded="false" aria-label="${ui('comando, ricerca o richiesta all’AI', 'Command, search or AI request')}" placeholder="${ui('un comando, una ricerca, o chiedi all’AI', 'Enter a command, search or ask AI')}"><button type="button" class="pal-close" aria-label="${ui('Chiudi', 'Close')}">×</button></div>
    <div class="pal-domanda" hidden></div>
    <div class="pal-lista" role="listbox" id="pal-risultati" aria-label="${ui('Risultati', 'Results')}"></div>
    <div class="pal-piede">${ui('↑↓ scegli · INVIO fai · ESC chiudi', '↑↓ select · ENTER run · ESC close')}</div>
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
    input.setAttribute('aria-expanded','false');
    input.blur();
  }

  let entryMode = 'comandi';
  function open(prefill = '', entry = 'comandi') {
    el.hidden = false;
    input.setAttribute('aria-expanded','true');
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
    const editable = has && st.version!=='live';
    const proj = st.project;
    const sel = st.selection || {};
    const project=[], navigation=[], focus=[], voice=[], play=[], mix=[], extras=[];
    project.push({ label: ui('APRI BRANO…', 'OPEN SONG…'), keys: 'apri brano progetto canzone pezzo open project song track', run: () => go('brani') });
    if (proj?.live && st.version!=='live') project.push({label:ui('SEGUI LA BOZZA AI', 'FOLLOW AI DRAFT'),keys:'live diretta',run:run(()=>actions.openVersion('live'))});
    if (proj) project.push({ label: ui('VERSIONE…', 'VERSION…'), keys: 'versione versioni apri vecchia', run: () => go('versioni') });
    for (const [id, info] of Object.entries(viewInfo)) {
      const ok = !!views[id];
      navigation.push({
        label: ui(`VISTA ${info.nome}`, `VIEW ${info.nome}`), hint: info.tasto, keys: `vista vai ${id}`, tipo: ok ? '' : 'spenta',
        run: run(() => actions.openView(id)),
      });
    }
    if (editable && st.view === 'tela' && !st.quickSolo && sel.hits?.length) {
      focus.push({ label: ui('TOGLI I COLPI SELEZIONATI', 'DELETE SELECTED HITS'), hint: ui('CANC', 'DEL'), keys: 'togli cancella elimina colpi', run: run(() => actions.removeSelectedHits()) });
    }
    extras.push({ label: ui('I TASTI', 'KEYBOARD SHORTCUTS'), hint: '?', keys: 'tasti aiuto scorciatoie keys help shortcuts', run: run(() => actions.toggleKeys(true)) });
    if (editable && st.view==='tela') focus.unshift({label:ui('AZIONI SULLA SELEZIONE', 'SELECTION ACTIONS'),keys:'azioni forma taglia alternative spazio voce intensità',hint:'⇧A',run:run(()=>views.tela?.openActions?.())});
    if (actions.recordIdea && store.services.api?.saveIdea && !store.services.api.demo && !st.voiceRec) {
      voice.push({ label: ui('IDEA A VOCE', 'VOICE IDEA'), keys: 'registra microfono parla canticchia beatbox base nuova progetto record microphone hum sing new project', run: run(() => actions.recordIdea()) });
    }
    if (editable) {
      const voices = st.model?.tracks?.filter(isVoice) || [];
      if (voices.length && st.view === 'tela') {
        const ids = voices.filter(t => sel.tracks?.includes(t.id)).map(t => t.id);
        const load = (module,fn) => run(() => module().then(fn).catch(e => actions.toast(e.message,'errore')));
        voice.push({label:ui('BILANCIA VOCE E BASE', 'BALANCE VOICE AND BACKING'),keys:'mix voce',run:load(() => import('./bilancia.js'),m => m.openBalance(store))});
        if (ids.length) voice.push({label:ui('EFFETTI VOCE', 'VOCAL EFFECTS'),keys:'intonazione voce',run:load(() => import('./catena-voce.js'),m => m.openVoiceChain(store,ids))});
        if (ids.length===1 && sel.tracks.length===1) voice.push({label:ui('VOCE → NOTE', 'VOICE → NOTES'),keys:'melodia',run:load(() => import('./da-voce.js'),m => m.daVoce(store))});
      }
      if (actions.addVoice) voice.push({ label: ui('AGGIUNGI LINEA VOCALE', 'ADD VOCAL LANE'), keys: 'voce registra microfono canta traccia voice record mic sing track', run: run(() => actions.addVoice()) });
      if (store.services.api?.finalize && actions.finalize) extras.push({label:ui('CONFERMA FINALE E PULISCI…', 'CONFIRM FINAL VERSION AND CLEAN UP…'),
        keys:'versioni elimina spazio archivio versions remove archive',run:run(()=>actions.finalize())});
      project.push({ label: ui('SALVA', 'SAVE'), hint: '⌘S', keys: 'salva versione save revision', run: run(() => actions.save()) });
      project.push({ label: ui('ANNULLA', 'UNDO'), hint: '⌘Z', keys: 'annulla indietro undo', run: run(() => actions.undo()) });
      project.push({ label: ui('RIFAI', 'REDO'), hint: '⇧⌘Z', keys: 'rifai avanti redo', run: run(() => actions.redo()) });
    }
    if (has) {
      if (actions.copyStudioRows && st.model.tracks?.length) {
        focus.push({label:ui('COPIA RIGHE PER L’AI', 'COPY ROWS FOR AI'),keys:'numeri tracce linee ID prompt chat',run:run(()=>actions.copyStudioRows())});
      }
      if (sel.scope && st.view === 'tela') play.push({ label: st.ascolta && !st.passaggio ? ui('TORNA AL MIX', 'RETURN TO MIX') : ui('SOLO TRACCE', 'SOLO TRACKS'), hint: ui('⇧ SPAZIO', '⇧ SPACE'), keys: 'ascolta solo selezione zona', run: run(() => actions.listenSelection()) });
      play.push({ label: st.playing ? ui('FERMA', 'STOP') : ui('SUONA', 'PLAY'), hint: ui('SPAZIO', 'SPACE'), keys: 'suona ferma play stop ascolta listen', run: run(() => actions.togglePlay()) });
      if (editable && actions.mixFinale && !st.demo) mix.push({label:ui('MIX E MASTER', 'MIX AND MASTER'),keys:'motore locale diagnosi profili livelli consegna',run:run(()=>actions.mixFinale())});
      if (editable && actions.diagnose && !st.demo) mix.push({label:ui('DIAGNOSI DEL MIX', 'ANALYZE MIX'),keys:'analisi plugin problemi voce basso conflitti processori diagnose problems bass voice processor',run:run(()=>actions.diagnose())});
      if (editable && actions.masterTrials && !st.demo) mix.push({label:ui('CONFRONTA MASTER', 'COMPARE MASTERS'),keys:'naturale definito potente prove ascolta finale abc',run:run(()=>actions.masterTrials())});
      if (editable) mix.push({label:ui('RENDER FINALE · COPIA PER L’AI', 'FINAL RENDER · COPY FOR AI'),keys:'render master esporta file wav mp3 export',run:run(()=>actions.finalRender())});
      if (proj?.versioni?.some(v=>v.nome===st.version && v.render?.mix && (v.render.report || v.nome===proj.finale))) {
        mix.push({label:ui('ASCOLTA IL VINILE', 'PLAY VINYL'),keys:'master finale disco play record vinyl',run:run(()=>actions.vinyl())});
      }
      if (proj?.versioni?.find(v=>v.nome===st.version)?.render?.mix)
        mix.push({label:ui('ESPORTA FILE GIÀ PRONTI · MIDI, STEM E REAPER', 'EXPORT READY FILES · MIDI, STEMS AND REAPER'),keys:'consegna daw export',run:run(()=>actions.exportMix())});
      if (sel.bars) play.push({ label: st.passaggio ? ui('TORNA AL MIX', 'RETURN TO MIX') : ui('ASCOLTA SOLO IL PASSAGGIO', 'PLAY SELECTION ONLY'), keys: 'ascolta solo zona ripeti', run: run(() => actions.listenSelection(true)) });
      if (sel.bars) play.push({ label: ui(`LOOP SULLE BATTUTE ${barsLabel(sel.bars)}`, `LOOP BARS ${barsLabel(sel.bars)}`), hint: 'L', keys: 'loop ripeti', run: run(() => actions.toggleLoop()) });
    }
    const track = (sel.tracks && sel.tracks[0]) || (sel.cell && sel.cell.track);
    if (track) {
      focus.push({
        label: ui(`LIBRERIA PER «${track}»`, `LIBRARY FOR “${track}”`), hint: 'TAB', keys: 'costellazione suono cambia libreria cerca preferiti recenti constellation change sound library search favorites recent', tipo: views.costellazione ? '' : 'spenta',
        run: run(() => actions.openView('costellazione', { track, selection: sel })),
      });
      focus.push({
        label: ui(`SUONO DI «${track}»`, `SOUND OF “${track}”`), hint: viewInfo.scolpisci?.tasto, keys: 'suono scolpisci effetti onda forma pennelli catena rack sound effects shape brushes chain', tipo: views.scolpisci ? '' : 'spenta',
        run: run(() => actions.openView('scolpisci', { track, selection: sel })),
      });
    }
    // Request history is available on demand, never replayed at startup.
    for (const r of st.requests || []) {
      if (!proj || r.progetto!==proj.p || r.stato!=='aperta') continue;
      const current=()=>store.state.project?.p===proj.p &&
        store.state.requests?.find(q=>q.id===r.id && q.stato==='aperta');
      if (store.services.api?.propose) extras.push({label:ui('USA IN CHAT · ', 'USE IN CHAT · ')+r.testo,keys:'richiesta ai',
        run:run(async()=>{
          try {
            const {openChat}=await import('./chat.js');
            if (current()) await openChat(store,r);
          } catch (error) { actions.toast(error.message,'errore'); }
        })});
      extras.push({label:ui('ANNULLA RICHIESTA · ', 'CANCEL REQUEST · ')+r.testo,keys:'richiesta ai',
        run:run(()=>{ if (current()) actions.cancelRequest(r.id); })});
    }
    extras.push({ label: ui('I TUOI BRANI', 'YOUR SONGS'), keys: 'brani progetti lista elenco', run: run(() => actions.showProjects()) });
    if (store.services.api?.mode !== 'cartella') extras.push({ label: ui('COPIA L’INTERFACCIA NELLA CARTELLA', 'COPY INTERFACE TO FOLDER'), keys: 'copia interfaccia pagina modifica', run: run(() => actions.copyInterface()) });
    extras.push({ label: ui('CAMBIA CARTELLA', 'CHANGE FOLDER'), keys: 'cambia cartella folder', run: run(() => actions.changeFolder()) });
    if(trashable(store.services.api,proj) && actions.trashProject)
      extras.push({label:ui('ELIMINA PROGETTO…', 'DELETE PROJECT…'), keys:'cestino rimuovi', run:run(()=>actions.trashProject(proj.p))});
    const groups=[
      [track ? ui('Sulla selezione', 'Selection') : ui('In questa vista', 'Current view'),focus], [ui('Brano e versioni', 'Song and versions'),project],
      [ui('Mix e master', 'Mix and master'),mix], [ui('Viste', 'Views'),navigation], [ui('Voce', 'Voice'),voice], [ui('Ascolto', 'Playback'),play], ['Studio',extras]
    ];
    return groups.flatMap(([group,rows])=>rows.map(row=>({...row,group})));
  }

  // Shared with Shift+A. Resolve again on Enter in case the active take,
  // version or unsaved state changed while the palette was open.
  function copyCommands(words) {
    const requests=views.tela?.copyRequests;
    const ready=()=>requests && store.state.view==='tela' && !store.services.api?.demo && !store.services.midi?.pending?.length &&
      !store.state.voiceRec && store.state.selection?.scope==='riga';
    if (!ready() || !words.length) return [];
    return requests(store.state).filter(r=>r.keys && matches(r,words)).map(r=>({
      label:r.label.toUpperCase()+ui(' · COPIA PER L’AI', ' · COPY FOR AI'),
      run:run(async()=>{
        if (!ready() || !requests(store.state).some(x=>x.key===r.key && x.text===r.text)) {
          actions.toast(ui('La selezione è cambiata. Riapri il menu.', 'The selection has changed. Reopen the menu.'));
          return;
        }
        try {
          await navigator.clipboard.writeText(r.text);
          actions.toast(ui('Richiesta copiata · Incollala in chat.', 'Request copied · paste it into chat.'));
        } catch {
          window.prompt(ui('Copia la richiesta e incollala nella chat con l’AI.', 'Copy the request and paste it into AI chat.'),r.text);
        }
      }),
    }));
  }

  function freeItem(text) {
    const view = store.services.views && store.services.views[store.state.view];
    const canQuery = !!(view && typeof view.query === 'function');
    return {
      label: !store.state.liveClaude ? ui(`CERCA «${text}»`, `SEARCH “${text}”`) : canQuery ? ui(`«${text}» · CERCA O CHIEDI`, `“${text}” · SEARCH OR ASK`) : ui(`CHIEDI ALL’AI: «${text}»`, `ASK AI “${text}”`),
      hint: ui('INVIO', 'ENTER'), tipo: 'blu libero',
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
        if (!store.state.liveClaude) {
          actions.toast(ui('Nessuna corrispondenza in questa vista.', 'No matches in this view.'));
          return;
        }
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
        L.push(...copyCommands(words));
        L.sort((a, b) => Number(norm(b.label).startsWith(words[0])) - Number(norm(a.label).startsWith(words[0])));
        if (st.liveClaude || typeof store.services.views?.[st.view]?.query==='function') L.push(freeItem(text));
      }
      items = L;
      input.placeholder = st.liveClaude ? ui('Comando, ricerca o messaggio per l’AI', 'Command, search or message for AI') : ui('Cerca un comando o una sezione', 'Search commands or sections');
    } else if (mode === 'brani') {
      items = (st.projects || []).filter((p) => matches({ label: p.titolo, keys: `${p.genere || ''} ${p.p}` }, words)).map((p) => ({
        label: String(p.titolo || p.p).toUpperCase(),
        hint: [p.genere, p.bpm ? `${fmtNum(p.bpm)} BPM` : '', p.versioni ? `${p.versioni} V` : ''].filter(Boolean).join(' · '),
        run: run(() => actions.openProject(p.p)),
      }));
      if (!items.length) items = [{ label: ui('NESSUN RISULTATO · VAI AI PROGETTI', 'NO RESULTS · GO TO PROJECTS'), run: run(() => actions.showProjects()) }];
      input.placeholder = ui('quale brano?', 'Which song?');
    } else if (mode === 'confronto') {
      const versions = st.project?.versioni || [];
      const current = versions.find(v => v.nome === st.version);
      const others = versions.filter(v => v.nome !== st.version && v.render?.mix);
      const message = st.dirty || !current?.render?.mix ? ui('Salva e prepara il render della versione aperta.', 'Save and render the current version.') :
        !others.length ? ui('Servono due versioni con il render.', 'You need two rendered versions.') : null;
      items = message ? [{ label: message, run: close }] : others.reverse()
        .filter(v => matches({ label: versionLabel(v.nome), keys: v.nome }, words))
        .map(v => ({ label: 'B · ' + versionLabel(v.nome), hint: 'A · ' + versionLabel(st.version),
          run: run(() => actions.compareVersion(v.nome)) }));
      input.placeholder = ui('Con quale versione vuoi confrontare il render?', 'Which version should this render be compared with?');
    } else if (mode === 'versioni') {
      const proj = st.project;
      const vs = proj ? [...proj.versioni].reverse() : [];
      if (proj?.live) vs.unshift(proj.live);
      items = vs.filter((v) => matches({ label: versionLabel(v.nome), keys: v.nome }, words)).map((v) => {
        const tags = [v.studio ? 'studio' : 'AI', v.render ? 'render' : '', v.nome === st.version ? ui('aperta', 'open') : ''];
        return {
          label: versionLabel(v.nome), hint: tags.filter(Boolean).join(' · '), tipo: v.studio ? '' : 'blu',
          run: run(() => actions.openVersion(v.nome)),
        };
      });
      input.placeholder = ui('quale versione?', 'Which version?');
    } else if (mode === 'chiedi') {
      const ctx = focusContext || {};
      const t = text || pending;
      domanda.innerHTML = `<span class="pal-etichetta">${ui('CHIEDI ALL’AI', 'ASK AI')}</span><span class="pal-ctx">${esc(contextLine(store, ctx))}</span>`;
      items = t ? [{
        label: ui(`CHIEDI ALL’AI: «${t}»`, `ASK AI “${t}”`), hint: ui('INVIO', 'ENTER'), tipo: 'blu',
        run: run(() => actions.ask(t, ctx)),
      }] : [];
      input.placeholder = ui('cosa vuoi che faccia l’AI?', 'What should the AI do?');
    } else if (mode === 'conferma') {
      if (question) domanda.innerHTML = `<span class="pal-etichetta">${esc(question)}</span>`;
      domanda.hidden = false;
      items = confirmItems || [];
      input.placeholder = ui('INVIO sì · ESC no', 'ENTER yes · ESC no');
    }
    active = 0; // typing or a new list: back to the first row
    draw();
  }

  function draw() {
    const grouped=mode==='comandi' && !input.value.trim();
    lista.innerHTML = items.map((it, i) => {
      const header=grouped && it.group && it.group!==items[i-1]?.group
        ? `<div class="pal-gruppo" aria-hidden="true">${esc(it.group)}</div>` : '';
      return `${header}<div class="pal-voce ${it.tipo || ''}${i === active ? ' attiva' : ''}" role="option" id="pal-r-${i}" data-i="${i}"
        aria-selected="${i === active}"><span>${esc(it.label)}</span>${it.hint ? `<kbd>${esc(it.hint)}</kbd>` : ''}</div>`;
    }).join('');
    if (!items.length) input.removeAttribute?.('aria-activedescendant');
    else input.setAttribute('aria-activedescendant','pal-r-'+active);
    if (!active) lista.scrollTop=0;
    else lista.querySelector('.attiva')?.scrollIntoView?.({block:'nearest'});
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
      input.setAttribute('aria-activedescendant','pal-r-'+i);
      for (const c of lista.querySelectorAll('.pal-voce')) {
        const on=Number(c.dataset.i)===i;
        c.classList.toggle('attiva',on);
        c.setAttribute('aria-selected',String(on));
      }
    }
  });
  lista.addEventListener('click', (e) => {
    const v = e.target.closest('.pal-voce');
    if (v) choose(Number(v.dataset.i));
  });
  el.addEventListener('click', e => {
    if (e.target === el || e.target.closest?.('.pal-close')) close();
  });
  el.addEventListener('keydown', e => {
    if (e.key === 'Escape' && e.target !== input) close();
  });

  return { open, close, isOpen, versions() { open('', 'versioni'); }, ask() { open(); pending = ''; go('chiedi'); } };
}

export default { initPalette };
