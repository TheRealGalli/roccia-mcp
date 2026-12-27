// The choice belongs to the mounted sound view, never to the next project.
import { savedSculpt, saveSculpt, sculptBlock, equal } from './gesto.js';
import { rackLevel } from './sculpt-live.js';
import { brushAmount, brushExtras, brushParams, reviseStroke, revisedParams, zoneLoop } from './forma-dsp.js';
export { localEdit, matchDb, brushParams } from './forma-dsp.js';

export function brushSettings() {
  return {explore:false, radius:0, tool:'auto', native:false, align:'relative'};
}

export const tools={auto:'Forma completa',volume:'Volume',body:'Corpo',light:'Luce',attack:'Attacco',tail:'Coda',
  texture:'Materia',space:'Spazio · eco breve',width:'Ampiezza stereo',motion:'Movimento · tremolo',clean:'Pulizia · soglia',dynamics:'Dinamica · accenti'};
function add(root,tag,text='',cls='') {
  const el=document.createElement(tag);
  el.textContent=text;
  if (cls) el.className=cls;
  root.appendChild(el);
  return el;
}
function button(root,label,fn) {
  const b=add(root,'button',label);
  b.type='button'; b.onclick=fn;
  return b;
}
function options(root,title,values,current,fn) {
  const label=add(root,'label',title);
  const sel=add(label,'select');
  for(const [k,v] of Object.entries(values)) {
    const opt=add(sel,'option',v); opt.value=k;
  }
  sel.value=current;
  sel.onchange=()=>fn(sel.value);
  return sel;
}
export const controls={
  saturate:{drive:['Drive',1,12,.01,1.3]},
  compressor:{threshold_db:['Soglia dB',-80,0,.1,-18],ratio:['Rapporto',1,20,.1,3],attack_ms:['Attacco ms',.1,500,.1,12],release_ms:['Rilascio ms',1,1000,1,90]},
  gain:{db:['Livello dB',-80,24,.1,0]},
  reverb:{room:['Stanza',0,1,.01,.45],wet:['Mandata',0,1,.01,.1],damping:['Smorzamento',0,1,.01,.55],hp:['Taglio Hz',20,5000,1,240]}
};
const names={saturate:'Saturazione',compressor:'Compressore',gain:'Livello',reverb:'Riverbero'};
const defaults=effect=>({effect,params:Object.fromEntries(Object.entries(controls[effect]).map(([k,a])=>[k,a[4]]))});

