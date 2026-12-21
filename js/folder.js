// The AI writes the first arrangement. This screen only opens existing songs.
import { keyToItalian, fmtNum, escapeHtml as esc } from './model.js';
import { intro, ideas, paintCrown } from './intro.js';

const download=(primary=true)=>'<a class="king-mcp'+(primary?' pieno':'')+'" href="https://github.com/TheRealGalli/roccia-mcp" target="_blank" rel="noopener noreferrer">Scarica MCP &nbsp; ↗</a>';
export function beatRequest(idea) {
  return idea.text+' Se Roccia MCP manca, prima di scaricare crea o riusa Roccia Studio sulla Scrivania con motore, progetti, suoni-miei e .studio. Installa https://github.com/TheRealGalli/roccia-mcp dentro motore seguendo AGENTS.md. Usa Roccia MCP e guide(topic="studio"). Scegli un titolo originale, crea un progetto nella cartella condivisa con project_new e componi il primo giro. Definisci le sezioni reali in sections e personalizza i titoli e i colori della Tela in meta.roccia_scene. Verifica con arrangement_validate. Salva le parti modificabili in arrangements/v1.json, le note in compose/notes.mid e lascia il mix modificabile. Crea il render soltanto quando ti chiedo il file finale. Conserva i progetti esistenti.';
}

