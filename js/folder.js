import {reviewHome} from './review-home.js?v=318e87d9ee309f';
import { t } from './lingua.js';
import { binIcon, bindProjectRows, projectRow, trashable } from './progetti-ui.js';
import { groupsFor, binRows, revisionLabel, showRevisions } from './varianti.js';
import { canCreate, downloadFolder } from './download.js';
// The AI writes the first arrangement. This screen only opens existing songs.
import { keyToItalian, keyToEnglish, fmtNum, escapeHtml as esc } from './model.js';
import { archive, github, modules, installation, showGuide, soundSelection } from './portal.js?v=318e87d9ee309f';
import { intro, ideas, paintCrown, siteHeader } from './intro.js?v=318e87d9ee309f';

const download=`<a class="king-mcp" data-az="scarica" href="${archive}" download="Roccia MCP.zip">${t('Scarica MCP ↓','Download MCP ↓')}</a>`;
const repository=`<a class="king-repo" href="${github}" target="_blank" rel="noopener noreferrer" title="${t('Codice di Roccia MCP','Roccia MCP source code')}">MCP ↗</a>`;
const linked=c=>!!(c?.configurata && c.esiste);
// A browser can know the folder's name but not its full path. Never send a
// local path to the clipboard or redirect a configured workspace to Desktop.
const setupRequest=installation;
export function beatRequest(idea) {
  const style=idea.genre && idea.bpm ? t(' Stile ',' Style · ')+idea.genre+', '+idea.bpm+' BPM. ' : '\n\n';
  return idea.text+style+setupRequest+' '+soundSelection+t(
    ' Verifica il brano con guide(topic="studio"). Solo per un brano nuovo scegli un titolo e usa project_new una volta. Per le varianti mantieni lo stesso project_dir.'+
    ' Controlla studio_live con action="status". Per una nuova bozza usa expected_revision=0 e la base scelta se esiste. Riprendi solo la bozza pertinente. Usa poi la revision restituita.'+
    ' Definisci le sezioni reali in sections e personalizza i titoli e i colori della Tela in meta.roccia_scene. Verifica con arrangement_validate.'+
    ' Imposta patch.title e salva con studio_live e action="commit". Verifica la versione restituita, da arrangements/v1.json in avanti. Conserva compose/notes.mid e il mix modificabile.'+
    ' Crea il render soltanto quando ti chiedo il file finale.'+
    ' Per il master segui AGENTS.md, verifica la versione scelta con studio_inspect e studio_diagnose, rispetta Forma e i blocchi'+
    ' e valuta suoni e plugin locali anche se assenti in anteprima, senza sostituire le sorgenti o duplicare gli effetti. Conserva i progetti esistenti.',
    ' Check the song with guide(topic="studio"). Only for a new song, choose a title and call project_new once. Keep the same project_dir for variants.'+
    ' Check studio_live with action="status". For a fresh draft use expected_revision=0 and the chosen base if available. Resume only a matching draft. Use the returned revision on each write.'+
    ' Map the actual form in sections. Set Canvas titles and colors in meta.roccia_scene. Check with arrangement_validate.'+
    ' Set patch.title and save with studio_live and action="commit". Verify the returned version starting with arrangements/v1.json. Keep compose/notes.mid and the editable mix.'+
    ' Render only when I ask for the final file.'+
    ' For mastering, follow AGENTS.md. Check the chosen version with studio_inspect and studio_diagnose, respect Shape and locks, and evaluate local sounds and plugins even when absent from the preview. Keep the sources, avoid duplicate effects and preserve existing projects.');
}