export function rackEditor(section,dialog,store,id,arr,trial) {
  const row=arr.tracks.find(t=>t.id===id);
  if (!row) return;
  const block=sculptBlock(arr,id);
  if (arr.meta?.roccia_locks?.[id]?.includes('inserts')) {
    add(section,'small','Effetti bloccati · sblocca in Tela → Azioni → Alternative e blocchi.');
    return;
  }
  if (trial || store.state.version==='live') return;
  if (!block && arr.meta?.roccia_sculpt?.[id]?.length) {
    add(section,'small','Catena cambiata o ambigua · verifica gli insert prima di modificare Forma.');
    return;
  }
  const original=structuredClone(savedSculpt(arr,id) || []);
  if (original.some(s=>!Object.hasOwn(controls,s.effect) || s.bars || (s.mix??1)!==1) ||
      new Set(original.map(s=>s.effect)).size !== original.length) {
    add(section,'small','Catena con effetti ripetuti, parziali o riservati al motore. Mantieni la configurazione nel progetto.');
    return;
  }
  const details=add(section,'details','','forma-editor forma-rack');
  add(details,'summary','Modifica catena · riga intera');
  const field=add(details,'fieldset','','forma-field');
  const savedLocks=arr.meta?.roccia_rack?.[id]?.locked || [];
  const gainLocked=!!arr.meta?.roccia_locks?.[id]?.includes('gain');
  const {audio,actions}=store.services;
  const model=store.state.model;
  const lock=new Set(savedLocks), history=[];
  let steps=structuredClone(original);
  let changed=false, originalOn=false, undo, compare, meter, meterText;
  let revision=0, measured=null;
  function reset() {
    revision++;
    measured=null;
    if (changed && store.state.model===model) audio.setLive(id,null);
    if (changed) dialog.dispatchEvent(new CustomEvent('forma-rack',{detail:{id,steps:null}}));
    changed=false;
  }
  dialog.addEventListener('close',reset);
  dialog.addEventListener('forma-close',reset);
  function preview() {
    if (store.state.model!==model) return dialog.close();
    changed=true;
    const sculpt=structuredClone(originalOn?original:steps);
    if (!originalOn && measured?.trim_db) sculpt.push({effect:'gain',params:{db:measured.trim_db}});
    audio.setLive(id,{sculpt},true);
    dialog.dispatchEvent(new CustomEvent('forma-rack',{detail:{
      id,steps:structuredClone(steps),originalOn,trimDb:measured?.trim_db ?? 0,
    }}));
    if (!store.state.playing && row.sound) audio.playHit?.(id,1);
  }
  function remember() {
    history.push({steps:structuredClone(steps),locked:[...lock]});
    if (history.length>60) history.splice(1,1);
  }
  function audition() {
    revision++;
    measured=null;
    originalOn=false;
    compare.textContent='A · Salvata';
    undo.disabled=!history.length;
    meter.disabled=false;
    meter.textContent='Pareggia ascolto';
    meterText.textContent='';
    preview();
  }
  function edit(fn) {
    remember();
    fn();
    paint();
    audition();
  }
  function restore(snapshot) {
    steps=snapshot.steps;
    lock.clear();
    for (const name of snapshot.locked) lock.add(name);
  }
  async function measure() {
    if (measured) return audition();
    const token=++revision;
    meter.disabled=true;
    meterText.textContent='Misuro il campione…';
    const target=model.byId?.get(id);
    let result=null;
    try {
      const buffer=target?.ref && (audio.sampleCached?.(target.ref) || await audio.sample?.(target.ref));
      if (token!==revision) return;
      if (buffer) result=await rackLevel(original,structuredClone(steps),buffer,{
        gain_db:(row.gain_db || 0)+(target.sound_gain_db || 0),
      });
    } catch { /* The sample may be offline. Manual A/B stays available. */ }
    if (token!==revision || !details.open || !dialog.open || store.state.model!==model) return;
    meter.disabled=false;
    if (!result) {
      meterText.textContent='Misura non disponibile. Puoi usare il confronto A/B manuale.';
      return;
    }
    measured=result;
    const signed=v=>(v>0?'+':'')+v.toFixed(1);
    meterText.textContent='RMS B−A '+signed(result.delta_db)+' dB · picco B '+signed(result.peak_db)+
      ' dBFS · solo in ascolto '+signed(result.trim_db)+' dB. Campione '+result.seconds.toFixed(2)+' s, più coda. Esclusi EQ, automazioni, bus e master.';
    meter.textContent='Togli pareggio';
    originalOn=false;
    compare.textContent='A · Salvata';
    preview();
  }
  function paint() {
    field.replaceChildren();
    for (const [i,s] of steps.entries()) {
      const line=add(field,'article');
      add(line,'strong',(i+1)+' · '+names[s.effect]);
      const fixed=savedLocks.includes(s.effect);
      if (fixed || (s.effect==='gain' && gainLocked)) {
        if (fixed) button(line,lock.has(s.effect)?'Sblocca':'Annulla sblocco',()=>edit(()=>{
          if (lock.has(s.effect)) lock.delete(s.effect); else lock.add(s.effect);
        }));
        add(line,'small',s.effect==='gain' && gainLocked ? 'Livello protetto in Tela.' : 'Per modificare sblocca e conferma con Tieni catena.');
        continue;
      }
      button(line,s.bypass?'Attiva':'Bypass',()=>edit(()=>{s.bypass=!s.bypass;}));
      button(line,lock.has(s.effect)?'Sblocca':'Blocca',()=>edit(()=>{
        if(lock.has(s.effect)) lock.delete(s.effect); else lock.add(s.effect);
      }));
      for (const direction of [-1,1]) {
        const neighbor=steps[i+direction];
        if (!neighbor || s.effect==='reverb' || neighbor.effect==='reverb') continue;
        const move=button(line,direction<0?'↑':'↓',()=>edit(()=>{
          steps.splice(i,1);
          steps.splice(i+direction,0,s);
        }));
        move.setAttribute('aria-label',(direction<0?'Anticipa ':'Posticipa ')+names[s.effect]);
      }
      button(line,'Rimuovi',()=>edit(()=>{steps.splice(i,1);lock.delete(s.effect);}));
      const params=add(line,'div','','forma-parameters');
      for (const [k,[label,lo,hi,step,fallback]] of Object.entries(controls[s.effect])) {
        const input=add(add(params,'label',label),'input');
        Object.assign(input,{type:'number',min:lo,max:hi,step,value:s.params?.[k]??fallback});
        let saved=false;
        input.oninput=()=>{
          if(!Number.isFinite(input.valueAsNumber)) return;
          const value=Math.max(lo,Math.min(hi,input.valueAsNumber));
          if (value===(s.params?.[k]??fallback)) return;
          if (!saved) {remember(); saved=true;}
          s.params={...s.params,[k]:value};
          audition();
        };
        input.onchange=()=>{saved=false;input.value=s.params?.[k]??fallback;};
        input.onblur=()=>{saved=false;};
      }
    }
    for (const [effect,label] of Object.entries(names)) {
      if ((effect==='gain' && gainLocked) || steps.some(s=>s.effect===effect)) continue;
      button(field,'+ '+label,()=>edit(()=>{
        const end=steps.length-(steps.at(-1)?.effect==='reverb'?1:0);
        steps.splice(end,0,defaults(effect));
      }));
    }
    add(field,'small','Blocca conserva i valori nei gesti successivi. Il riverbero resta in mandata. Chiudi per annullare.');
    undo=button(field,'Annulla modifica',()=>{
      restore(history.pop());
      paint();
      audition();
    });
    undo.disabled=!history.length;
    compare=button(field,'A · Salvata',()=>{
      originalOn=!originalOn;
      compare.textContent=originalOn?'B · Modifica':'A · Salvata';
      preview();
    });
    meter=button(field,'Pareggia ascolto',measure);
    meterText=add(field,'small','','forma-meter');
    meterText.setAttribute('role','status');
    button(field,'Copia rack',()=>{store.services.formaClipboard=structuredClone(steps);actions.toast?.('Catena copiata');});
    function load(source) {
      try {
        const restored=validateRack(source);
        if (gainLocked && !equal(restored.filter(s=>s.effect==='gain'),original.filter(s=>s.effect==='gain')))
          return actions.toast?.('Livello protetto in Tela.');
        edit(()=>{steps=restored;lock.clear();});
      } catch { actions.toast?.('Preset non valido.'); }
    }
    if (!savedLocks.length && store.services.formaClipboard) button(field,'Incolla',()=>load(store.services.formaClipboard));
    button(field,'Salva preset',()=>{
      const name=window.prompt('Nome del preset')?.trim();
      if (!name) return;
      try {
        localStorage.setItem('roccia.rack.'+name,JSON.stringify(steps));
        actions.toast?.('Preset salvato');
        presets();
      } catch {actions.toast?.('Memoria locale non disponibile.');}
    });
    const library=add(field,'div','','forma-presets');
    function presets() {
      if (savedLocks.length) return;
      library.replaceChildren();
      try {
        const keys=Object.keys(localStorage).filter(k=>k.startsWith('roccia.rack.')).sort();
        if (keys.length) options(library,'Preset',{'':'Scegli…',...Object.fromEntries(keys.map(k=>[k,k.slice(12)]))},'',key=>{
          if (!key) return;
          try {load(JSON.parse(localStorage.getItem(key)));}
          catch {actions.toast?.('Preset non valido.');}
        });
      } catch { /* The browser may have disabled local storage. */ }
    }
    presets();
    button(field,'Tieni catena',()=>{
      if(store.state.model!==model) return dialog.close();
      dialog.dispatchEvent(new Event('forma-close'));
      if(actions.apply('Catena · '+id,a=>{saveSculpt(a,id,steps,{replace:true,locked:[...lock]});return a;})!==null) dialog.close();
    }).className='forma-save';
  }
  details.ontoggle=()=>{
    if (details.open) return paint();
    reset();
    history.length=0;
    originalOn=false;
    restore({steps:structuredClone(original),locked:savedLocks});
  };
}

