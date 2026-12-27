import { canCreate, downloadFolder } from './download.js';
// The AI writes the first arrangement. This screen only opens existing songs.
import { keyToItalian, fmtNum, escapeHtml as esc } from './model.js';
import { archive, github, installation, showGuide } from './portal.js';
import { intro, ideas, paintCrown, siteHeader } from './intro.js';

const download=(primary=true)=>'<a class="king-mcp'+(primary?' pieno':'')+'" data-az="scarica" href="'+archive+'" download="Roccia MCP.zip">Scarica MCP &nbsp; ↓</a>';
const setupButton='<button data-az="installa" title="Copia le istruzioni da dare all’AI per configurare il motore senza avviare un brano">Copia solo la configurazione</button>';
const repository=`<a class="king-repo" href="${github}" target="_blank" rel="noopener noreferrer">GitHub ↗</a>`;
const linked=c=>!!(c?.configurata && c.esiste);
// A browser can know the folder's name but not its full path. Never send a
// local path to the clipboard or redirect a configured workspace to Desktop.
const setupRequest=installation.replace('Usa la cartella Roccia MCP sulla Scrivania.',
  'Usa la cartella Roccia MCP già aperta o configurata, anche se in un percorso personalizzato. Al primo accesso cerca Roccia MCP sulla Scrivania.');
export function beatRequest(idea) {
  const style=idea.genre && idea.bpm ? ' Stile '+idea.genre+', '+idea.bpm+' BPM. ' : '\n\n';
  return idea.text+style+setupRequest+
    ' Scegli un titolo originale, crea subito il progetto nella cartella condivisa con project_new e componi il primo giro.'+
    ' Pubblica ogni nuova parte in studio_live con patch, tracks o hits, usando expected_revision=0 inizialmente e poi la revision restituita.'+
    ' Definisci le sezioni reali in sections e personalizza i titoli e i colori della Tela in meta.roccia_scene. Verifica con arrangement_validate.'+
    ' Usa studio_live con action="commit" per salvare le parti modificabili in arrangements/v1.json, conserva le note in compose/notes.mid e lascia il mix modificabile.'+
    ' Crea il render soltanto quando ti chiedo il file finale.'+
    ' Per il master segui AGENTS.md, verifica la versione scelta con studio_inspect e studio_diagnose, rispetta Forma e i blocchi'+
    ' e valuta suoni e plugin locali anche se assenti in anteprima, senza sostituire le sorgenti o duplicare gli effetti. Conserva i progetti esistenti.';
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
  if (!c) return 'Roccia MCP · ~/Desktop';
  if (c.path) {
    const path = String(c.path).replace(/^\/Users\/[^/]+/, '~').replace(/^[A-Z]:\\Users\\[^\\]+/i, '~');
    const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
    return cut > 0 ? `${path.slice(cut + 1)} · ${path.slice(0, cut)}` : path;
  }
  return c.nome ? String(c.nome) : 'Roccia MCP · ~/Desktop';
}

// Old clients also return arbitrary unversioned directories. Only a genuine
// project manifest or a score should offer an entry into the studio.
export function isProject(p) {
  return p.versioni>0 || !!p.live || p.schema==='roccia.project/1';
}

// Only advance on things Studio can observe. Copying is local and gives no
// evidence that an assistant has received the text or installed the engine.
function firstSteps({connected,copied,permission,unsupported}) {
  const hint = unsupported ? 'Apri Roccia MCP in Chrome o Edge sul computer.'
    : permission ? 'Conferma l’accesso per ritrovare i tuoi progetti.'
    : connected && copied ? 'Incolla la richiesta in chat. Quando l’AI crea il progetto, aprilo qui.'
    : connected ? 'Copia un’idea e incollala nella chat di un’AI con accesso ai file e al terminale.'
    : copied ? 'Incolla la richiesta nella chat di un’AI con accesso a file e terminale. Poi apri la cartella Roccia MCP.'
    : 'Scarica Roccia MCP sulla Scrivania. Se lo hai già, apri la cartella.';
  const steps=[['Cartella',connected],['Copia idea',copied],['Progetto',false]];
  const current=steps.findIndex(([,done])=>!done);
  return `<ol class="king-steps" aria-label="Primo brano">${steps.map(([name,done],i)=>
    `<li${done?' class="done"':i===current?' aria-current="step"':''}><span>${done?'✓':'0'+(i+1)}</span> ${name}</li>`
  ).join('')}</ol><span role="status">${hint}</span>`;
}