const MESI = ['GEN', 'FEB', 'MAR', 'APR', 'MAG', 'GIU', 'LUG', 'AGO', 'SET', 'OTT', 'NOV', 'DIC'];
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
  if (!el) return { showFolder() {}, showProjects() {}, hide() {}, isShown: () => false };
  let screen = null, browsing, request=0;
  let poll = null;
  let busy = false, demo=0, stopArt;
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
  function help() {
    const panel=document.createElement('dialog');
    panel.className='king-guide';
    panel.innerHTML=`<button data-az="close" aria-label="Chiudi">×</button>
       <span class="king-credit">ROCCIAMCP.COM &nbsp; / &nbsp; V6</span>
       <h2>DAL BEAT ALLA VOCE</h2>
       <p><b>01 · Collega Roccia MCP</b>Apri Scarica MCP e passa il link di GitHub alla tua AI compatibile con MCP. Chiedile di creare Roccia Studio sulla Scrivania e installare il motore al suo interno.</p>
       <p><b>02 · Chiedi il primo giro</b>Descrivi il beat in chat o copia uno degli esempi. L’AI sceglie un titolo, crea la cartella del brano e salva le prime note.</p>
       <p><b>03 · Apri il brano</b>Apri la stessa cartella Roccia Studio qui. Trovi la prima versione in I tuoi progetti. Cambia gli strumenti in Libreria, scolpisci il suono e registra la voce.</p>
       <a class="king-listen" href="?demo=1#cenere" target="_blank" rel="noopener">Ascolta le sei versioni di Cenere ↗</a>
       <button class="pieno" data-az="close">Ho capito</button>`;
    panel.onclose=()=>panel.remove();
    el.append(panel);
    panel.showModal();
  }
  const isShown = () => !el.hidden;
  const api = () => store.services.api;

  function stopPoll() {
    clearInterval(poll);
    poll = null;
  }

  function resume() {
    if (typeof window!=='undefined' && window.history?.pushState && !window.history.state?.studioView)
      window.history.pushState({studioView:store.state.view},'');
    hide();
  }

  function hide() {
    request++;
    el.hidden = true;
    stopArt?.();
    screen = null;
    stopPoll();
  }

  function show(name) {
    request++;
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
    const access=`${needPermission ? `<button class="pieno" data-az="permesso">Riapri ${esc(c.nome)}</button>` : ''}
      <button data-az="usa" ${disabled}>Apri cartella ↗</button>
      <button class="pieno av-entra" data-az="entra" hidden>Entra nei progetti →</button>`;
    el.innerHTML = `<div class="king">${intro(download(),`<span class="av-nome">${esc(folderLabel(c))}</span>
      <span class="av-riga" data-k="browser"><i>●</i><b>STUDIO</b><span role="status"></span></span>
      ${access}
      ${store.state.project?'<button data-az="indietro">Progetti</button>':''}`)}
      <form class="av-percorso" hidden>
        <input name="path" type="text" required spellcheck="false" placeholder="Percorso della cartella Roccia Studio" aria-label="Percorso della cartella">
        <button class="pieno" type="submit">USA</button>
      </form>
      <p class="av-nota">${unsupported?'Per accedere ai file locali usa Chrome o Edge.':'Apri la cartella Roccia Studio che condividi con l’AI. I brani restano sul tuo computer.'}</p>
      ${a?.note ? `<p class="av-nota">${esc(a.note)}</p>` : ''}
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
      await actions.setupFolder(o);
      if (screen==='cartella' && store.state.status?.browser==='ok') {
        stopPoll();
        await actions.afterFolder();
      } else renderFolderStatus();
    } catch (err) {
      if (err && err.codice !== 'annullato') actions.toast(err.message || String(err), 'errore');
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
    const list = (store.state.projects || []).filter(p=>p.versioni>0);
    const open = store.state.project;
    const c = store.state.folder || {};
    const recent=c.esiste===false ? null : list.find(p=>p.p===open?.p) || list[0];
    const cta=`${recent?`<button class="pieno" data-az="apri" data-p="${esc(recent.p)}">▶ &nbsp; Riprendi</button>`:''}${download(!recent)}`;
    const heading=`<h2>I tuoi progetti <small>${String(list.length).padStart(2,'0')}</small></h2>
      <span class="av-nome">${esc(folderLabel(c))}</span><button data-az="cartella">Cambia cartella ↗</button>`;
    el.innerHTML = `<div class="king">${intro(cta,heading)}
      ${list.length ? `<div class="av-lista">${list.map((p) => `<button class="av-brano${open && open.p === p.p ? ' aperto' : ''}" data-az="versioni" data-p="${esc(p.p)}">
          <span class="b-titolo">${esc(String(p.titolo || p.p).toUpperCase())}</span>
          <span class="b-genere">${esc(p.genere || '')}</span>
          <span class="b-bpm">${p.bpm ? `${esc(fmtNum(p.bpm))} BPM` : ''}</span>
          <span class="b-key">${esc(p.tonalita ? keyToItalian(p.tonalita) : '')}</span>
          <span class="b-v">${esc(p.versioni)} ${p.versioni === 1 ? 'VERSIONE' : 'VERSIONI'}</span>
          <span class="b-data">${esc(when(p.modificato))}</span>
        </button>`).join('')}</div>`
    : '<p class="av-vuoto">Chiedi un beat alla tua AI. Appena salva il primo giro, qui compare il titolo del brano.</p>'}
    </div>`;
    mountArt();
  }

  // Read only the chosen project's titles. Older servers expose the
  // arrangement path without a title, so use bounded parallel reads there.
  async function showVersions(path) {
    if (!path || store.state.voiceRec) return;
    const token=++request;
    const backend=api();
    try {
      const project=await backend.getProject(path);
      if (token!==request || backend!==api()) return;
      const versions=[...project.versioni].reverse();
      const fallback=project.progetto?.title || path.split('/').pop();
      let next=0;
      const titles=[];
      async function fill() {
        while (next<versions.length && token===request) {
          const i=next++, v=versions[i];
          try {
            titles[i]=v.titolo || (await backend.readJSON(v.file,path)).title || fallback;
          } catch { titles[i]=fallback; }
        }
      }
      await Promise.all(Array.from({length:Math.min(4,versions.length)},fill));
      if (token!==request || backend!==api()) return;
      const scroll=screen==='versioni' && browsing===path ? el.scrollTop : 0;
      show('versioni');
      browsing=path;
      el.innerHTML=`<section class="av-pagina av-storia">
        <header class="av-testa"><button data-az="indietro">← I tuoi progetti</button>
        ${store.state.model?'<button data-az="chiudi">Torna alla sessione ↗</button>':''}</header>
        <div><small>VERSIONI · ${versions.length}</small><h2>${esc(fallback)}</h2></div>
        <div class="av-lista">${versions.map((v,i)=>{
          const current=store.state.project?.p===path && store.state.version===v.nome;
          const ready=v.render?.mix && (v.render.report || v.nome===project.finale);
          return `<button class="av-versione" data-az="versione" data-p="${esc(path)}" data-v="${esc(v.nome)}" aria-current="${current}">
            <span>${esc(v.nome.toUpperCase())}</span><strong>${esc(titles[i])}</strong>
            <span>${current?'Aperta':i===0?'Ultima':''}</span><span>${ready?'◉ Master':''}</span><time>${esc(when(v.modificato))}</time>
          </button>`;
        }).join('')}</div></section>`;
      el.scrollTop=scroll;
    } catch (e) { if (token===request) actions.toast?.(e.message,'errore'); }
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
      case 'copia-idea': case 'esempio': {
        const text=beatRequest(ideas[demo]);
        try {
          await navigator.clipboard.writeText(text);
          actions.toast('Richiesta copiata · Incollala nella chat con l’AI.');
        } catch {
          const panel=document.createElement('dialog');
          panel.className='king-guide';
          panel.innerHTML=`<p>Copia la richiesta e incollala nella chat con l’AI.</p>
            <textarea readonly rows="8" aria-label="Richiesta per l’AI">${esc(text)}</textarea>
            <button data-az="close">Chiudi</button>`;
          panel.onclose=()=>panel.remove();
          el.append(panel);
          panel.showModal();
          panel.querySelector('textarea').select();
        }
        break;
      }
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
      case 'entra':
        stopPoll();
        await actions.afterFolder();
        break;
      case 'versioni':
        await showVersions(b.dataset.p);
        break;
      case 'versione':
        if (store.state.project?.p===b.dataset.p) {
          if (store.state.version!==b.dataset.v) await actions.openVersion(b.dataset.v);
          if (store.state.version===b.dataset.v) resume();
        } else await actions.openProject(b.dataset.p,b.dataset.v);
        break;
      case 'apri':
        if (store.state.project && store.state.project.p === b.dataset.p) resume();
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
    if (screen === 'versioni' && (keys.includes('projects') || keys.includes('project'))) showVersions(browsing);
    if (screen === 'brani' && keys.some((k) => k === 'projects' || k === 'project')) renderProjects();
    if (screen === 'cartella' && keys.some((k) => k === 'status' || k === 'folder')) renderFolderStatus();
  });

  return { showFolder, showProjects, showVersions, hide, isShown };
}

export default { initFolder };