export function validateRack(source) {
  if (!Array.isArray(source) || source.length>4 || new Set(source.map(s=>s.effect)).size!==source.length) throw Error();
  return source.map((s,i)=>{
    if (!Object.hasOwn(controls,s.effect) || (s.effect==='reverb' && i!==source.length-1)
      || s.bars || (s.mix??1)!==1) throw Error();
    const r=defaults(s.effect);
    for(const [k,[,lo,hi]] of Object.entries(controls[s.effect])) {
      const v=s.params?.[k]??r.params[k];
      if(!Number.isFinite(v) || v<lo || v>hi) throw Error();
      r.params[k]=v;
    }
    if (s.bypass) r.bypass=true;
    return r;
  });
}

const hints = {
  auto:'Il gesto modella la zona e può regolare EQ e catena sulla riga.',
  volume:'Su e giù regoli il livello. Di lato crei una salita o una discesa.',
  body:'Verso l’alto o a destra rinforzi i bassi. Nel verso opposto li alleggerisci.',
  light:'Verso l’alto o a destra apri gli alti. Nel verso opposto li attenui.',
  attack:'Rinforza o smussa il colpo nel punto scelto.',
  tail:'Fai emergere o ritira la parte finale della zona.',
  texture:'A destra aggiungi saturazione. A sinistra ammorbidisci le armoniche alte.',
  space:'Aggiungi una riflessione breve tra i due canali, confinata alla zona.',
  width:'A destra allarghi, a sinistra stringi. In mono allarga per creare lati compatibili con la somma mono.',
  motion:'Modula il volume nella zona. Il verso del gesto sceglie la fase.',
  clean:'Attenua i tratti sotto la soglia. Un gesto più lungo pulisce di più.',
  dynamics:'Verso l’alto o a destra comprimi gli accenti. Nel verso opposto li espandi.',
};

