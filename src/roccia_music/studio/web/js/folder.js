// Roccia Studio: the full-screen #avvio screens. "La cartella" (first run: where the music lives, the BROWSER and
// AI dots), "I tuoi brani" (the projects list) and "Nuovo brano" (the form). Black, big Anton words.

import { keyToEnglish, keyToItalian, fmtNum, escapeHtml as esc } from './model.js';

const MESI = ['GEN', 'FEB', 'MAR', 'APR', 'MAG', 'GIU', 'LUG', 'AGO', 'SET', 'OTT', 'NOV', 'DIC'];
const FRASE = 'Leggi .studio/richieste.json e .studio/stato.json. Lavora sulle richieste aperte in una nuova versione del brano.';

import { intro, ideas, paintCrown } from './intro.js';

function when(epoch) {
  if (!epoch) return '';
  const d = new Date(epoch * 1000);
  const now = new Date();
  const p = (n) => String(n).padStart(2, '0');
  if (d.toDateString() === now.toDateString()) return `OGGI ${p(d.getHours())}:${p(d.getMinutes())}`;
  return `${d.getDate()} ${MESI[d.getMonth()]}${d.getFullYear() !== now.getFullYear() ? ` ${d.getFullYear()}` : ''}`;
}

function folderLabel(c) {
  if (!c) return 'Roccia Studio · ~/Desktop';
  if (c.path) {
    const path = String(c.path).replace(/^\/Users\/[^/]+/, '~').replace(/^[A-Z]:\\Users\\[^\\]+/i, '~');
    const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
    return cut > 0 ? `${path.slice(cut + 1)} · ${path.slice(0, cut)}` : path;
  }
  return c.nome ? String(c.nome) : 'Roccia Studio · ~/Desktop';
}

