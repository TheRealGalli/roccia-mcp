import { t as ui } from './lingua.js';
// The file name is the only storage key. Orange and blue numbers are labels.
import { escapeHtml as esc } from './model.js';

export function variantOf(row) {
  const v=row?.variant;
  if (Number.isSafeInteger(v?.id) && v.id>0 && Number.isSafeInteger(v.revision) && v.revision>0)
    return {id:v.id,revision:v.revision,title:String(v.title || row.titolo || '')};
  const match=/^v([1-9]\d*)$/.exec(row?.nome || '');
  if (!match || !Number.isSafeInteger(Number(match[1]))) return null;
  return {id:Number(match[1]),revision:1,title:row.titolo || ''};
}

export function groupsFor(rows, current) {
  const groups=new Map();
  for (const row of rows) {
    const v=variantOf(row);
    const key=v?.id ?? row.nome;
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(row);
  }
  return [...groups.values()].map(items=>{
    const sorted=items.sort((a,b)=>variantOf(b)?.revision-variantOf(a)?.revision);
    const row=sorted.find(r=>r.nome===current) || sorted[0];
    return {row,variant:variantOf(row),items:sorted};
  }).sort((a,b)=>(b.variant?.id || 0)-(a.variant?.id || 0));
}

export function binRows(project) {
  const known=new Map((project.trashed_versions || []).map(r=>[r.nome,r]));
  return (project.cestino || []).map(nome=>known.get(nome) || {nome});
}

export function revisionLabel(row) {
  const v=variantOf(row);
  return v ? ui('Variante V', 'Variant V')+v.id+ui(' · Revisione V', ' · Revision V')+v.revision : row.nome.toUpperCase();
}

export function nextAfterRemoval(rows,row) {
  const id=variantOf(row)?.id;
  const left=rows.filter(v=>v.nome!==row.nome);
  return groupsFor(left).find(g=>g.variant?.id===id)?.row || left.at(-1);
}

const trash=`<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" fill="none" stroke="currentColor"
  stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
  <path d="M3 6h18M9 6V3h6v3m-10 0 1.4 15h11.2L19 6M10 10v7m4-7v7"/>
</svg>`;

function dateLabel(row) {
  const date=new Date(row.modificato*1000);
  return Number.isFinite(date.getTime()) ? date.toLocaleString(ui('it-IT', 'en-GB'),{dateStyle:'short',timeStyle:'short'}) : '';
}

export function showRevisions(anchor, project, group, {current,select,move}) {
  if (!group?.variant || !anchor.isConnected) return;
  const {variant,items}=group;
  const bin=binRows(project).filter(row=>row.variant && variantOf(row)?.id===variant.id);
  const title='V'+variant.id+' · '+variant.title;
  const dialog=document.createElement('dialog');
  dialog.className='rv-pop';
  dialog.setAttribute('aria-label',ui('Revisioni di ', 'Revisions of ')+title);
  dialog.innerHTML=`<header><strong>${esc(title)}</strong><button type="button" aria-label="${ui('Chiudi revisioni', 'Close revisions')}">×</button></header>
    <div class="rv-list">${items.map((row,i)=>{
      const v=variantOf(row), active=row.nome===current;
      const protectedRow=[project.finale,project.base].includes(row.nome);
      const ready=row.render?.mix && (row.render.report || row.nome===project.finale);
      const info=[active?ui('In ascolto', 'Playing'):'',ready?'◉ Master':'',dateLabel(row)].filter(Boolean).join(' · ');
      const canMove=move && !protectedRow && project.versioni.length>1;
      return `<div class="rv-item"><button type="button" class="rv-open" data-revision="${i}" aria-current="${active}">
        <span>V${v.revision}</span><span>${esc(row.titolo || variant.title || row.nome)}<small>${esc(info)}</small></span></button>
        ${canMove?`<button type="button" class="av-trash" data-bin="${i}" aria-label="${ui('Cestina revisione', 'Delete revision')} V${v.revision}" title="${ui('Sposta nel cestino', 'Move to trash')}">${trash}</button>`:''}</div>`;
    }).join('')}
    ${move && bin.length?`<details class="rv-bin"><summary>${ui('Cestino', 'Trash')} · ${bin.length}</summary>${bin.map((row,i)=>
      `<button type="button" data-recover="${i}">↶ ${ui('Ripristina', 'Restore')} V${variantOf(row).revision} · ${esc(row.titolo || variant.title)}</button>`
    ).join('')}</details>`:''}</div>`;
  document.body.append(dialog);
  anchor.setAttribute('aria-expanded','true');
  function place() {
    if (!anchor.isConnected) return dialog.close();
    const rect=anchor.getBoundingClientRect(),width=dialog.offsetWidth,height=dialog.offsetHeight;
    const clamp=(n,max)=>Math.max(8,Math.min(max-8,n));
    dialog.style.left=clamp(rect.right-width,window.innerWidth-width)+'px';
    const below=rect.bottom+6;
    dialog.style.top=clamp(below+height>window.innerHeight-8 && rect.top>height+14 ? rect.top-height-6 : below,
                           window.innerHeight-height)+'px';
  }
  dialog.onclose=()=>{
    anchor.setAttribute('aria-expanded','false');
    window.removeEventListener('resize',place);
    dialog.remove();
  };
  dialog.querySelector('header button').onclick=()=>dialog.close();
  dialog.querySelector('details')?.addEventListener('toggle',place);
  dialog.onclick=e=>{
    const button=e.target.closest('button');
    if (!button || !dialog.open) return;
    const {revision,bin:remove,recover}=button.dataset;
    if (revision!=null) {
      dialog.close();
      select(items[revision]);
    } else if (move && (remove!=null || recover!=null)) {
      const row=recover!=null ? bin[recover] : items[remove];
      if (remove!=null && !window.confirm(ui('Spostare nel cestino solo questa revisione?\n', 'Move only this revision to the trash?\n')+revisionLabel(row)+' · '+
          (row.titolo || variant.title)+ui('\nPotrai ripristinarla dal cestino. Le registrazioni e i master restano sul disco.', '\nYou can restore it from the trash. Recordings and masters stay on disk.'))) return;
      // The editor blocks all file operations while any modal is open.
      dialog.close();
      move(row,recover!=null);
    }
  };
  dialog.showModal();
  place();
  window.addEventListener('resize',place);
  (dialog.querySelector('[aria-current=true]') || dialog.querySelector('.rv-open'))?.focus({preventScroll:true});
  dialog.querySelector(':focus')?.scrollIntoView({block:'nearest'});
}
