import { t as ui } from './lingua.js';
// Controls shared by the library, version history and Studio. A swipe can
// only expose an action. Moving files always requires a second, explicit choice.
export const binIcon=`<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor"
  stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
  <path d="M3 6h18M3 6V3h18v3M5 6v14h14V6M9 10h6"/>
</svg>`;

export function trashable(api,project) {
  return !!api?.trashProject && api.canTrashProject!==false && !api.demo && !project?.live &&
    !/[:\x00-\x1f]|[. ]$/.test(project?.p) && /^progetti\/[^ ./\\][^/\\]*$/.test(project?.p) &&
    (project.schema ?? project.progetto?.schema)==='roccia.project/1';
}

export function projectRow(button,title,path) {
  return `<div class="av-progetto">${button}
    <button class="av-opzioni" type="button" aria-expanded="false" aria-label="${ui('Opzioni di', 'Options for')} ${title}" title="${ui('Opzioni progetto', 'Project options')}">•••</button>
    <button class="av-elimina" type="button" data-trash-project="${path}" aria-label="${ui('Archivia progetto', 'Archive project')} ${title}" tabindex="-1">${binIcon}${ui('Archivia', 'Archive')}</button>
  </div>`;
}

export function bindProjectRows(list) {
  if(!list?.addEventListener) return;
  let shown=null,drag=null,ignore=null,wheel=0,wheelRow,last=0;
  function show(row) {
    if(shown===row) return;
    if(shown) {
      shown.classList.remove('av-aperto');
      shown.querySelector('.av-opzioni').setAttribute('aria-expanded','false');
      shown.querySelector('.av-elimina').tabIndex=-1;
    }
    shown=row;
    if(!row) return;
    row.classList.add('av-aperto');
    row.querySelector('.av-opzioni').setAttribute('aria-expanded','true');
    row.querySelector('.av-elimina').tabIndex=0;
  }
  list.addEventListener('pointerdown',e=>{
    ignore=null;
    const row=e.target.closest('.av-progetto');
    if(!row || !e.isPrimary || e.button!==0) return;
    if(shown!==row) show(null);
    if(!e.target.closest('.av-brano')) return;
    drag={row,id:e.pointerId,x:e.clientX,y:e.clientY,active:false};
  });
  list.addEventListener('pointermove',e=>{
    if(!drag || drag.id!==e.pointerId) return;
    const x=e.clientX-drag.x, y=e.clientY-drag.y;
    if(!drag.active) {
      if(Math.abs(y)>8 && Math.abs(y)>Math.abs(x)) { drag=null; return; }
      if(Math.abs(x)<9 || Math.abs(x)<Math.abs(y)*1.3) return;
      drag.active=true;
      drag.row.setPointerCapture?.(e.pointerId);
      drag.row.classList.add('av-trascina');
    }
    const width=drag.row.querySelector('.av-elimina').offsetWidth;
    const off=Math.max(-width,Math.min(0,x-(drag.row===shown?width:0)));
    drag.row.style.setProperty('--swipe-x',off+'px');
  });
  function end(e) {
    if(!drag || e.pointerId!==drag.id) return;
    const {row,x,active}=drag;
    drag=null;
    if(!active) return;
    row.style.removeProperty('--swipe-x');
    row.classList.remove('av-trascina');
    if(e.type==='pointerup'){
      ignore=row;
      if(e.clientX-x < -36) show(row);
      else if(e.clientX-x > 24) show(null);
    }
  }
  for(const name of ['pointerup','pointercancel','lostpointercapture']) list.addEventListener(name,end);
  list.addEventListener('wheel',e=>{
    const row=e.target.closest('.av-progetto');
    if(!row || e.ctrlKey || Math.abs(e.deltaX)<=Math.abs(e.deltaY)) return;
    if(e.cancelable) e.preventDefault();
    if(row!==wheelRow || e.timeStamp-last>180 || Math.sign(wheel)!==Math.sign(e.deltaX)) wheel=0;
    last=e.timeStamp; wheelRow=row;
    wheel+=e.deltaX*(e.deltaMode===1?16:1);
    if(wheel>=32) show(row);
    else if(wheel<=-32) show(null);
  },{passive:false});
  list.addEventListener('click',e=>{
    const row=e.target.closest('.av-progetto');
    if(!row) return;
    if(e.detail && ignore===row) { ignore=null; e.preventDefault(); e.stopPropagation(); return; }
    if(e.target.closest('.av-opzioni')) {
      show(shown===row?null:row);
      if(shown && !e.detail) row.querySelector('.av-elimina').focus({preventScroll:true});
    } else if(!e.target.closest('.av-elimina') && shown===row) {
      show(null);
      e.preventDefault();e.stopPropagation();
    }
  });
  list.addEventListener('keydown',e=>{
    const row=e.target.closest('.av-progetto');
    if(e.key==='Escape' && shown) {
      const current=shown;
      show(null);current.querySelector('.av-brano').focus();
    } else if(row && ['ArrowLeft','Delete'].includes(e.key)) {
      show(row);row.querySelector('.av-elimina').focus({preventScroll:true});
    } else return;
    e.preventDefault();e.stopPropagation();
  });
}