function numeric(parent,label,min,max,step,value,update) {
  const input=add(add(parent,'label',label),'input');
  Object.assign(input,{type:'number',min,max,step,value});
  input.onchange=()=>{
    if (!Number.isFinite(input.valueAsNumber)) input.value=value;
    else {
      const snapped=Math.round(input.valueAsNumber/step)*step;
      input.value=value=+Math.max(min,Math.min(max,snapped)).toFixed(4);
      update(value);
    }
  };
  return input;
}

export function brushPanel(root,settings,{wave,native,change,compare,cancelNative,durationMs,channels,stroke,sourceBuffer}) {
  const active=stroke && zonePanel(root,stroke,sourceBuffer);
  let holder=root;
  if (active) {
    holder=add(root,'details','','forma-editor forma-next');
    add(holder,'summary','Impostazioni del prossimo gesto');
  }
  const field=add(holder,'fieldset','','forma-field forma-brush');
  const notify=()=>{ change?.(); describe(); };
  add(field,'legend','Forma');
  const mode=options(field,'Timbro',{model:'Modella · conserva',explore:'Esplora · varia'},settings.explore?'explore':'model',v=>{
    settings.explore=v==='explore';
    if (settings.explore) settings.tool='auto';
    if (tool) tool.value=settings.tool;
    precision();
    notify();
  });
  let tool;
  if (wave) {
    tool=options(field,'Pennello',tools,settings.tool,v=>{
      settings.tool=v;
      if (v!=='auto') {settings.explore=false;mode.value='model';}
      precision();
      notify();
    });
    numeric(field,'Raggio · ms',0,10000,1,settings.radius,v=>{settings.radius=v;notify();});
  }
  const hint=add(field,'small','','forma-hint');
  const zone=wave && add(field,'output','','forma-zone');
  function describe() {
    hint.textContent=settings.explore ? 'Esplora può cambiare la sorgente. Torna a Modella per conservarla.' :
      wave ? hints[settings.tool] : 'Modella mantiene le sorgenti. Esplora può sostituire fino a due strumenti compatibili.';
    if (!zone) return;
    const local=settings.tool!=='auto';
    const fixed=local && Number.isFinite(settings.centerMs);
    const radius=settings.radius;
    const timing=fixed && radius ?
      Math.max(0,settings.centerMs-radius)+'–'+Math.min(durationMs || Infinity,settings.centerMs+radius)+' ms' :
      (fixed ? 'Centro '+settings.centerMs+' ms' : 'Al tocco')+' · '+(radius?'fino a '+(2*radius)+' ms':'raggio automatico');
    zone.textContent=(local?'Solo zona':'Zona e riga')+' · '+timing;
  }

  if (compare) {
    const ab=button(active?.context || field,'A · Originale',()=>{
      active?.stop();
      const originalOn=compare();
      ab.textContent=originalOn?'B · Prova':'A · Originale';
      root.dispatchEvent(new CustomEvent('forma-compare',{detail:{originalOn}}));
    });
    ab.title='Ascolto del campione pareggiato in RMS, massimo ±12 dB. Gli insert possono cambiare il livello.';
  }
  if (cancelNative) button(field,'Usa subito l’ascolto corrente',cancelNative);
  const details=add(field,'details','','forma-editor forma-precision');
  const summary=add(details,'summary');
  const controls=add(details,'div','','forma-parameters');
  function precision() {
    const local=wave && settings.tool!=='auto';
    summary.textContent=local?'Precisione e stereo':'Impostazioni del gesto';
    controls.replaceChildren();
    if (!local) {
      const box=add(controls,'label','Adatta al suono','forma-check');
      const adapt=add(box,'input');
      Object.assign(adapt,{type:'checkbox',checked:settings.adaptive!==false});
      adapt.onchange=()=>{settings.adaptive=adapt.checked;notify();};
      if (wave && native) options(controls,'Nota synth',{off:'Immediata',on:'Ricalcola in locale'},
        settings.native?'on':'off',v=>{settings.native=v==='on';notify();});
    }
    if (!wave) return;
    const align=options(controls,'Allinea',{relative:'Per forma',time:'Stesso istante',peak:'Al picco'},
      settings.align,v=>{settings.align=v;notify();});
    if (!local) return;
    const cfg=brushParams(settings);
    const center=add(add(controls,'label','Centro · ms'),'input');
    const end=Math.max(0,Math.floor(durationMs || 3600000));
    Object.assign(center,{type:'number',min:0,max:end,step:1,placeholder:'Al tocco',value:settings.centerMs??''});
    align.disabled=Number.isFinite(settings.centerMs);
    center.onchange=()=>{
      if (!Number.isFinite(center.valueAsNumber)) delete settings.centerMs;
      else settings.centerMs=Math.max(0,Math.min(end,Math.round(center.valueAsNumber)));
      center.value=settings.centerMs??'';
      align.disabled=Number.isFinite(settings.centerMs);
      notify();
    };
    numeric(controls,'Intensità · %',0,100,1,cfg.mixPct,v=>{settings.mixPct=v;notify();});
    numeric(controls,'Sfumatura · %',1,100,1,cfg.fadePct,v=>{settings.fadePct=v;notify();});
    const extra=brushExtras[settings.tool];
    if (extra) {
      const [title,lo,hi,step]=extra;
      numeric(controls,title,lo,hi,step,cfg.brushValue,v=>{
        settings.values={...settings.values,[settings.tool]:v};
        notify();
      });
    }
    if (settings.tool!=='width') {
      const channel=options(controls,'Canale',{stereo:'Entrambi',left:'Sinistro',right:'Destro',mid:'Centro · Mid',side:'Lati · Side'},
        cfg.channel,v=>{settings.channel=v;notify();});
      if (channels===1 && cfg.channel==='stereo') channel.disabled=true;
    }
    add(controls,'small','Lascia vuoto il centro per seguire il tocco. La sfumatura indica quanta parte del raggio raccorda la zona al suono originale.');
    button(controls,'Ripristina precisione',()=>{
      for (const k of ['centerMs','mixPct','fadePct','channel']) delete settings[k];
      if (settings.values) delete settings.values[settings.tool];
      settings.align='relative';
      precision();
      notify();
    });
  }
  precision();
  describe();
}