// Build the index only when the project list changes. The search stays local.
const searchText=value=>String(value).normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
const searchBox=`<div class="king-find" role="search">
  <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
    <circle cx="8" cy="8" r="6"/><path d="m13 13 5 5"/></svg>
  <input type="search" placeholder="Titolo o genere" aria-label="Cerca per titolo o genere"
    aria-description="Premi Invio per riprendere il primo risultato." autocomplete="off" spellcheck="false">
  <button type="button" aria-label="Cancella ricerca" hidden>×</button></div>`;

export function initFolder({ store, actions, el }) {
  if (!el) return { showFolder() {}, showProjects() {}, hide() {}, isShown: () => false };
  let screen = null, browsing, lastProject, request=0, query='';
  let poll = null;
  let busy = false, demo=0, stopArt, openingTour=false;
  let custom=null, ownIdea=false, manual=false, copied=null;
  const idea=()=>ownIdea ? custom : ideas[demo];
  function showIdea() {
    const current=idea();
    el.querySelector('.king-count').textContent=ownIdea ? 'La tua idea'
      : String(demo+1).padStart(2,'0')+' / '+ideas.length+'  ·  '+current.genre.toUpperCase()+'  ·  '+current.bpm+' BPM';
    el.querySelector('[data-az=esempio]').textContent='«'+current.text+'»';
    const edit=el.querySelector('[data-az=scrivi]');
    if(edit) edit.textContent=ownIdea ? 'Modifica' : custom ? 'La tua idea' : 'Scrivi la tua';
    const ready=copied===current;
    const first=el.querySelector('[data-first]');
    if(first?.dataset) {
      first.dataset.az=ready?'aggiorna':'copia-idea';
      first.textContent=ready?'Cerca il progetto ↻':ownIdea?'Copia la tua idea ↗':'Copia la prima idea ↗';
    }
    const outcome=el.querySelector('.king-outcome');
    if(outcome) outcome.textContent=!ready?'':el.querySelector('.king-start')
      ?'✓ Copiata negli appunti':'✓ Copiata · Incollala nella chat della tua AI.';
  }
  function changeIdea(direction) {
    manual=true;
    const wasCopied=copied===idea();
    if(ownIdea) ownIdea=false;
    else demo=(demo+direction+ideas.length)%ideas.length;
    showIdea();
    if(wasCopied || copied===idea()) updateSteps();
  }
  function updateSteps() {
    const guide=el.querySelector('.king-start');
    if(!guide || busy) return;
    const c=store.state.folder;
    guide.innerHTML=firstSteps({connected:linked(c),copied:copied===idea(),
      permission:c?.permesso==='prompt',unsupported:api()?.supported===false});
  }
  function mountArt() {
    stopArt?.();
    const stop=paintCrown(el.querySelector('.king-art canvas'));
    const box=el.querySelector('.king-demo');
    showIdea();
    const timer=setInterval(()=>{
      if (manual || document.hidden || el.hidden || el.scrollTop>0 || box.matches(':hover, :focus-within') ||
          el.querySelector(':is(.king-actions,.king-location,.av-lista):is(:hover,:focus-within),dialog[open]') ||
          window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      demo=(demo+1)%ideas.length;
      showIdea();
      box.animate?.([{opacity:.45,transform:'translateY(4px)'},{opacity:1,transform:'translateY(0)'}],{duration:280});
    },9000);
    stopArt=()=>{clearInterval(timer);stop();};
  }
  const isShown = () => !el.hidden;
  const api = () => store.services.api;

  function stopPoll() {
    clearInterval(poll);
    poll = null;
  }

  function resume() {
    if (!api()?.demo && typeof window!=='undefined' && window.history?.pushState && !window.history.state?.studioView)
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
    lastProject=null;
    query='';
    show('cartella');
    const a = api();
    const server = a && a.mode === 'server';
    const c = store.state.folder || {};
    const needPermission = !server && c.configurata && !c.esiste && c.permesso === 'prompt';
    const unsupported = a && a.mode === 'cartella' && a.supported === false;
    const disabled=unsupported?'disabled':'';
    const access=`<button data-az="usa" ${disabled}>Apri cartella ↗</button>`;
    const primary=needPermission
      ? `<button class="pieno" data-az="permesso" title="${esc(c.nome)}">Riapri Roccia MCP ↗</button>`
      : linked(c) ? '' : download();
    const cta=primary+access+repository;
    const help=`<div class="king-next">
      ${linked(c) ? '<span role="status">Tu e la tua AI lavorate nella stessa cartella. Puoi cambiarla o tornare ai progetti.</span>'
        : `<div class="king-start">${firstSteps({connected:false,copied:copied===idea(),permission:needPermission,unsupported})}</div>`}
      ${!linked(c) && !needPermission ? setupButton : ''}
      ${canCreate() && !linked(c) && !needPermission ? '<a href="'+archive+'" download="Roccia MCP.zip">Scarica ZIP</a>' : ''}</div>`;
    el.innerHTML = `${siteHeader}<div class="king">${intro(cta,`<span class="av-nome">${esc(folderLabel(c))}</span>
      <span class="av-riga" data-k="browser"><i>●</i><b>ROCCIA MCP</b><span role="status"></span></span>
      <button class="pieno av-entra" data-az="entra" hidden>Entra nei progetti →</button>
      ${store.state.project && !linked(c)?'<button data-az="indietro">Progetti</button>':''}`,help)}
      <form class="av-percorso" hidden>
        <input name="path" type="text" required spellcheck="false" placeholder="Percorso della cartella Roccia MCP" aria-label="Percorso della cartella">
        <button class="pieno" type="submit">USA</button>
      </form>
      <p class="av-nota">I brani e le registrazioni restano sul tuo computer.</p>
      <p class="av-nota arancio" role="alert">${esc(a?.note || '')}</p>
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
        const text = st.browser === 'ok' ? 'cartella aperta'
          : api()?.supported===false ? 'browser non supportato'
          : store.state.folder?.permesso==='prompt' ? 'accesso da confermare' : 'cartella da aprire';
        if (label && label.textContent !== text) label.textContent = text;
      }
    }
    const nome = el.querySelector('.av-nome');
    if (nome) nome.textContent = folderLabel(store.state.folder);
    const open=el.querySelector('[data-az="usa"]');
    open?.classList.toggle('av-collega',!open.disabled && !el.querySelector('[data-az="permesso"]'));
    const zip = el.querySelector('[data-az="scarica"]');
    if (zip) zip.hidden = linked(store.state.folder);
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
      if (err?.codice === 'installazione' && screen==='cartella') {
        const alert=el.querySelector('[role=alert]');
        alert.textContent=err.message;
        alert.scrollIntoView({block:'nearest'});
      } else if (err && err.codice !== 'annullato') actions.toast(err.message || String(err), 'errore');
    } finally {
      busy = false;
    }
  }

  // ---------------------------------------------------------------- "I tuoi brani"

  function showProjects(path=store.state.project?.p ?? lastProject) {
    lastProject=path;
    show('brani');
    stopPoll();
    renderProjects();
  }

  async function reopen(path) {
    if (store.state.project?.p===path) resume();
    else await actions.openProject(path);
  }

  function bindSearch(list,previous) {
    const field=el.querySelector('.king-find input');
    if(!field?.addEventListener) return;
    const clear=el.querySelector('.king-find button');
    const count=el.querySelector('.king-location h2 small');
    const note=el.querySelector('.king-results');
    const rows=el.querySelectorAll('.av-brano');
    const names=list.map(p=>searchText((p.titolo || p.p)+' '+(p.genere || '')));
    let first;
    function filter() {
      query=field.value;
      const terms=searchText(query).trim().split(/\s+/).filter(Boolean);
      let total=0;
      first=null;
      rows.forEach((row,i)=>{
        row.hidden=!terms.every(t=>names[i].includes(t));
        if(row.hidden) return;
        first??=list[i];
        total++;
      });
      clear.hidden=!query;
      count.textContent=terms.length ? total+'/'+list.length : String(list.length).padStart(2,'0');
      note.hidden=!terms.length;
      note.textContent=!first?'Nessun risultato. Prova un altro titolo o genere.'
        :'Invio per riprendere «'+(first.titolo || first.p)+'»';
    }
    function search() {
      filter();
      // When the search bar is pinned, Enter must target a visible first row.
      if(el.scrollTop>0) {
        const top=el.querySelector('.av-lista').getBoundingClientRect().top;
        const edge=el.querySelector('.king-location').getBoundingClientRect().bottom;
        if(top<edge) el.scrollTop+=top-edge;
      }
    }
    function reset() {
      field.value='';
      search();
      field.focus();
    }
    field.value=query;
    filter();
    field.addEventListener('input',search);
    clear.addEventListener('click',reset);
    field.addEventListener('keydown',async event=>{
      if(event.isComposing || event.repeat) return;
      if(event.key==='Escape') {
        event.preventDefault();
        reset();
      } else if(event.key==='Enter' && first && query.trim()) {
        event.preventDefault();
        await reopen(first.p);
      }
    });
    if(previous) {
      field.focus({preventScroll:true});
      field.setSelectionRange(...previous);
    }
  }

  function renderProjects() {
    if (screen !== 'brani') return;
    // The local watcher can announce a new score while a draft is being
    // written. Coalesce updates and render the latest list after the dialog.
    const dialog=el.querySelector('dialog[open]');
    if (dialog?.open) {
      dialog.addEventListener('close',renderProjects,{once:true});
      return;
    }
    const list = (store.state.projects || []).filter(isProject);
    const open = store.state.project;
    const c = store.state.folder || {};
    const recent=c.esiste===false ? null : list.find(p=>p.p===(open?.p ?? lastProject)) || list[0];
    const tour=!!api()?.demo;
    const name=recent && !tour ? esc(recent.titolo || recent.p) : '';
    const resumeButton=recent?`<button class="pieno" data-az="apri" data-p="${esc(recent.p)}">▶ &nbsp; Riprendi${name?'<span title="'+name+'">'+name+'</span>':''}</button>`:'';
    if (!list.length) query='';
    const searchable=!tour && (list.length>=4 || !!query);
    const previous=searchable && el.querySelector('.king-find input');
    const selection=previous?.matches?.(':focus') ? [previous.selectionStart,previous.selectionEnd] : null;
    const scroll=el.scrollTop;
    const cta=linked(c)
      ? (resumeButton || `<button class="pieno" data-az="copia-idea"${tour?'':' data-first'}>Copia la prima idea ↗</button>`)+repository
      : resumeButton+download(!recent)+repository;
    const heading=`<h2>I tuoi progetti <small>${String(list.length).padStart(2,'0')}</small></h2>
      ${searchable ? searchBox : ''}
      <span class="av-nome" title="${esc(folderLabel(c))}">${esc(folderLabel(c))}</span><button data-az="cartella">Cambia cartella ↗</button>
      ${searchable ? '<span role="status" class="king-results" hidden></span>' : ''}`;
    const firstUse=linked(c) && !recent && !tour
      ? `<div class="king-next"><div class="king-start">${firstSteps({connected:true,copied:copied===idea()})}</div>
          ${setupButton}</div>` : '';
    el.innerHTML = `${siteHeader}<div class="king${recent && !tour?' king-recent':''}">${intro(cta,heading,firstUse,{tour,recent})}
      ${list.length ? `<div class="av-lista">${list.map((p) => `<button class="av-brano${open && open.p === p.p ? ' aperto' : ''}" data-az="${p.live || !p.versioni ? 'segui' : 'versioni'}" data-p="${esc(p.p)}">
          <span class="b-titolo">${esc(String(p.titolo || p.p).toUpperCase())}</span>
          <span class="b-genere">${esc(p.genere || '')}</span>
          <span class="b-bpm">${p.bpm ? `${esc(fmtNum(p.bpm))} BPM` : ''}</span>
          <span class="b-key">${esc(p.tonalita ? keyToItalian(p.tonalita) : '')}</span>
          <span class="b-v"${p.live && !tour?' data-live':''}>${p.live?'● LIVE AI':!p.versioni?'IN ATTESA':esc(p.versioni)+(p.versioni===1?' VERSIONE':' VERSIONI')}</span>
          <span class="b-data">${esc(when(p.modificato))}</span>
        </button>`).join('')}</div>`
    : tour ? '<p class="av-vuoto">Chiedi un beat alla tua AI. Appena crea il progetto puoi aprirlo e seguire il lavoro sulla Tela.</p>'
    : '<div class="av-vuoto"><span role="status">Qui apparirà il tuo primo progetto. Aprilo per seguire le note in diretta.</span><button data-az="aggiorna">Aggiorna elenco ↻</button></div>'}
    </div>`;
    if(searchable) bindSearch(list,selection);
    mountArt();
    el.scrollTop=scroll;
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
        <div class="av-lista">
          ${project.live ? `<button class="av-versione" data-az="segui" data-p="${esc(path)}" aria-current="${store.state.project?.p===path && store.state.version==='live'}">
            <span>LIVE</span><strong>Segui il lavoro dell’AI</strong><span>Bozza</span><span>Ascolto</span><time>${esc(when(project.live.modificato))}</time>
          </button>` : ''}
          ${versions.map((v,i)=>{
          const current=store.state.project?.p===path && store.state.version===v.nome;
          const ready=v.render?.mix && (v.render.report || v.nome===project.finale);
          const protectedRow=[project.finale,project.base].includes(v.nome);
          const why=versions.length===1?'Unica versione':protectedRow?'Versione protetta':
            !/^v[0-9]+$/.test(v.nome)?'Versione non numerata':'';
          const label=why || 'Sposta '+v.nome.toUpperCase()+' nel cestino';
          return `<div class="av-riga-versione"><button class="av-versione" data-az="versione" data-p="${esc(path)}" data-v="${esc(v.nome)}" aria-current="${current}">
            <span>${esc(v.nome.toUpperCase())}</span><strong>${esc(titles[i])}</strong>
            <span>${current?'Aperta':i===0?'Ultima':''}</span><span>${ready?'◉ Master':''}</span><time>${esc(when(v.modificato))}</time>
          </button>
          <button type="button" class="av-trash" data-bin="${i}" title="${label}" aria-label="${label}" ${why?'disabled':''}>
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor"
                 stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
              <path d="M3 6h18M9 6V3h6v3m-10 0 1.4 15h11.2L19 6M10 10v7m4-7v7"/>
            </svg>
          </button></div>`;
        }).join('')}</div>
        ${project.cestino?.length?`<details class="av-bin"><summary>Cestino · ${project.cestino.length}</summary>
          ${project.cestino.map(n=>`<button type="button" data-restore="${esc(n)}">↶ Ripristina ${esc(n.toUpperCase())}</button>`).join('')}
        </details>`:''}</section>`;
      for (const button of el.querySelectorAll('[data-bin],[data-restore]')) button.onclick=async()=>{
        if (busy || backend!==api()) return;
        const restore=!!button.dataset.restore;
        const row=restore?{nome:button.dataset.restore}:versions[Number(button.dataset.bin)];
        if (!restore && !window.confirm('Spostare '+row.nome.toUpperCase()+' · '+titles[button.dataset.bin]+
          ' nel cestino? Potrai ripristinarla qui. Le registrazioni e i master restano sul disco.')) return;
        busy=true;
        button.disabled=true;
        try { await actions.moveVersion(path,row,restore); }
        catch (error) { actions.toast?.(error.message,'errore'); }
        finally {
          busy=false;
          if (screen==='versioni' && browsing===path && backend===api()) await showVersions(path);
        }
      };
      el.scrollTop=scroll;
    } catch (e) { if (token===request) actions.toast?.(e.message,'errore'); }
  }

  // Keep the draft in this view's memory. It never goes to a service.
  function writeIdea() {
    manual=true;
    const panel=document.createElement('dialog');
    panel.className='king-guide king-writer';
    panel.setAttribute('aria-labelledby','king-idea-title');
    panel.innerHTML=`<button data-az="close" aria-label="Chiudi">×</button>
      <span class="king-credit">Primo giro</span>
      <h2 id="king-idea-title">La tua idea</h2>
      <label for="king-idea">Descrivi il suono, gli strumenti e il ritmo che hai in mente.</label>
      <textarea id="king-idea" rows="4" maxlength="1600"></textarea>
      <button data-fill>Usa l’esempio</button>
      <details><summary>Testo completo da incollare</summary>
        <pre></pre></details>
      <p>Alle tue parole aggiungiamo le istruzioni per configurare Roccia MCP e creare un progetto modificabile.</p>
      <button class="pieno" data-apply>Copia per l’AI</button>`;
    const field=panel.querySelector('textarea');
    const apply=panel.querySelector('[data-apply]');
    const preview=panel.querySelector('pre');
    field.placeholder=ideas[demo].text;
    field.value=custom?.text || '';
    const validate=()=>{
      const text=field.value.trim();
      apply.disabled=!text;
      preview.textContent=text ? beatRequest({text}) : 'Scrivi la tua idea per leggere la richiesta.';
    };
    panel.querySelector('[data-fill]').onclick=()=>{
      field.value=ideas[demo].text;
      validate();
      field.focus();
    };
    field.oninput=validate;
    apply.onclick=()=>{
      if(!field.value.trim()) return;
      custom={text:field.value.trim()};
      ownIdea=true;
      showIdea();
      updateSteps();
      panel.close();
      copyRequest(custom);
    };
    validate();
    panel.onclose=()=>panel.remove();
    el.append(panel);
    panel.showModal();
    field.focus();
  }

  async function copyRequest(current) {
    const text=current ? beatRequest(current) : setupRequest;
    const token=request;
    if(current) manual=true;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      if(token!==request || el.hidden) return;
      const panel=document.createElement('dialog');
      panel.className='king-guide';
      panel.setAttribute('aria-label','Richiesta per l’AI');
      panel.innerHTML=`<p>Copia la richiesta e incollala nella chat con l’AI.</p>
        <textarea readonly rows="8" aria-label="Richiesta per l’AI"></textarea>
        <button data-az="close">Chiudi</button>`;
      panel.querySelector('textarea').value=text;
      panel.onclose=()=>panel.remove();
      el.append(panel);
      panel.showModal();
      panel.querySelector('textarea').select();
      return;
    }
    if(token!==request || el.hidden) return;
    copied=current;
    showIdea();
    updateSteps();
    if(!current) {
      const hint=el.querySelector('.king-start [role=status]');
      if(hint && !busy) hint.textContent='Istruzioni copiate. Incollale nella chat della tua AI per configurare il motore. Poi copia l’idea.';
      else actions.toast?.('Istruzioni copiate · Incollale nella chat della tua AI.');
    }
    else if(!el.querySelector('.king-outcome')) actions.toast?.('Richiesta copiata · Incollala nella chat con l’AI.');
  }

  // ---------------------------------------------------------------- clicks

  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-az]');
    if (!b || !el.contains(b) || b.disabled) return;
    switch (b.dataset.az) {
      case 'come': showGuide(el); break;
      case 'demo': {
        if (openingTour || busy || api()?.demo || store.state.voiceRec) return;
        openingTour=true;
        b.setAttribute('aria-busy','true');
        const token=request;
        try {
          const { openDemo }=await import('./demo-host.js');
          if (token===request && !el.hidden && !el.inert) {
            if (store.state.playing) store.services.audio?.stop?.();
            await openDemo();
          }
        } catch (error) {
          actions.toast('Demo non disponibile. '+(error.message || 'Riprova.'), 'errore');
        } finally {
          b.removeAttribute('aria-busy');
          openingTour=false;
        }
        break;
      }
      case 'scarica': {
        if (screen!=='cartella') break;
        const help=el.querySelector('.king-next [role="status"]');
        if(!help) break;
        if(!canCreate() || !api()?.portal) {
          help.textContent='Estrai lo ZIP sulla Scrivania. Apri la cartella Roccia MCP e copia le istruzioni per la tua AI.';
          break;
        }
        e.preventDefault();
        if(busy) break;
        busy=true;
        const update=text=>{help.textContent=text;};
        const open=el.querySelector('[data-az="usa"]');
        if(open) open.disabled=true;
        b.setAttribute('aria-busy','true');
        try {
          const directory=await downloadFolder(update);
          await actions.setupFolder({azione:'pacchetto',directory});
          await actions.afterFolder();
        } catch(error) {
          update(error.name==='AbortError' ? 'Download annullato. Riprova o scegli Scarica ZIP.' :
            error.name==='Error' ? error.message :
            'Scrittura non consentita. Scarica lo ZIP ed estrai Roccia MCP sulla Scrivania.');
        } finally {
          if(open) open.disabled=false;
          b.removeAttribute('aria-busy');
          busy=false;
        }
        break;
      }
      case 'close': b.closest('dialog')?.close(); break;
      case 'precedente': changeIdea(-1); break;
      case 'successiva': changeIdea(1); break;
      case 'scrivi': writeIdea(); break;
      case 'installa': await copyRequest(null); break;
      case 'copia-idea': case 'esempio': await copyRequest(idea()); break;
      case 'aggiorna': {
        if(busy) return;
        busy=true;
        b.disabled=true;
        try {
          await actions.refreshAI();
          if(el.contains(b)) {
            const status=el.querySelector(b.hasAttribute('data-first')?'.king-start [role=status]':'.av-vuoto [role=status]');
            if(status) status.textContent='Nessun progetto visibile. Verifica che la tua AI stia lavorando in questa cartella.';
          }
        } catch {actions.toast('Non riesco ad aggiornare i progetti. Controlla l’accesso alla cartella.','errore');}
        finally {busy=false;b.disabled=false;}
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
      case 'segui':
        if (store.state.project?.p===b.dataset.p && store.state.version==='live') resume();
        else await actions.openProject(b.dataset.p);
        break;
      case 'apri':
        await reopen(b.dataset.p);
        break;
      case 'cartella':
        actions.changeFolder();
        break;
      case 'chiudi':
        hide();
        break;
      case 'indietro':
        actions.showProjects();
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