const MESI = t(['GEN', 'FEB', 'MAR', 'APR', 'MAG', 'GIU', 'LUG', 'AGO', 'SET', 'OTT', 'NOV', 'DIC'],
  ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']);
function when(epoch) {
  if (!epoch) return '';
  const d = new Date(epoch * 1000);
  const now = new Date();
  const p = (n) => String(n).padStart(2, '0');
  if (d.toDateString() === now.toDateString()) return `${t('OGGI','TODAY')} ${p(d.getHours())}:${p(d.getMinutes())}`;
  return `${d.getDate()} ${MESI[d.getMonth()]}${d.getFullYear() !== now.getFullYear() ? ` ${d.getFullYear()}` : ''}`;
}

function folderLabel(c) {
  if (!c) return 'Roccia MCP · ~/Desktop';
  if (c.path) {
    const path = String(c.path).replace(/^\/Users\/[^/]+/, '~').replace(/^[A-Z]:\\Users\\[^\\]+/i, '~');
    const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
    return cut > 0 ? `${path.slice(cut + 1)} · ${path.slice(0, cut)}` : path;
  }
  return c.workspaceName || c.nome ? String(c.workspaceName || c.nome) : 'Roccia MCP · ~/Desktop';
}

// Old clients also return arbitrary unversioned directories. Only a genuine
// project manifest or a score should offer an entry into the studio.
export function isProject(p) {
  return p.versioni>0 || !!p.live || p.schema==='roccia.project/1';
}

// Build the index only when the project list changes. The search stays local.
const searchText=value=>String(value).normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
const searchBox=`<div class="king-find" role="search">
  <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
    <circle cx="8" cy="8" r="6"/><path d="m13 13 5 5"/></svg>
  <input type="search" placeholder="${t('Titolo o genere','Title or genre')}" aria-label="${t('Cerca per titolo o genere','Search by title or genre')}"
    aria-description="${t('Premi Invio per riprendere il primo risultato.','Press Enter to resume the first result.')}" autocomplete="off" spellcheck="false">
  <button type="button" aria-label="${t('Cancella ricerca','Clear search')}" hidden>×</button></div>`;

export function initFolder({ store, actions, el }) {
  if (!el) return { showFolder() {}, showProjects() {}, hide() {}, isShown: () => false };
  let screen = null, browsing, lastProject, request=0, query='';
  let poll = null;
  let busy = false, demo=0, stopArt, openingTour=false;
  let manual=false;
  function showIdea() {
    const current=ideas[demo];
    el.querySelector('.king-count').textContent=String(demo+1).padStart(2,'0')+' / '+ideas.length+'  ·  '+current.genre.toUpperCase()+'  ·  '+current.bpm+' BPM';
    el.querySelector('[data-az=esempio]').textContent=t('«','“')+current.text+t('»','”');
  }
  function changeIdea(direction) {
    manual=true;
    demo=(demo+direction+ideas.length)%ideas.length;
    showIdea();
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

  const review=reviewHome({el,api,openAudio:async (link,close)=>{
    const path='progetti/'+link.project;
    if(!store.state.projects.some(p=>p.p===path))throw Error('Missing');
    const project=await api().getProject(path);
    if(!project.versioni.some(v=>v.nome===link.version))throw Error('Missing');
    close();
    if(store.state.project?.p===path){
      if(store.state.version!==link.version)await actions.openVersion(link.version);
      if(store.state.version===link.version)resume();
    }else await actions.openProject(path,link.version);
  },redraw:()=>renderProjects(),active:()=>screen==='brani'&&!el.hidden});
  function stopPoll() {
    clearInterval(poll);
    poll = null;
  }

  function resume() {
    api()?.watchProject?.(store.state.project?.p ?? null);
    if (!api()?.demo && typeof window!=='undefined' && window.history?.pushState && !window.history.state?.studioView)
      window.history.pushState({studioView:store.state.view},'');
    hide();
    actions.offerDraft?.();
  }

  function hide() {
    review.stop();
    request++;
    el.hidden = true;
    stopArt?.();
    screen = null;
    stopPoll();
  }

  function show(name) {
    if(name!=='brani'&&name!=='versioni') review.stop();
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
    renderEntry();
    stopPoll();
    poll = setInterval(async () => {
      if (screen !== 'cartella') return stopPoll();
      if (actions.refreshStatus) await actions.refreshStatus();
    }, 2000);
  }

  // The same picker stays available before connection and in an empty workspace.
  // Leave the project watcher active on the latter screen.
  function voiceButton() {
    return !api()?.demo && !api()?.visionOnly && actions.recordIdea
      ? `<button class="punto-rec" data-az="voce">${t('Registra','Record')}</button>` : '';
  }

  function renderEntry() {
    const a=api(), c=store.state.folder || {};
    const connected=linked(c);
    const unsupported=a?.mode==='cartella' && a.supported===false;
    const access=`<button class="pieno" data-az="usa" ${unsupported?'disabled':''}>${t('Apri cartella ↗','Open folder ↗')}</button>`;
    // A remembered name without access is still the same first visit.
    const cta=access+(connected?repository:download);
    const canReturn=connected && screen==='cartella' && store.state.projects?.some(isProject);
    const info=unsupported?t('Apri Roccia MCP in Chrome o Edge per collegare la cartella.','Open Roccia MCP in Chrome or Edge to connect your folder.')
      : connected?`<span class="king-linked" title="${esc(folderLabel(c))}">${t('Cartella collegata','Folder connected')}</span>`:'';
    const help=`${connected?'':`<div class="king-modules">
      <a href="${modules}" target="_blank" rel="noopener noreferrer">Audio + Vision ↗</a>
      <span>${t('Roccia Audio incluso · Roccia Vision scaricabile a parte','Roccia Audio included · Download Roccia Vision separately')}</span>
    </div>`}
    <div class="king-next">
      ${canReturn?`<button data-az="entra">${t('Torna ai progetti →','Back to projects →')}</button>`:''}
      ${''}
      <span role="status">${info}</span>
      ${canCreate() && !connected ? `<a class="king-zip" href="${archive}" download="Roccia MCP.zip" hidden>${t('Scarica ZIP','Download ZIP')}</a>` : ''}
      <span role="alert" class="arancio">${esc(a?.note || '')}</span>
    </div>
      <form class="av-percorso" hidden>
        <input name="path" type="text" required spellcheck="false" placeholder="${t('Percorso della cartella Roccia MCP','Roccia MCP folder path')}" aria-label="${t('Percorso della cartella','Folder path')}">
        <button class="pieno" type="submit">${t('USA','USE')}</button>
      </form>`;
    el.innerHTML = `${siteHeader}<div class="king king-entry">${intro(cta,'',help)}
    </div>`;
    mountArt();
    const form = el.querySelector('.av-percorso');
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const path = form.path.value.trim();
      if (!path) return;
      setup({ azione: 'usa', path });
    });
  }

  async function setup(o) {
    if (busy) return;
    busy = true;
    try {
      await actions.setupFolder(o);
      if ((screen==='cartella' || screen==='brani') && store.state.status?.browser==='ok') {
        stopPoll();
        await actions.afterFolder();
      }
    } catch (err) {
      if (err?.codice === 'installazione' && el.querySelector('.king-next [role=alert]')) {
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
    const names=list.map(p=>searchText((p.titolo || p.p)+' '+(p.genere || '')+' '+(p.search||'')));
    review.onfilter=filter;
    let first;
    function filter() {
      query=field.value;
      const terms=searchText(query).trim().split(/\s+/).filter(Boolean);
      let total=0;
      first=null;
      rows.forEach((row,i)=>{
        const wrapper=row.closest('.av-progetto') || row;
        wrapper.hidden=!review.accepts(list[i])||!terms.every(t=>names[i].includes(t));
        if(wrapper.hidden) return;
        first??=list[i];
        total++;
      });
      clear.hidden=!query;
      count.textContent=terms.length||review.filtered() ? total+'/'+list.length : String(list.length).padStart(2,'0');
      note.hidden=!terms.length && (total>0||!list.length);
      note.textContent=!first?t('Nessun risultato. Prova un altro titolo o genere.','No matches. Try another title or genre.')
        :t('Invio per riprendere «','Press Enter to resume “')+(first.titolo || first.p)+t('»','”');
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
        if(first.visual) review.open(first.p);else await reopen(first.p);
      }
    });
    if(previous) {
      field.focus({preventScroll:true});
      field.setSelectionRange(...previous);
    }
  }

  function renderProjects() {
    if (screen !== 'brani') return;
    // Keep an open guide or clipboard fallback intact while the watcher refreshes.
    const dialog=el.querySelector('dialog[open]');
    if (dialog?.open) {
      dialog.addEventListener('close',renderProjects,{once:true});
      return;
    }
    const c = store.state.folder;
    const music = linked(c) && !api()?.visionOnly ? (store.state.projects || []).filter(isProject) : [];
    const archived=linked(c)&&api()?.restoreProject&&!api().visionOnly&&!api().demo ? store.state.archivedProjects || [] : [];
    const visual=review.start();
    const unified=!!(visual.workspace||api()?.visionOnly);
    const list=unified?[...music,...visual.projects].sort((a,b)=>(b.visual?.updated/1000||b.modificato||0)-(a.visual?.updated/1000||a.modificato||0)):music;
    if (!list.length && !unified) {
      query='';
      el.scrollTop=0;
      renderEntry();
      return;
    }
    const open = store.state.project;
    const recent=list.find(p=>p.p===(open?.p ?? lastProject)) || list[0];
    const tour=!!api()?.demo;
    const name=!tour && recent ? esc(recent.titolo || recent.p) : '';
    const resumeButton=!recent?`<button class="pieno" data-az="cartella">${t('Cambia cartella','Switch folder')} ↗</button>`:`<button class="pieno" data-az="${recent.visual?'review':'apri'}" data-p="${esc(recent.p)}">▶ &nbsp; ${t('Riprendi','Resume')}${name?'<span title="'+name+'">'+name+'</span>':''}</button>`;
    const searchable=!tour && (unified || list.length>=4 || !!query);
    const previous=searchable && el.querySelector('.king-find input');
    const selection=previous?.matches?.(':focus') ? [previous.selectionStart,previous.selectionEnd] : null;
    const scroll=el.scrollTop;
    const cta=resumeButton+repository;
    const heading=`<h2>${t('I tuoi progetti','Your projects')} <small>${String(list.length).padStart(2,'0')}</small></h2>
      ${searchable ? searchBox : ''}
      <span class="av-nome" title="${esc(folderLabel(c))}">${esc(folderLabel(c))}</span><button data-az="cartella">${t('Cambia cartella ↗','Switch folder ↗')}</button>
      ${searchable ? '<span role="status" class="king-results" hidden></span>' : ''}`;
    el.innerHTML = `${siteHeader}<div class="king${tour?' king-tour':' king-recent'}">${intro(cta,heading,'',{tour,recent,unified})}
      ${unified ? review.bar(list) : ''}
      <div class="av-lista">${list.map((p) => {
        if(p.visual) return review.row(p,when);
        const button=`<button class="av-brano${open && open.p === p.p ? ' aperto' : ''}" data-az="${p.live || !p.versioni ? 'segui' : 'versioni'}" data-p="${esc(p.p)}">
          <span class="b-titolo">${esc(String(p.titolo || p.p).toUpperCase())}</span>
          <span class="b-genere">${esc(p.genere || '')}</span>
          <span class="b-bpm">${p.bpm ? `${esc(fmtNum(p.bpm))} BPM` : ''}</span>
          <span class="b-key">${esc(p.tonalita ? t(keyToItalian(p.tonalita),keyToEnglish(p.tonalita) || p.tonalita) : '')}</span>
          <span class="b-v"${p.live && !tour?' data-live':''}>${p.live?'● LIVE AI':!p.versioni?t('IN ATTESA','PENDING'):esc(p.versioni)+(p.versioni===1?t(' VERSIONE',' VERSION'):t(' VERSIONI',' VERSIONS'))}</span>
          <span class="b-data">${esc(when(p.modificato))}</span>
        </button>`;
        return trashable(api(),p) ? projectRow(button,esc(p.titolo||p.p),esc(p.p)) : button;
      }).join('')}</div>
      ${archived.length?`<details class="av-bin" data-audio-archive>
        <summary>${t('Audio archiviati','Archived audio')} · ${archived.length}</summary>
        ${archived.map(p=>`<button type="button" data-az="ripristina-progetto" data-p="${esc(p.p)}" title="${esc(p.p)}">↶ ${t('Ripristina ', 'Restore ')}${esc(p.titolo||p.p)} · ${p.versioni} ${t(p.versioni===1?'versione':'versioni',p.versioni===1?'version':'versions')}</button>`).join('')}
      </details>`:''}
    </div>`;
    bindProjectRows(el.querySelector('.av-lista'));
    if(unified) review.bind(list);
    if(searchable) bindSearch(list,selection);
    mountArt();
    el.scrollTop=scroll;
  }

  // The song owns its heading. Version titles, paths and the working score stay untouched.
  let editingProject;
  function editProjectTitle(button, path, previous, backend) {
    if (editingProject?.isConnected || busy || store.state.voiceRec || backend!==api()) return;
    ++request; // Ignore an older in-flight refresh while typing.
    const field=document.createElement('input');
    editingProject=field;
    field.className='av-project-name';
    field.setAttribute('aria-label',t('Titolo del progetto','Project title'));
    field.maxLength=120;
    field.value=previous ?? button.textContent;
    let closed=false;
    async function close(save) {
      if (closed) return;
      closed=true;
      const title=field.value.trim();
      field.replaceWith(button);
      editingProject=null;
      if (!save || !title || title===previous || backend!==api()) return;
      button.disabled=true;
      try {
        const updated=await backend.renameProject(path,title,previous);
        if (backend!==api()) return;
        const {project,projects}=store.state;
        const patch={projects:projects.map(p=>p.p===path?{...p,titolo:updated.title}:p)};
        if (project?.p===path) patch.project={...project,progetto:updated};
        button.textContent=updated.title;
        store.set(patch);
      } catch (error) {
        actions.toast?.(error.message,'errore');
        if (screen==='versioni' && browsing===path && backend===api()) showVersions(path);
      } finally { button.disabled=false; }
    }
    field.addEventListener('keydown',e=>{
      e.stopPropagation();
      if (e.isComposing || !['Enter','Escape'].includes(e.key)) return;
      e.preventDefault();
      close(e.key==='Enter');
      if (!button.disabled) button.focus();
    });
    field.addEventListener('blur',()=>close(true));
    button.replaceWith(field);
    field.focus();
    field.select();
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
      const current=store.state.project?.p===path ? store.state.version : null;
      const linked=review.related(path);
      const groups=groupsFor(versions.map((v,i)=>({...v,titolo:titles[i]})),current);
      const deleted=binRows(project);
      const canRename=!backend.demo && backend.renameProject && project.progetto?.schema==='roccia.project/1';
      const heading=canRename
        ? `<button type="button" class="av-project-name" title="${t('Rinomina il progetto','Rename project')}">${esc(fallback)}</button>`
        : esc(fallback);
      const scroll=screen==='versioni' && browsing===path ? el.scrollTop : 0;
      show('versioni');
      browsing=path;
      el.innerHTML=`<section class="av-pagina av-storia">
        <header class="av-testa"><button data-az="indietro">← ${t('I tuoi progetti','Your projects')}</button>
        ${store.state.model?`<button data-az="chiudi">${t('Torna alla sessione ↗','Back to session ↗')}</button>`:''}</header>
        <div class="av-nome-progetto"><div><small>${t('VARIANTI ·','VARIANTS ·')} ${groups.length}</small><h2>${heading}</h2></div>
          ${trashable(backend,project)?`<button class="av-elimina-progetto" data-trash-project="${esc(path)}">${binIcon}${t('Archivia progetto','Archive project')}</button>`:''}
        </div>
        ${linked.length?`<div class="rv-links">${linked.map(({title,link},index)=>
          `<button data-visual-link="${index}">${esc(title)} · ${esc(link.version)} · ${link.revision?esc(link.name)+' R'+link.revision:t('Mappa','Timing map')} ↗</button>`).join('')}</div>`:''}
        <div class="av-lista">
          ${project.live ? `<button class="av-versione" data-az="segui" data-p="${esc(path)}" aria-current="${store.state.project?.p===path && store.state.version==='live'}">
            <span>LIVE</span><strong>${t('Segui il lavoro dell’AI','Follow the AI live')}</strong><span>${t('Bozza','Draft')}</span><span>${t('Ascolto','Listen')}</span><time>${esc(when(project.live.modificato))}</time>
          </button>` : ''}
          ${groups.map(({row:v,variant},i)=>{
          const ready=v.render?.mix && (v.render.report || v.nome===project.finale);
          const title=variant?.title || v.titolo;
          return `<div class="av-riga-versione"><button class="av-versione" data-az="versione" data-p="${esc(path)}" data-v="${esc(v.nome)}" aria-current="${current===v.nome}">
            <span>${variant?'V'+variant.id:esc(v.nome.toUpperCase())}</span><strong>${esc(title)}</strong>
            <span>${current===v.nome?t('Aperta','Open'):v.nome===project.ultima?t('Ultima','Latest'):''}</span><span></span><time>${esc(when(v.modificato))}</time>
          </button>
          ${variant?`<button type="button" class="av-revision" data-revisions="${i}" aria-haspopup="dialog" aria-expanded="false"
              title="${t('Revisioni ·','Revisions ·')} ${esc(title)}" aria-label="${esc(revisionLabel(v))} · ${t('Tutte le revisioni','All revisions')}">V${variant.revision}</button>`:''}
          ${ready?`<button type="button" class="av-vinile" data-disc="${i}" title="${t('Ascolta il master ·','Play master ·')} ${esc(title)}" aria-label="${t('Ascolta il master ·','Play master ·')} ${esc(title)}"></button>`:''}</div>`;
        }).join('')}</div>
        ${deleted.length?`<details class="av-bin"><summary>${t('Cestino ·','Trash ·')} ${deleted.length}</summary>
          ${deleted.map((row,i)=>`<button type="button" data-restore="${i}">↶ ${t('Ripristina ','Restore ')}${esc(row.variant?revisionLabel(row)+' · '+(row.titolo || ''):row.nome.toUpperCase())}</button>`).join('')}
        </details>`:''}</section>`;
      for(const b of el.querySelectorAll('[data-visual-link]'))b.onclick=()=>review.open(linked[Number(b.dataset.visualLink)].key);
      const nameButton=el.querySelector('.av-project-name');
      if (nameButton) nameButton.onclick=()=>editProjectTitle(nameButton,path,project.progetto?.title,backend);
      const valid=()=>screen==='versioni' && browsing===path && backend===api();
      async function select(row) {
        if (!valid()) return;
        if (store.state.project?.p===path) {
          if (store.state.version!==row.nome) await actions.openVersion(row.nome);
          if (store.state.version===row.nome) resume();
        } else await actions.openProject(path,row.nome);
      }
      async function move(row,restore) {
        if (busy || !valid()) return;
        busy=true;
        try { await actions.moveVersion(path,row,restore); }
        catch (error) { actions.toast?.(error.message,'errore'); }
        finally {
          busy=false;
          if (valid()) await showVersions(path);
        }
      }
      for (const button of el.querySelectorAll('[data-disc]')) button.onclick=()=>{
        if (!valid()) return;
        const {row,variant}=groups[button.dataset.disc];
        actions.playMaster(project,row.nome,variant?.title || row.titolo);
      };
      for (const button of el.querySelectorAll('[data-restore]'))
        button.onclick=()=>move(deleted[button.dataset.restore],true);
      for (const button of el.querySelectorAll('[data-revisions]'))
        button.onclick=()=>showRevisions(button,project,groups[button.dataset.revisions],{
          current,select,move:backend.moveVersion && !backend.demo ? move : null,
        });
      el.scrollTop=scroll;
    } catch (e) { if (token===request) actions.toast?.(e.message,'errore'); }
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
      panel.setAttribute('aria-label',t('Richiesta per l’AI','AI prompt'));
      panel.innerHTML=`<p>${t('Copia la richiesta e incollala nella chat con l’AI.','Copy the prompt and paste it into your AI chat.')}</p>
        <textarea readonly rows="8" aria-label="${t('Richiesta per l’AI','AI prompt')}"></textarea>
        <button data-az="close">${t('Chiudi','Close')}</button>`;
      panel.querySelector('textarea').value=text;
      panel.onclose=()=>panel.remove();
      el.append(panel);
      panel.showModal();
      panel.querySelector('textarea').select();
      return;
    }
    if(token!==request || el.hidden) return;
    actions.toast?.(current?t('Richiesta copiata · Incollala nella chat con l’AI.','Prompt copied · Paste it into your AI chat.'):t('Istruzioni copiate · Incollale nella chat con l’AI.','Instructions copied · Paste them into your AI chat.'));
  }

  // ---------------------------------------------------------------- clicks

  el.addEventListener('click', async (e) => {
    const trash=e.target.closest('[data-trash-project]');
    if(trash?.dataset?.trashProject && el.contains(trash)) {
      if(!busy) await actions.trashProject(trash.dataset.trashProject);
      return;
    }
    const b = e.target.closest('[data-az]');
    if (!b || !el.contains(b) || b.disabled) return;
    switch (b.dataset.az) {
      case 'come': showGuide(el, null, ()=>copyRequest(null)); break;
      case 'demo': {
        if (openingTour || busy || api()?.demo || store.state.voiceRec) return;
        openingTour=true;
        b.setAttribute('aria-busy','true');
        const token=request;
        try {
          const { openDemo }=await import('./demo-host.js?v=318e87d9ee309f');
          if (token===request && !el.hidden && !el.inert) {
            if (store.state.playing) store.services.audio?.stop?.();
            await openDemo();
          }
        } catch (error) {
          actions.toast(t('Demo non disponibile. ','Demo unavailable. ')+(error.message || t('Riprova.','Try again.')), 'errore');
        } finally {
          b.removeAttribute('aria-busy');
          openingTour=false;
        }
        break;
      }
      case 'voce':
        actions.recordIdea({fresh:true});
        break;
      case 'scarica': {
        const help=el.querySelector('.king-next [role="status"]');
        if(!help) break;
        if(!canCreate() || !api()?.portal) {
          help.textContent=t('Estrai lo ZIP sulla Scrivania. Apri la cartella Roccia MCP. Trovi le istruzioni di installazione in “Come funziona”.','Unzip the file on your Desktop. Open the Roccia MCP folder. See “How it works” for setup instructions.');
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
          if(error.name==='AbortError' && !help.textContent) break;
          const zip=el.querySelector('.king-zip');
          if(zip) zip.hidden=false;
          update(error.name==='AbortError' ? t('Download annullato. Riprova o scegli Scarica ZIP.','Download canceled. Try again or choose Download ZIP.') :
            error.name==='Error' || error.codice==='installazione' ? error.message :
            t('Scrittura non consentita. Scarica lo ZIP ed estrai Roccia MCP sulla Scrivania.','Write access denied. Download the ZIP and extract Roccia MCP to your Desktop.'));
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
      case 'esempio': await copyRequest(ideas[demo]); break;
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
      case 'entra':
        stopPoll();
        await actions.afterFolder();
        break;
      case 'ripristina-progetto': if(!busy) await actions.restoreProject(b.dataset.p);break;
      case 'review': review.open(b.dataset.p);break;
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

  store.on('files', paths=>{
    // A render can finish while browsing another song without opening it.
    if (screen==='versioni' && !editingProject?.isConnected && browsing!==store.state.project?.p &&
        paths?.some?.(path=>path.startsWith(browsing+'/renders/'))) showVersions(browsing);
  });

  store.on('change', (keys) => {
    if (screen === 'versioni' && !editingProject?.isConnected && (keys.includes('projects') || keys.includes('project'))) showVersions(browsing);
    if (screen === 'brani' && keys.some(k=>k==='projects' || k==='project' || (k==='folder' && !busy))) renderProjects();
    if (screen === 'cartella' && keys.includes('folder') && !busy && !el.querySelector('dialog[open]') &&
        linked(store.state.folder)!==!!el.querySelector('.king-linked')) renderEntry();
  });

  function idleHome() {
    return screen==='brani' && !busy && !openingTour && !review.filtered() && !review.viewing() && !query && !el.hidden && !el.inert &&
      !el.querySelector('input:focus, dialog[open]') && !api()?.demo;
  }
  return { showFolder, showProjects, showVersions, hide, isShown, idleHome };
}

export default { initFolder };
