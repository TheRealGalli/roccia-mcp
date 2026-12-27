import { affinityModes } from './affinita.js';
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
  let previousPosition=0, bank, mode='compatibili';
  const audible=t=>!t.mute && !store.state.mute?.includes(t.id) &&
    (!store.state.solo?.length || store.state.solo.includes(t.id));
  const scope=new Set(rows.filter(audible).map(t=>t.id));
  const listening={...model,tracks:model.tracks.filter(audible)};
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
    input.onchange=()=>reorder(true);
    return input;
  });
  button(controls,'Righe intere',()=>{
    bounds[0].value=0;
    bounds[1].value=model.bars;
    invalidate();
    reorder(true);
  });
  node(dlg,'p','Battute da 0 a '+model.bars+', fine esclusa. Cambiano tutti gli attacchi nell’intervallo.');
  const modes=node(dlg,'div','','alt-modes');
  modes.setAttribute('role','group');
  modes.setAttribute('aria-label','Preferenza timbrica');
  const hints={
    simili:'Cerca un colore vicino al suono di partenza.',
    compatibili:'Cerca un timbro che trovi spazio tra gli altri strumenti.',
    inaspettati:'Esplora colori più lontani adatti alla parte.',
  };
  const buttons=new Map();
  for (const [key,label] of Object.entries(affinityModes)) {
    const control=button(modes,label,()=>{
      if (mode===key) return;
      mode=key;
      reorder(false);
      if (choices.size) status.textContent='B invariata. Premi Proponi per provare il nuovo ordine.';
    });
    control.disabled=true;
    control.setAttribute('aria-pressed',String(key===mode));
    buttons.set(key,control);
  }
  const hint=node(dlg,'p',hints[mode]);
  const sources=node(dlg,'div','','alt-controls');
  const suggest=button(sources,'Proponi',()=>{
    const span=bounds.map(input=>input.valueAsNumber);
    let issue;
    const used=new Set();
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
      const n=Math.min(8,pool.length);
      let ref=pool[autoIndex%n].d.item.ref;
      for (let k=1;k<n && used.has(ref);k++) ref=pool[(autoIndex+k)%n].d.item.ref;
      used.add(ref);
      field.select.value=ref;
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
    for (const {select,choose} of fields.values()) {
      select.value='';
      choose();
    }
    autoIndex=0;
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
    const option=node(select,'option',locks.includes('source') ? 'Sorgente protetta' :
      !scope.has(t.id) ? 'Fuori ascolto' : t.kind==='stem' ? 'Pista audio' : 'Mantieni A');
    option.value='';
    select.disabled=true;
    const info=node(row,'p','','alt-why');
    info.hidden=true;
    const available=new Map(), borrowed=new Map();
    function add(choice,label,why) {
      if (available.has(choice.ref)) return;
      const option=node(select,'option',label+' · '+short(choice.ref));
      option.value=choice.ref;
      option.title=choice.ref;
      available.set(choice.ref,{choice,why});
      select.disabled=false;
    }
    function choose() {
      const current=available.get(select.value);
      if (current) choices.set(t.id,current.choice);
      else choices.delete(t.id);
      info.textContent=current?.why || '';
      info.hidden=!info.textContent;
    }
    function donor(choice,label) {
      borrowed.set(choice.ref,{choice,label});
      add(choice,label,'Suono dalla versione '+label);
    }
    function options(row) {
      const kept=choices.get(t.id);
      for (const opt of [...select.children]) if (opt!==option) opt.remove();
      available.clear();
      select.disabled=true;
      for (const {d,reason} of row.pool.slice(0,8)) add(assignment(row,d),d.item.role || 'Libreria',reason);
      for (const {choice,label} of borrowed.values()) add(choice,label,'Suono dalla versione '+label);
      if (kept) add(kept,'In B','Scelta mantenuta dalla prova precedente.');
      select.value=kept?.ref || '';
      choose();
    }
    fields.set(t.id,{donor,select,choose,options});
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
        field.donor(choice,v.nome);
        field.select.value=choice.ref;
        field.choose();
        count++;
      }
      invalidate();
      status.textContent=v.nome+' · '+count+' timbri compatibili. Le altre scelte restano invariate.';
    } catch (e) { status.textContent=e.message; }
    finally { versions.disabled=false; }
  }
  function reorder(newSpan) {
    if (!bank) return;
    const [from,to]=bounds.map(input=>input.valueAsNumber);
    if (newSpan || !engine) {
      const span=from>=0 && from<to && to<=model.bars ? [from,to] : null;
      engine=orchestra(listening,bank,null,scope,null,mode,span);
    } else engine.setMode(mode);
    autoIndex=0;
    for (const row of engine.rows) fields.get(row.t.id).options(row);
    suggest.disabled=!engine.rows.some(row=>row.pool.length);
    for (const [key,control] of buttons) {
      control.disabled=suggest.disabled;
      control.setAttribute('aria-pressed',String(key===mode));
    }
    hint.textContent=hints[mode];
  }
  async function load() {
    try {
      let data=await api.soundMap({limite:10000});
      if (active && data?.totale>10000) data=await api.soundMap({limite:data.totale});
      if (!active) return;
      const catalog=data?.punti || data?.risultati || (Array.isArray(data) ? data : []);
      bank=palette(catalog,ref=>api.soundInfo?.(ref));
      reorder(true);
      versions.disabled=!project?.versioni?.length || !api.readJSON || !engine.rows.length;
      status.textContent=suggest.disabled ? 'Nessun timbro disponibile per queste righe. Puoi regolare i blocchi.' :
        'Premi Proponi per scorrere i timbri o scegline uno dalla lista.';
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