// Both sides run on the same clock. A/B only changes their gains. Stop the
// transport while auditioning the isolated slice and release it on exit.
function regionPlayer({audio,store}) {
  const {model}=store.state;
  let voices=[], resume=false, sound;
  function fade(node,value) {
    const t=audio.ctx.currentTime;
    if (node.cancelAndHoldAtTime) node.cancelAndHoldAtTime(t);
    else node.cancelScheduledValues(t);
    node.linearRampToValueAtTime(value,t+.012);
  }
  function select(side,match) {
    voices.forEach(({gain},i)=>fade(gain.gain,side===i ? (match?sound.matched:sound.raw)[i] : 0));
  }
  function stop(restore=true) {
    for (const {src,gain} of voices) {
      fade(gain.gain,0);
      src.stop(audio.ctx.currentTime+.015);
    }
    voices=[];
    sound=null;
    if (resume && restore && store.state.model===model && !store.state.playing)
      audio.play()?.catch?.(()=>{});
    resume=false;
  }
  function start(next,side,match) {
    const {ctx,masterIn}=audio;
    if (!masterIn || ctx?.state==='closed') throw Error('Ascolto locale non disponibile.');
    audio.unlock?.();
    const restart=resume || store.state.playing;
    stop(false);
    resume=restart;
    if (store.state.playing) audio.stop();
    sound=next;
    const when=ctx.currentTime+.015;
    for (const clip of next.clips) {
      const src=ctx.createBufferSource(), gain=ctx.createGain();
      src.buffer=clip;
      src.loop=true;
      gain.gain.value=0;
      src.connect(gain);
      gain.connect(masterIn);
      src.onended=()=>{src.disconnect();gain.disconnect();};
      src.start(when);
      voices.push({src,gain});
    }
    select(side,match);
  }
  return {start,select,stop,get playing(){return voices.length>0;},get sound(){return sound;}};
}