export function initFolder({ store, actions, el }) {
  if (!el) return { showFolder() {}, showProjects() {}, showNewProject() {}, hide() {}, isShown: () => false };
  let screen = null;
  let poll = null;
  let busy = false, demo=0, stopArt, pendingIdea=null, request=FRASE;
  function showIdea() {
    const idea=ideas[demo];
    el.querySelector('.king-count').textContent='0'+(demo+1)+' / 03  ·  '+idea.genre.toUpperCase()+'  ·  '+idea.bpm+' BPM';
    el.querySelector('[data-az=esempio]').textContent='«'+idea.text+'»';
  }
  function mountArt() {
    stopArt?.();
    stopArt=paintCrown(el.querySelector('.king-art canvas'));
    showIdea();
  }
  const repo = 'https://github.com/TheRealGalli/roccia-mcp';
  function help() {
    const panel=document.createElement('dialog');
    panel.className='king-guide';
    panel.innerHTML=`<button data-az="close" aria-label="Chiudi">×</button>
       <span class="king-credit">ROCCIAMCP.COM &nbsp; / &nbsp; V6</span>
       <h2>DAL BEAT ALLA VOCE</h2>
       <p><b>01 · Installa Roccia MCP</b>Scarica lo ZIP da GitHub e chiedi al tuo assistente di installarlo seguendo AGENTS.md. Servono circa 8 GB. <a href="${repo}/blob/main/docs/install.md" target="_blank" rel="noopener noreferrer">Guida all’installazione ↗</a></p>
       <p><b>02 · Apri Roccia Studio</b>In Chrome o Edge sul computer seleziona la cartella che contiene motore e progetti. Consenti la scrittura per salvare le modifiche e le registrazioni.</p>
       <p><b>03 · Descrivi il beat</b>In Nuovo progetto scrivi la tua idea o parti da un esempio. Copia la richiesta in Claude o ChatGPT con accesso ai file e a Roccia MCP. L’assistente crea la prima versione.</p>
       <p><b>04 · Entra nella base</b>In Tela scegli il giro. Prova gli strumenti in Libreria, modellali in Suono e registra la voce. Puoi chiedere un’altra versione in chat e confrontarle qui.</p>
       <button class="pieno" data-az="close">Ho capito</button>`;
    panel.onclose=()=>panel.remove();
    el.append(panel);
    panel.showModal();
  }
  function handoff(project,idea) {
    show('consegna');
    request='Usa Roccia MCP e guide(topic="studio"). Apri il progetto esistente '+project.p+' nella cartella condivisa. Leggi la sua richiesta in .studio/richieste.json. '+idea+' Scrivi una nuova versione in arrangements, conserva le tracce modificabili e il MIDI in compose/notes.mid. Prepara il render e aggiorna la richiesta.';
    el.innerHTML=`<div class="av-pagina av-form king-handoff">
      <span class="king-credit">ROCCIA MCP / ${esc(project.p)}</span><h1 class="av-titolo">PASSA LA PALLA.</h1>
      <p>La richiesta è salvata nella cartella. ${store.state.liveClaude?'Il monitor di Claude Code è attivo.':'Copiala in una chat con Claude o ChatGPT che abbia accesso alla cartella e a Roccia MCP.'}</p>
      <textarea readonly aria-label="Richiesta da copiare" rows="6">${esc(request)}</textarea>
      <div class="av-bottoni"><button class="pieno" data-az="copia">Copia richiesta</button><button data-az="chiudi">Entra in Tela →</button><button data-az="indietro">Progetti</button></div>
      <p>La prima versione comparirà in Tela quando l’assistente l’avrà scritta.</p></div>`;
  }

  const isShown = () => !el.hidden;
  const api = () => store.services.api;

  function stopPoll() {
    clearInterval(poll);
    poll = null;
  }

  function hide() {
    el.hidden = true;
    stopArt?.();
    screen = null;
    stopPoll();
  }

  function show(name) {
    stopArt?.();
    el.scrollTop=0;
    screen = name;
    el.hidden = false;
    el.className = `av-${name}`;
  }

  // ---------------------------------------------------------------- "La cartella"

  function showFolder() {
    show('cartella');
    const a = api();
    const server = a && a.mode === 'server';
    const c = store.state.folder || {};
    const needPermission = !server && c.configurata && !c.esiste && c.permesso === 'prompt';
    const unsupported = a && a.mode === 'cartella' && a.supported === false;
    const disabled=unsupported?'disabled':'';
    const cta=a?.portal ? `<a class="king-mcp pieno" href="${repo}/archive/refs/heads/main.zip" rel="noreferrer">Scarica Roccia MCP ↓</a>
      <a class="king-mcp" href="${repo}/blob/main/docs/install.md#fresh-studio-installation" target="_blank" rel="noopener noreferrer">Guida ↗</a>` : `${needPermission ? `<button class="pieno" data-az="permesso">Riapri ${esc(c.nome)}</button>` : ''}
      <button class="${needPermission?'':'pieno'}" data-az="usa" ${disabled}>Apri cartella ↗</button>
      <button data-az="crea" ${disabled}>+ Crea cartella</button>
      <button class="pieno av-entra" data-az="entra" hidden>Entra nei progetti →</button>`;
    el.innerHTML = `<div class="king">${intro(cta,`<span class="av-nome">${esc(folderLabel(c))}</span>
      <span class="av-riga" data-k="browser"><i>●</i><b>STUDIO</b><span role="status"></span></span>
      ${a?.portal ? `${needPermission ? `<button data-az="permesso">Riapri ${esc(c.nome)}</button>` : ''}
        <button data-az="usa" ${disabled}>Apri cartella ↗</button>` : ''}
      ${store.state.project?'<button data-az="indietro">Progetti</button>':''}`)}
      <form class="av-percorso" hidden>
        <input name="path" type="text" required spellcheck="false" placeholder="Percorso della cartella Roccia Studio" aria-label="Percorso della cartella">
        <button class="pieno" type="submit">USA</button>
      </form>
      <p class="av-nota">${unsupported?'Per accedere ai file locali usa Chrome o Edge.':a?.portal?'Dopo l’installazione apri Roccia Studio. I brani e le registrazioni restano sul tuo computer.':'Scegli la cartella che contiene motore e progetti. I brani restano sul tuo computer.'}</p>
      <p class="av-nota" role="alert">${esc(a?.note || '')}</p>
    </div>`;
    mountArt();
    const form = el.querySelector('.av-percorso');
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const path = form.path.value.trim();
      if (!path) return;
      setup({ azione: 'usa', path });
    });
    renderFolderStatus();
    stopPoll();
    poll = setInterval(async () => {
      if (screen !== 'cartella') return stopPoll();
      if (actions.refreshStatus) await actions.refreshStatus();
    }, 2000);
  }

  function renderFolderStatus() {
    if (screen !== 'cartella') return;
    const st = store.state.status || {};
    for (const r of el.querySelectorAll('.av-riga')) {
      const k = r.dataset.k;
      r.className = `av-riga ${k} ${st[k] || 'attesa'}`;
      if (k === 'browser') {
        const label = r.querySelector('span');
        const text = st.browser === 'ok' ? 'cartella aperta' : 'accesso alla cartella';
        if (label && label.textContent !== text) label.textContent = text;
      }
    }
    const nome = el.querySelector('.av-nome');
    if (nome) nome.textContent = folderLabel(store.state.folder);
    const entra = el.querySelector('.av-entra');
    if (entra) entra.hidden = st.browser !== 'ok';
  }

  async function setup(o) {
    if (busy) return;
    busy = true;
    try {
      const status = await actions.setupFolder(o);
      if (api()?.portal && status?.cartella?.esiste) {
        stopPoll();
        await actions.afterFolder();
      } else renderFolderStatus();
    } catch (err) {
      if (err?.codice === 'installazione') el.querySelector('[role=alert]').textContent = err.message;
      else if (err && err.codice !== 'annullato') actions.toast(err.message || String(err), 'errore');
    } finally {
      busy = false;
    }
  }

  // ---------------------------------------------------------------- "I tuoi brani"

  function showProjects() {
    show('brani');
    stopPoll();
    renderProjects();
  }

  function renderProjects() {
    if (screen !== 'brani') return;
    const list = store.state.projects || [];
    const open = store.state.project;
    const c = store.state.folder || {};
    const recent=open || list[0];
    const cta=`${recent?`<button class="pieno" data-az="apri" data-p="${esc(recent.p)}">▶ &nbsp; Riprendi</button>`:''}
      <button class="${recent?'':'pieno'}" data-az="nuovo">+ Nuovo progetto</button>`;
    const heading=`<h2>I tuoi progetti <small>${String(list.length).padStart(2,'0')}</small></h2>
      <span class="av-nome">${esc(folderLabel(c))}</span><button data-az="cartella">Cambia cartella ↗</button>`;
    el.innerHTML = `<div class="king">${intro(cta,heading)}
      ${list.length ? `<div class="av-lista">${list.map((p) => `<button class="av-brano${open && open.p === p.p ? ' aperto' : ''}" data-az="apri" data-p="${esc(p.p)}">
          <span class="b-titolo">${esc(String(p.titolo || p.p).toUpperCase())}</span>
          <span class="b-genere">${esc(p.genere || '')}</span>
          <span class="b-bpm">${p.bpm ? `${esc(fmtNum(p.bpm))} BPM` : ''}</span>
          <span class="b-key">${esc(p.tonalita ? keyToItalian(p.tonalita) : '')}</span>
          <span class="b-v">${p.versioni ? `${p.versioni} ${p.versioni === 1 ? 'VERSIONE' : 'VERSIONI'}` : 'VUOTO'}</span>
          <span class="b-data">${esc(when(p.modificato))}</span>
        </button>`).join('')}</div>`
    : '<p class="av-vuoto">ancora nessun brano: creane uno, oppure chiedilo all’AI</p>'}
    </div>`;
    mountArt();
  }

  // ---------------------------------------------------------------- "Nuovo brano"

  function showNewProject(example) {
    show('nuovo');
    stopPoll();
    example=example || pendingIdea; pendingIdea=null;
    el.innerHTML = `<form class="av-pagina av-form" autocomplete="off">
      <h1 class="av-titolo">NUOVO PROGETTO</h1>
      <label class="av-campo"><span class="av-etichetta">NOME</span><input name="nome" type="text" required spellcheck="false" placeholder="tempesta"></label>
      <label class="av-campo"><span class="av-etichetta">La tua idea per l’AI</span>
        <textarea name="idea" rows="3" placeholder="fammi un beat hardtekk, tema tempesta"></textarea></label>
      <div class="av-tre">
        <label class="av-campo"><span class="av-etichetta">BPM</span><input name="bpm" type="number" min="40" max="260" step="0.5" placeholder="facoltativo"></label>
        <label class="av-campo"><span class="av-etichetta">TONALITÀ</span><input name="tonalita" type="text" spellcheck="false" placeholder="la minore"></label>
        <label class="av-campo"><span class="av-etichetta">GENERE</span><input name="genere" type="text" spellcheck="false" placeholder="facoltativo"></label>
      </div>
      <fieldset class="av-inizio">
        <label><input type="radio" name="inizio" value="claude" checked><span>Chiedi la prima bozza all’AI</span></label>
        <label><input type="radio" name="inizio" value="vuoto"><span>Inizia da vuoto</span></label>
      </fieldset>

      <div class="av-bottoni"><button class="pieno" type="submit">CREA</button><button type="button" data-az="indietro">INDIETRO</button></div>
    </form>`;
    const form = el.querySelector('form');
    if (example) {
      form.bpm.value=example.bpm;
      form.genere.value=example.genre;
      form.idea.value=example.text;
    }
    form.onchange=()=>{form.idea.disabled=form.inizio.value==='vuoto';};
    form.nome.focus();
    form.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        showProjects();
      }
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy) return;
      const nome = form.nome.value.trim();
      if (!nome) return;
      const inizio = form.inizio.value;
      const genere = form.genere.value.trim() || null;
      const bpm = Number(form.bpm.value) > 0 ? Number(form.bpm.value) : null;
      const tonalita = keyToEnglish(form.tonalita.value.trim()) || null;
      let idea = inizio==='claude' ? form.idea.value.trim() : '';
      if (!idea && inizio === 'claude') {
        idea = [`un brano chiamato «${nome}»`, genere, bpm ? `${bpm} bpm` : '', form.tonalita.value.trim()].filter(Boolean).join(', ');
      }
      const btn = form.querySelector('button[type=submit]');
      busy = true;
      btn.disabled = true;
      btn.textContent = 'CREO…';
      try {
        const project=await actions.createProject({ nome, bpm, tonalita, genere, idea: idea || null, inizio });
        if (project && inizio==='claude') handoff(project,idea);
        else if (!project) { btn.disabled=false; btn.textContent='CREA'; }
      } catch (err) {
        actions.toast(`non creato: ${err.message || err}`, 'errore');
        btn.disabled = false;
        btn.textContent = 'CREA';
      } finally {
        busy = false;
      }
    });
  }

  // ---------------------------------------------------------------- clicks

  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-az]');
    if (!b || !el.contains(b) || b.disabled) return;
    switch (b.dataset.az) {
      case 'prev': case 'next':
        demo=(demo+(b.dataset.az==='next'?1:ideas.length-1))%ideas.length;
        showIdea();
        break;
      case 'come': help(); break;
      case 'close': b.closest('dialog')?.close(); break;
      case 'esempio':
        if (screen==='brani') showNewProject(ideas[demo]);
        else {
          pendingIdea=ideas[demo];
          actions.toast('Apri la cartella e scegli Nuovo progetto per usare questa idea.');
        }
        break;
      case 'crea':
        await setup({ azione: 'crea' });
        break;
      case 'usa':
        if (api() && api().mode === 'server') {
          const f = el.querySelector('.av-percorso');
          f.hidden = false;
          f.path.focus();
          f.scrollIntoView({block:'nearest'});
        } else {
          await setup({ azione: 'usa' });
        }
        break;
      case 'permesso':
        await setup({ azione: 'permesso' });
        break;
      case 'copia':
        try {
          await navigator.clipboard.writeText(request);
          b.textContent = 'COPIATO';
          setTimeout(() => {
            b.textContent = 'COPIA';
          }, 1600);
        } catch {
          el.querySelector('textarea')?.select(); actions.toast('Premi ⌘C o Ctrl+C per copiare.', 'info');
        }
        break;
      case 'entra':
        stopPoll();
        await actions.afterFolder();
        break;
      case 'nuovo':
        showNewProject();
        break;
      case 'apri':
        if (store.state.project && store.state.project.p === b.dataset.p) hide();
        else await actions.openProject(b.dataset.p);
        break;
      case 'cartella':
        actions.changeFolder();
        break;
      case 'chiudi':
        hide();
        break;
      case 'indietro':
        showProjects();
        break;
      default:
    }
  });

  store.on('change', (keys) => {
    if (screen === 'brani' && keys.some((k) => k === 'projects' || k === 'project')) renderProjects();
    if (screen === 'cartella' && keys.some((k) => k === 'status' || k === 'folder')) renderFolderStatus();
  });

  return { showFolder, showProjects, showNewProject, hide, isShown };
}

export default { initFolder };
