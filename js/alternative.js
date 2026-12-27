import { soundPreferences } from './preferenze-suoni.js';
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
  const demo=()=>api?.demo || store.state.demo;
  const prefs=demo() ? null : soundPreferences(store);
  const canPlay=!!audio?.play && !!audio.update && !audio.stub;
  const sameContext=()=>store.services.api===api && store.state.version===version &&
    store.state.project?.p===p && !store.state.voiceRec;
  const current=()=>active && sameContext() && store.state.model===model;
  let collection='suggested';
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
  const controls=node(dlg,'div','','alt-controls');
  const range=startingRange(selection,model.bars,loop);
  const bounds=['Da','Fino a'].map((label,i)=>{
    const input=node(node(controls,'label',label),'input');
    input.type='number';
    input.min=0;
    input.max=model.bars;
    input.step='any';
    input.value=range[i];
    input.oninput=()=>invalidate();
    input.onchange=()=>reorder(true);
    return input;
  });
  button(controls,'Righe intere',()=>{
    bounds[0].value=0;
    bounds[1].value=model.bars;
    invalidate();
    reorder(true);
  });
  node(dlg,'p','Battute disponibili 0–'+model.bars+' · fine del loop esclusa.');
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
  const collections=new Map();
  if (prefs) {
    const group=node(dlg,'div','','alt-collections');
    group.setAttribute('role','group');
    group.setAttribute('aria-label','Timbri disponibili');
    for (const [key,label] of [['suggested','Suggeriti'],['favorites','Preferiti'],['recent','Recenti']]) {
      const tab=button(group,label,()=>{
        if (tab.disabled || collection===key || !current()) return;
        collection=key;
        autoIndex=0;
        refreshOptions();
        status.textContent=choices.size ? 'B invariata. Scegli un timbro o usa le frecce per ascoltarlo.' :
          key==='recent' ? 'Gli ultimi timbri applicati, dal più recente.' :
          key==='favorites' ? 'I tuoi preferiti compatibili, dal più recente.' : hints[mode];
      });
      tab.disabled=true;
      tab.setAttribute('aria-label',label);
      collections.set(key,tab);
    }
  }
  const sources=node(dlg,'div','','alt-controls');
  const suggest=button(sources,'Proponi',()=>{
    const span=bounds.map(input=>input.valueAsNumber);
    let issue;
    const used=new Set();
    for (const {t} of engine.rows) {
      const field=fields.get(t.id);
      const pool=field.pools[collection];
      if (!pool.length) continue;
      const reason=restriction(model,t.id,span);
      if (reason) {
        field.select.value='';
        field.choose();
        issue=reason;
        continue;
      }
      const n=pool.length;
      let ref=pool[autoIndex%n].d.item.ref;
      for (let k=1;k<n && used.has(ref);k++) ref=pool[(autoIndex+k)%n].d.item.ref;
      used.add(ref);
      field.select.value=ref;
      field.choose();
    }
    autoIndex++;
    const replay=source===1 && comparing && store.state.playing && choices.size;
    invalidate(replay);
    if (replay) return listen(true);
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
    const picker=node(line,'div','','alt-picker');
    const prev=button(picker,'‹',()=>step(-1),'alt-step');
    const select=node(picker,'select');
    const next=button(picker,'›',()=>step(1),'alt-step');
    const star=prefs && button(picker,'☆',toggle,'alt-star');
    const pools={};
    prev.disabled=next.disabled=true;
    prev.setAttribute('aria-label','Ascolta il timbro precedente · '+t.id);
    next.setAttribute('aria-label','Ascolta il timbro successivo · '+t.id);
    if (star) {
      star.disabled=true;
      star.setAttribute('aria-label','Preferito B · '+t.id);
    }
    select.setAttribute('aria-label','Timbro B · '+t.id);
    const locks=model.arr.meta?.roccia_locks?.[t.id] || [];
    const option=node(select,'option',locks.includes('source') ? 'Sorgente protetta' :
      !scope.has(t.id) ? 'Fuori ascolto' : t.kind==='stem' ? 'Pista audio' : 'Mantieni A');
    option.value='';
    select.disabled=true;
    const info=node(row,'p','','alt-why');
    info.hidden=true;
    const available=new Map(), borrowed=new Map();
    function syncPicker() {
      const ref=choices.get(t.id)?.ref;
      const pool=pools[collection];
      prev.disabled=next.disabled=!canPlay || !pool?.length;
      if (!star) return;
      const favorite=!!ref && prefs.favorite(ref);
      star.disabled=!draft || !ref;
      star.textContent=favorite ? '★' : '☆';
      star.setAttribute('aria-pressed',String(favorite));
      star.title=star.disabled ? 'Ascolta B per segnare il timbro' :
        favorite ? 'Togli dai preferiti' : 'Aggiungi ai preferiti';
    }
    function toggle() {
      const ref=choices.get(t.id)?.ref;
      if (!current() || demo() || !draft || !ref || select.value!==ref) return;
      const favorite=prefs.toggle(ref);
      refreshOptions();
      status.textContent=(favorite ? 'Aggiunto ai preferiti' : 'Tolto dai preferiti')+
        ' · '+short(ref)+(prefs.persistent ? '' : ' · solo per questa sessione');
    }
    function step(direction) {
      const pool=pools[collection];
      if (!current() || !pool?.length) return;
      const i=pool.findIndex(({d})=>d.item.ref===select.value);
      const target=i<0 ? (direction===1 ? 0 : pool.length-1) : (i+direction+pool.length)%pool.length;
      const ref=pool[target].d.item.ref;
      if (ref!==select.value) {
        select.value=ref;
        choose();
        invalidate(true);
      }
      return listen(true);
    }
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
      for (const {d,reason} of pools[collection]) add(assignment(row,d),d.item.role || 'Libreria',reason);
      for (const {choice,label} of borrowed.values()) add(choice,label,'Suono dalla versione '+label);
      if (kept) add(kept,'In B','Scelta mantenuta dalla prova precedente.');
      select.value=kept?.ref || '';
      choose();
      syncPicker();
    }
    fields.set(t.id,{donor,select,choose,options,pools,syncPicker});
    select.onchange=()=>{
      choose();
      const replay=source===1 && comparing && store.state.playing && choices.size;
      invalidate(replay);
      if (replay) return listen(true);
    };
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
  node(dlg,'p','I blocchi valgono per la riga intera. Applica lo sblocco prima della modifica.','alt-note');
  const status=node(dlg,'p','Cerco strumenti compatibili…','alt-status');
  status.setAttribute('role','status');
  const footer=node(dlg,'footer');
  const a=button(footer,'A · Originale',()=>listen(false));
  const b=button(footer,'B · Prova',()=>listen(true));
  const pause=button(footer,'Pausa',()=>{
    if (!current()) return;
    if (draft) pending++;
    else invalidate();
    audio.stop();
    status.textContent='In pausa · premi A o B per riprendere.';
    sync();
  });
  const apply=button(footer,'Applica B',commit,'pieno');
  for (const [key,control] of [['A',a],['B',b]]) {
    control.setAttribute('aria-keyshortcuts',key);
    control.title='Premi '+key+' per ascoltare';
  }
  dlg.addEventListener('keydown',e=>{
    if (e.altKey || e.ctrlKey || e.metaKey || e.repeat || ['INPUT','SELECT','TEXTAREA'].includes(e.target.tagName)) return;
    const key=e.key.toLowerCase();
    const control=key==='a' ? a : key==='b' ? b : null;
    if (!control || control.disabled) return;
    e.preventDefault();
    e.stopPropagation();
    control.onclick();
  });
  function sync() {
    for (const field of fields.values()) field.syncPicker();
    a.disabled=!canPlay;
    b.disabled=a.disabled || !choices.size;
    pause.disabled=!store.state.playing;
    apply.disabled=choices.size ? !draft : !changed.size;
    apply.textContent=choices.size ? 'Applica B' : 'Applica blocchi';
    a.setAttribute('aria-pressed',String(comparing && source===0));
    b.setAttribute('aria-pressed',String(comparing && source===1));
  }
  function invalidate(keepAudio=false) {
    pending++;
    release?.();
    release=null;
    draft=null;
    if (!keepAudio && comparing && source===1) {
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
    if (!sameContext() || keys.some(k=>['model','version','selection','voiceRec','view'].includes(k))) close();
    else if (keys.includes('playing')) sync();
  });
  function commit() {
    if (!current() || apply.disabled) return;
    const arr=setProtections(draft?.arr || model.arr,changed,draft?.parents);
    reset();
    const next=actions.apply(choices.size ? 'Alternativa B' : 'Blocchi',()=>arr,{layers:draft?.parents});
    if (next===null) { sync(); return; }
    // A successful apply may have synchronously closed the dialog. Only
    // remember the exact committed arrangement, never a later project.
    if (prefs && choices.size && !demo() && sameContext() && store.state.model?.arr===arr)
      prefs.remember([...choices.values()].map(choice=>choice.ref));
    close();
  }
  async function listen(useB) {
    if (!canPlay || !current()) return;
    const ticket=++pending;
    let candidate=draft;
    try {
      const [from,to]=bounds.map(input=>input.valueAsNumber);
      if (!(from>=0 && from<to && to<=model.bars)) throw new Error('Controlla le battute di inizio e fine.');
      if (useB && !draft) {
        const refs=[...new Set([...choices.values()].flatMap(c=>[c.ref,model.byId.get(c.id).ref]))];
        release?.();
        release=audio.pinAudition?.(refs,p);
        status.textContent='Preparo il confronto…';
        const sample=ref=>audio.sampleCached?.(ref,p);
        let cursor=0;
        async function prepare() {
          while (ticket===pending && current() && cursor<refs.length) {
            const ref=refs[cursor++];
            if (!sample(ref) && !await audio.prepareHover(ref,p)) throw new Error('Suono non disponibile · '+short(ref));
          }
        }
        if (audio.prepareHover) await Promise.all(Array.from({length:Math.min(4,refs.length)},prepare));
        if (ticket!==pending || !current()) return;
        candidate=trialPlan(model,choices,[from,to],sample);
      }
      if (!comparing) previousPosition=audio.position?.() ?? 0;
      comparing=true;
      source=Number(useB);
      audio.update(buildModel(useB ? candidate.arr : model.arr,model),useB ? candidate.parents : null,true);
      audio.setLoop([from,to]);
      const at=audio.position?.()/model.barS;
      if (!store.state.playing || !(at>=from && at<to)) await audio.play(from*model.barS);
      if (ticket!==pending || !current()) return;
      if (useB) draft=candidate;
      status.textContent=(useB ? 'B · '+choices.size+(choices.size===1 ? ' strumento' : ' strumenti') : 'A · Originale')+' · Loop '+from+'–'+to;
    } catch (e) {
      if (ticket!==pending || !current()) return;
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
      if (!current() || ticket!==pending) return;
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
  function refreshOptions() {
    // The catalog stays neutral. Only explicit filters replace the visible
    // options and neither operation invalidates a prepared audio draft.
    const refs=prefs ? {
      favorites:prefs.refs('favorites',bank.byRef.keys()),
      recent:prefs.refs('recent',bank.byRef.keys()),
    } : {};
    const counts={suggested:new Set(),favorites:new Set(),recent:new Set()};
    for (const row of engine.rows) {
      const {pools}=fields.get(row.t.id);
      pools.suggested=row.pool.slice(0,8);
      for (const [key,list] of Object.entries(refs)) pools[key]=engine.recall(row.t.id,list);
      for (const [key,pool] of Object.entries(pools)) for (const {d} of pool) counts[key].add(d.item.ref);
    }
    if (!counts[collection].size) collection='suggested';
    for (const [key,tab] of collections) {
      tab.disabled=!counts[key].size;
      tab.setAttribute('aria-pressed',String(key===collection));
      tab.dataset.count=String(counts[key].size);
      tab.title=counts[key].size ? 'Timbri disponibili · '+counts[key].size :
        key==='favorites' ? 'Premi la stella dopo aver ascoltato B' :
        key==='recent' ? 'Qui ritrovi i timbri applicati' : 'Nessun suggerimento';
    }
    for (const row of engine.rows) fields.get(row.t.id).options(row);
    suggest.disabled=!counts[collection].size;
  }
  function reorder(newSpan) {
    if (!bank) return;
    const [from,to]=bounds.map(input=>input.valueAsNumber);
    if (newSpan || !engine) {
      const span=from>=0 && from<to && to<=model.bars ? [from,to] : null;
      engine=orchestra(listening,bank,null,scope,null,mode,span);
    } else engine.setMode(mode);
    autoIndex=0;
    refreshOptions();
    for (const [key,control] of buttons) {
      control.disabled=!engine.rows.length;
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
        'Scorri con ‹ › per ascoltare subito. Premi A o B per confrontare.';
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