// Keep the correction independent of the controls for the *next* gesture.
// In a group, untouched fields retain each row's original per-source values.
function zonePanel(dialog,stroke,sourceBuffer) {
  const {point,store,audio}=stroke;
  const {parts}=point;
  const editable=[...parts.values()].every(p=>p.origin?.buffer && p.params.tool && p.params.tool!=='auto');
  let id=parts.has(stroke.id) ? stroke.id : parts.keys().next().value;
  const part=()=>parts.get(id);
  const source=()=>part()?.origin?.buffer || sourceBuffer?.(id);
  if (!part()?.params?.radius || !source() || source().length!==part().buffer.length) return;
  const player=regionPlayer(stroke);
  let changes={}, side=1, disposed=false, announced=false;
  const field=add(dialog,'fieldset','','forma-field forma-zone-editor');
  add(field,'legend','Ultimo gesto');
  const label=add(field,'strong');
  const line=add(field,'div','','forma-transport');
  const play=button(line,'Loop zona',()=>player.playing ? stop() : start());
  const choices=['A · Prima','B · Dopo'].map((name,i)=>button(line,name,()=>{
    side=i;
    if (!player.playing) start();
    else {player.select(side,match.checked);describe();}
  }));
  const match=add(add(field,'label','Pareggia volume','forma-check'),'input');
  Object.assign(match,{type:'checkbox',checked:true});
  match.onchange=()=>{player.select(side,match.checked);describe();};
  const info=add(field,'small','','forma-zone-info');
  info.setAttribute('role','status');
  const detail=editable && add(field,'details','','forma-editor forma-precision');
  const context=add(field,'div','','forma-context');
  add(context,'span','Nel brano');
  function describe() {
    const p=revisedParams(part(),changes);
    const ms=part().buffer.duration*1000;
    label.textContent=id+' · '+(tools[p.tool] || 'Forma')+' · '+Math.round(Math.max(0,p.at-p.radius)*ms)+'–'+
      Math.round(Math.min(1,p.at+p.radius)*ms)+' ms';
    play.textContent=player.playing?'Ferma zona':'Loop zona';
    const mode=player.playing && (side===0?'A':'B');
    if (mode!==announced) {
      announced=mode;
      dialog.dispatchEvent(new CustomEvent('forma-zone',{detail:{active:player.playing,side:side===0?'A':'B'}}));
    }
    for (const [i,b] of choices.entries()) b.setAttribute('aria-pressed',String(side===i));
    const measured=player.sound;
    const level=!match.checked?'Livelli reali':!measured?'Pareggio K':measured.valid ?
      'Correzione B '+measured.trimDb.toFixed(1)+' dB':'Pareggio non disponibile';
    info.textContent='File isolato, prima di EQ e catena · '+level+(measured && measured.length<.4*part().buffer.sampleRate?' · pausa tra i giri':'');
  }
  function stop(restore=true) {
    player.stop(restore);
    describe();
  }
  function start() {
    try {
      player.start(zoneLoop(audio.ctx,part(),source(),changes),side,match.checked);
      describe();
    } catch (e) { stop(); info.textContent=e.message; }
  }
  function paint() {
    describe();
    if (!detail) return;
    detail.replaceChildren();
    add(detail,'summary','Modifica ultimo gesto');
    if (parts.size>1) add(detail,'small','Ascolti '+id+'. Le modifiche riguardano tutte le '+parts.size+' tracce collegate.');
    const form=add(detail,'div','','forma-parameters');
    const p=revisedParams(part(),changes);
    const ms=part().buffer.duration*1000;
    const row=add(detail,'div','','forma-transport');
    button(row,'Ripristina gesto',()=>{
      changes={};
      paint();
      if (player.playing) start();
    });
    const commit=button(row,'Aggiorna gesto',()=>{
      try {
        const updated=reviseStroke(audio.ctx,point,changes);
        stop();
        if (!stroke.replace(updated,point)) throw Error('La prova è cambiata. Riapri Catena.');
        dialog.close();
      } catch (e) { info.textContent=e.message; }
    });
    commit.className='forma-save';
    commit.disabled=!Object.keys(changes).length;
    function revise(key,v) {
      const patch={...changes,[key]:v};
      try {
        for (const item of parts.values()) revisedParams(item,patch);
      } catch (e) {
        paint();
        info.textContent=e.message;
        return;
      }
      changes=patch;
      commit.disabled=false;
      side=1;
      if (player.playing) start();
      else describe();
    }
    const field=(title,key,min,max,step,v)=>numeric(form,title,min,max,step,+v.toFixed(3),x=>revise(key,x));
    field('Centro attuale · ms','centerMs',0,Math.floor(ms),.1,p.at*ms);
    field('Raggio attuale · ms','radiusMs',.1,Math.min(ms,10000),.1,p.radius*ms);
    if (p.tool==='volume') {
      field('Livello al centro · dB','db',-15,7,.1,p.db);
      field('Pendenza · %','slope',-100,100,1,p.tone*100);
    } else field('Azione · %','amount',-100,100,1,brushAmount(p.db,p.tone)*100);
    field('Intensità attuale · %','mixPct',0,100,1,p.mixPct);
    field('Sfumatura attuale · %','fadePct',1,100,1,p.fadePct);
    const extra=brushExtras[p.tool];
    if (extra) field(extra[0],'brushValue',extra[1],extra[2],extra[3],p.brushValue);
    if (p.tool!=='width' && source().numberOfChannels>1) {
      options(form,'Canale attuale',{stereo:'Entrambi',left:'Sinistro',right:'Destro',mid:'Centro · Mid',side:'Lati · Side'},
        p.channel,v=>revise('channel',v));
    }
    add(detail,'small','Aggiorna sostituisce il gesto in prova. Tab lo conferma in Suono. Chiudi per lasciare il gesto com’era.');
  }
  const track=e=>{
    if (disposed || !parts.has(e.detail.id) || e.detail.id===id) return;
    id=e.detail.id;
    paint();
    if (player.playing) start();
  };
  const dispose=()=>{
    if (disposed) return;
    disposed=true;
    dialog.removeEventListener('forma-track',track);
    for (const off of listeners) off?.();
    player.stop();
  };
  const invalidate=()=>{dispose();dialog.close();};
  const listeners=[
    store.on?.('playing',v=>{if (v && player.playing) stop(false);}),
    store.on?.('selection',invalidate),store.on?.('model',invalidate),
  ];
  dialog.addEventListener('forma-track',track);
  dialog.addEventListener('forma-close',dispose);
  dialog.addEventListener('close',dispose);
  paint();
  return {context,stop};
}
