import { buildModel } from './model.js';
import { assignment, orchestra, palette } from './orchestra.js';
import { instrumentFromVersion, protections, restriction, setProtections, startingRange, trialPlan } from './alternative-plan.js';

function node(parent,tag,text='',css='') {
  const el=document.createElement(tag);
  el.textContent=text;
  el.className=css;
  parent.appendChild(el);
  return el;
}

function button(parent,label,click,css) {
  const el=node(parent,'button',label,css);
  el.type='button';
  el.onclick=click;
  return el;
}

const short=ref=>ref?.split('/').pop()?.replace(/\.(wav|ogg|flac|mp3)$/i,'') || '—';

export function openAlternatives(store) {
  const {model,project,version,selection,voiceRec,loop,playing}=store.state;
  const {actions,audio,api}=store.services;
  if (!model || voiceRec || version==='live' || document.querySelector('dialog[open]')) return;
  const rows=(selection?.tracks || []).map(id=>model.byId.get(id)).filter(Boolean);
  if (!rows.length) return;
  const p=project?.p;
  const choices=new Map(), changed=new Map(), fields=new Map();
  let active=true, engine, draft, pending=0, release, comparing=false, source=0, autoIndex=0;
  let previousPosition=0;
  const dlg=node(document.body,'dialog','','alternative');
  dlg.setAttribute('aria-label','Alternative e blocchi');
  const top=node(dlg,'header');
  node(top,'h2','Alternative e blocchi');
  button(top,'×',close).setAttribute('aria-label','Chiudi senza applicare');
  node(dlg,'p','Scegli un timbro per riga. A e B usano lo stesso loop e il mix della Tela.');
  const controls=node(dlg,'div','','alt-controls');
  const range=startingRange(selection,model.bars,loop);
  const bounds=['Da','Fino a'].map((label,i)=>{
    const input=node(node(controls,'label',label),'input');
    input.type='number';
    input.min=0;
    input.max=model.bars;
    input.step='any';
    input.value=range[i];
    input.oninput=invalidate;
    return input;
  });
  button(controls,'Righe intere',()=>{
    bounds[0].value=0;
    bounds[1].value=model.bars;
    invalidate();
  });
  node(dlg,'p','Battute da 0 a '+model.bars+', fine esclusa. Cambiano tutti gli attacchi nell’intervallo.');
  const sources=node(dlg,'div','','alt-controls');
  const suggest=button(sources,'Proponi',()=>{
    const span=bounds.map(input=>input.valueAsNumber);
    let issue;
    for (const {t,pool} of engine.rows) {
      if (!pool.length) continue;
      const field=fields.get(t.id);
      const reason=restriction(model,t.id,span);
      if (reason) {
        field.select.value='';
        field.choose();
        issue=reason;
        continue;
      }
      field.select.value=pool[autoIndex%Math.min(8,pool.length)].d.item.ref;
      field.choose();
    }
    autoIndex++;
    invalidate();
    if (issue) status.textContent=choices.size ? 'Righe in B · '+choices.size+' · escluse quelle protette o senza attacchi.' : issue;
  });
  suggest.disabled=true;
  const versions=node(sources,'select');
  versions.setAttribute('aria-label','Prendi i suoni da una versione');
  node(versions,'option','Da versione…').value='';
  for (const v of [...(project?.versioni || [])].reverse())
    node(versions,'option',v.nome+(v.titolo ? ' · '+v.titolo : '')).value=v.nome;
  versions.disabled=true;
  versions.onchange=borrow;
  button(sources,'Azzera B',()=>{
    for (const {select} of fields.values()) select.value='';
    choices.clear();
    invalidate();
  });
  const list=node(dlg,'div','','alt-list');
  for (const t of rows) {
    const row=node(list,'section');
    const line=node(row,'div','','alt-line');
    const name=node(line,'div');
    node(name,'strong',t.id);
    node(name,'small',short(t.ref)).title=t.ref || '';
    const select=node(line,'select');
    select.setAttribute('aria-label','Timbro B · '+t.id);
    const locks=model.arr.meta?.roccia_locks?.[t.id] || [];
    const audible=!t.mute && !store.state.mute?.includes(t.id) &&
      (!store.state.solo?.length || store.state.solo.includes(t.id));
    const option=node(select,'option',locks.includes('source') ? 'Sorgente protetta' :
      !audible ? 'Fuori ascolto' : t.kind==='stem' ? 'Pista audio' : 'Mantieni A');
    option.value='';
    select.disabled=true;
    const available=new Map();
    function add(choice,label) {
      if (available.has(choice.ref)) return;
      const option=node(select,'option',label+' · '+short(choice.ref));
      option.value=choice.ref;
      option.title=choice.ref;
      available.set(choice.ref,choice);
      select.disabled=false;
    }
    function choose() {
      if (select.value) choices.set(t.id,available.get(select.value));
      else choices.delete(t.id);
    }
    fields.set(t.id,{add,select,choose,audible});
    select.onchange=()=>{ choose(); invalidate(); };
    const details=node(row,'details');
    const summary=node(details,'summary');
    const checks=node(details,'div','','alt-checks');
    const values=new Set(locks);
    function describe() { summary.textContent='Blocchi · '+values.size; }
    describe();
    for (const [key,label] of Object.entries(protections)) {
      const field=node(checks,'label');
      const box=node(field,'input');
      box.type='checkbox';
      box.checked=values.has(key);
      node(field,'span',label);
      box.onchange=()=>{
        if (box.checked) values.add(key);
        else values.delete(key);
        if (values.size===locks.length && locks.every(k=>values.has(k))) changed.delete(t.id);
        else changed.set(t.id,[...values]);
        describe();
        sync();
      };
    }
  }
  node(dlg,'p','I blocchi valgono per la riga intera. Applica uno sblocco prima di cambiare il suono protetto.');
  const status=node(dlg,'p','Cerco strumenti compatibili…','alt-status');
  status.setAttribute('role','status');
  const footer=node(dlg,'footer');
  const a=button(footer,'A · Originale',()=>listen(false));
  const b=button(footer,'B · Prova',()=>listen(true));
  const pause=button(footer,'Pausa',()=>audio.stop());
  const apply=button(footer,'Applica B',commit,'pieno');
  function sync() {
    a.disabled=!audio?.play || audio.stub;
    b.disabled=a.disabled || !choices.size;
    pause.disabled=!store.state.playing;
    apply.disabled=choices.size ? !draft : !changed.size;
    apply.textContent=choices.size ? 'Applica B' : 'Applica blocchi';
    a.setAttribute('aria-pressed',String(comparing && source===0));
    b.setAttribute('aria-pressed',String(comparing && source===1));
  }
  function invalidate() {
    pending++;
    release?.();
    release=null;
    draft=null;
    if (comparing && source===1) {
      audio.update(buildModel(model.arr,model),null,true);
      source=0;
    }
    status.textContent=choices.size ? 'Righe in B · '+choices.size+' · ascolta B prima di applicare.' : '';
    sync();
  }
  function reset() {
    pending++;
    release?.();
    release=null;
    if (!comparing) return;
    comparing=false;
    if (store.state.model!==model || store.state.project?.p!==p) return;
    if (!playing) audio.stop();
    audio.update(model);
    audio.setLoop(loop);
    if (!playing) audio.seek(previousPosition);
  }
  function close() {
    if (!active) return;
    active=false;
    off();
    reset();
    if (dlg.open) dlg.close();
    dlg.remove();
  }
  const off=store.on('change',keys=>{
    if (keys.some(k=>['model','version','selection','voiceRec','view'].includes(k)) || store.state.project?.p!==p) close();
    else if (keys.includes('playing')) sync();
  });
  function commit() {
    if (!active || apply.disabled || store.state.model!==model) return;
    const arr=setProtections(draft?.arr || model.arr,changed,draft?.parents);
    reset();
    if (actions.apply(choices.size ? 'Alternativa B' : 'Blocchi',()=>arr,{layers:draft?.parents})!==null) close();
  }
  async function listen(useB) {
    const ticket=++pending;
    try {
      const [from,to]=bounds.map(input=>input.valueAsNumber);
      if (!(from>=0 && from<to && to<=model.bars)) throw new Error('Controlla le battute di inizio e fine.');
      if (useB && !draft) {
        const refs=[...new Set([...choices.values()].flatMap(c=>[c.ref,model.byId.get(c.id).ref]))];
        release?.();
        release=audio.pinAudition?.(refs,p);
        status.textContent='Preparo il confronto…';
        const sample=ref=>audio.sampleCached?.(ref,p);
        if (audio.prepareHover) for (const ref of refs) {
          if (!sample(ref) && !await audio.prepareHover(ref,p)) throw new Error('Suono non disponibile · '+short(ref));
          if (ticket!==pending) return;
        }
        draft=trialPlan(model,choices,[from,to],sample);
      }
      if (!comparing) previousPosition=audio.position?.() ?? 0;
      comparing=true;
      source=Number(useB);
      audio.update(buildModel(useB ? draft.arr : model.arr,model),useB ? draft.parents : null,true);
      audio.setLoop([from,to]);
      const at=audio.position?.()/model.barS;
      if (!store.state.playing || !(at>=from && at<to)) await audio.play(from*model.barS);
      if (ticket!==pending) return;
      status.textContent=(useB ? 'B · '+choices.size+(choices.size===1 ? ' strumento' : ' strumenti') : 'A · Originale')+' · Loop '+from+'–'+to;
    } catch (e) {
      if (ticket!==pending) return;
      if (useB) draft=null;
      reset();
      status.textContent=e.message;
    }
    sync();
  }
  async function borrow() {
    const v=project.versioni.find(item=>item.nome===versions.value);
    if (!v) return;
    versions.value='';
    const span=bounds.map(input=>input.valueAsNumber);
    const ticket=pending;
    versions.disabled=true;
    try {
      const other=await api.readJSON(v.file,p);
      if (!active || ticket!==pending) return;
      let count=0;
      for (const row of rows) {
        if (restriction(model,row.id,span)) continue;
        const choice=instrumentFromVersion(engine,other,row);
        if (!choice) continue;
        const field=fields.get(row.id);
        field.add(choice,v.nome);
        field.select.value=choice.ref;
        field.choose();
        count++;
      }
      invalidate();
      status.textContent=v.nome+' · '+count+' timbri compatibili. Le altre scelte restano invariate.';
    } catch (e) { status.textContent=e.message; }
    finally { versions.disabled=false; }
  }
  async function load() {
    try {
      let data=await api.soundMap({limite:10000});
      if (active && data?.totale>10000) data=await api.soundMap({limite:data.totale});
      if (!active) return;
      const catalog=data?.punti || data?.risultati || (Array.isArray(data) ? data : []);
      const bank=palette(catalog,ref=>api.soundInfo?.(ref));
      const scope=new Set(rows.filter(row=>fields.get(row.id).audible).map(row=>row.id));
      engine=orchestra(model,bank,null,scope);
      for (const row of engine.rows) {
        const field=fields.get(row.t.id);
        for (const {d} of row.pool.slice(0,8)) field.add(assignment(row,d),d.item.role || 'Libreria');
      }
      suggest.disabled=!engine.rows.some(row=>row.pool.length);
      versions.disabled=!project?.versioni?.length || !api.readJSON || !engine.rows.length;
      status.textContent=suggest.disabled ? 'Nessun timbro disponibile per queste righe. Puoi regolare i blocchi.' :
        'Usa Proponi per alternare i timbri compatibili.';
    } catch {
      status.textContent='Libreria non disponibile. Puoi regolare i blocchi.';
    }
  }
  dlg.oncancel=e=>{ e.preventDefault(); close(); };
  dlg.onclose=close;
  dlg.showModal();
  sync();
  load();
}