export function confirmTrash(project,move,inPlace=false) {
  const dialog=document.createElement('dialog');
  dialog.className='av-conferma';
  dialog.setAttribute('aria-labelledby','av-domanda');
  dialog.setAttribute('aria-describedby','av-contenuto');
  dialog.innerHTML=`<small>${ui('Archivia progetto', 'Archive project')}</small><h2 id="av-domanda"></h2>
    <p id="av-contenuto"></p>
    <p class="av-percorso-bin"></p>
    <p role="status" hidden></p>
    <footer><button type="button" data-cancel-trash autofocus>${ui('Annulla', 'Cancel')}</button>
    <button type="button" data-confirm-trash>${binIcon}${ui('Archivia', 'Archive')}</button></footer>`;
  dialog.querySelector('h2').textContent=ui('Archiviare «', 'Archive «')+project.titolo+'»?';
  dialog.querySelector('.av-percorso-bin').textContent=inPlace ? project.p : project.p+' → .studio/cestino-progetti/';
  if (inPlace) dialog.querySelector('#av-contenuto').textContent=ui(
    'Tutti i file restano al loro posto, compresi versioni, arrangiamenti, suoni e render. Puoi riaprire il progetto da Audio archiviati. Questa operazione non libera spazio.',
    'All files stay in place, including versions, arrangements, sounds and renders. Restore the project from Archived audio. Archiving does not free up disk space.');
  else dialog.querySelector('#av-contenuto').textContent=ui(
    'Il server sposta la cartella completa nel cestino locale. Per ripristinarla riportala in progetti con il nome originale.',
    'The server moves the complete folder to local trash. Restore it by moving it back to progetti under its original name.');
  const cancel=dialog.querySelector('[data-cancel-trash]');
  const confirm=dialog.querySelector('[data-confirm-trash]');
  const status=dialog.querySelector('[role=status]');
  return new Promise(resolve=>{
    let busy=false;
    const finish=result=>{dialog.close();dialog.remove();resolve(result);};
    cancel.onclick=()=>{if(!busy)finish(null);};
    dialog.oncancel=e=>{e.preventDefault();cancel.click();};
    dialog.onclose=()=>{
      if (busy && dialog.isConnected) { dialog.showModal(); return; }
      dialog.remove();
      if(!busy) resolve(null);
    };
    confirm.onclick=async()=>{
      if(busy)return;
      busy=true;
      dialog.setAttribute('aria-busy','true');
      cancel.disabled=confirm.disabled=true;
      status.hidden=false;
      status.textContent=ui('Archiviazione in corso. Tieni aperta questa pagina.', 'Archiving project. Keep this page open.');
      try { finish(await move()); }
      catch(error) {
        busy=false;
        dialog.removeAttribute('aria-busy');
        status.textContent=error.message || ui('Impossibile spostare il progetto.', 'Could not move the project.');
        status.setAttribute('role','alert');
        confirm.hidden=true;
        cancel.disabled=false;cancel.textContent=ui('Chiudi', 'Close');cancel.focus();
      }
    };
    document.body.append(dialog);
    dialog.showModal();
  });
}
