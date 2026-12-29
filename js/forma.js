import { t as ui } from './lingua.js';
// The choice belongs to the mounted sound view, never to the next project.
import { savedSculpt, saveSculpt, sculptBlock, equal } from './gesto.js';
import { rackLevel } from './sculpt-live.js';
import { brushAmount, brushExtras, brushParams, reviseStroke, revisedParams, zoneLoop } from './forma-dsp.js';
export { localEdit, matchDb, brushParams } from './forma-dsp.js';

export function brushSettings() {
  return {explore:false, radius:0, tool:'auto', native:false, align:'relative'};
}

export const tools={auto:ui('Forma completa', 'Full shape'),volume:'Volume',body:ui('Corpo', 'Body'),light:ui('Luce', 'Brightness'),attack:ui('Attacco', 'Attack'),tail:ui('Coda', 'Tail'),
  texture:ui('Materia', 'Texture'),space:ui('Spazio · eco breve', 'Space · short echo'),width:ui('Ampiezza stereo', 'Stereo width'),motion:ui('Movimento · tremolo', 'Movement · tremolo'),clean:ui('Pulizia · soglia', 'Clean · threshold'),dynamics:ui('Dinamica · accenti', 'Dynamics · accents')};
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
  compressor:{threshold_db:[ui('Soglia dB', 'Threshold dB'),-80,0,.1,-18],ratio:[ui('Rapporto', 'Ratio'),1,20,.1,3],attack_ms:[ui('Attacco ms', 'Attack ms'),.1,500,.1,12],release_ms:[ui('Rilascio ms', 'Release ms'),1,1000,1,90]},
  gain:{db:[ui('Livello dB', 'Level dB'),-80,24,.1,0]},
  reverb:{room:[ui('Stanza', 'Room'),0,1,.01,.45],wet:[ui('Mandata', 'Send'),0,1,.01,.1],damping:[ui('Smorzamento', 'Damping'),0,1,.01,.55],hp:[ui('Taglio Hz', 'Cutoff Hz'),20,5000,1,240]}
};
const names={saturate:ui('Saturazione', 'Saturation'),compressor:ui('Compressore', 'Compressor'),gain:ui('Livello', 'Level'),reverb:ui('Riverbero', 'Reverb')};
const defaults=effect=>({effect,params:Object.fromEntries(Object.entries(controls[effect]).map(([k,a])=>[k,a[4]]))});

export function rackEditor(section,dialog,store,id,arr,trial) {
  const row=arr.tracks.find(t=>t.id===id);
  if (!row) return;
  const block=sculptBlock(arr,id);
  if (arr.meta?.roccia_locks?.[id]?.includes('inserts')) {
    add(section,'small',ui('Effetti bloccati · sblocca in Tela → Azioni → Alternative e blocchi.', 'Effects locked · unlock in Canvas → Actions → Alternatives and locks.'));
    return;
  }
  if (trial || store.state.version==='live') return;
  if (!block && arr.meta?.roccia_sculpt?.[id]?.length) {
    add(section,'small',ui('Catena cambiata o ambigua · verifica gli insert prima di modificare Forma.', 'Chain changed or ambiguous · check inserts before editing the shape.'));
    return;
  }
  const original=structuredClone(savedSculpt(arr,id) || []);
  if (original.some(s=>!Object.hasOwn(controls,s.effect) || s.bars || (s.mix??1)!==1) ||
      new Set(original.map(s=>s.effect)).size !== original.length) {
    add(section,'small',ui('Catena con effetti ripetuti, parziali o riservati al motore. Mantieni la configurazione nel progetto.', 'This chain has duplicate, partial or engine-only effects. Keep the project settings.'));
    return;
  }
  const details=add(section,'details','','forma-editor forma-rack');
  add(details,'summary',ui('Modifica catena · riga intera', 'Edit chain · entire row'));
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
    compare.textContent=ui('A · Salvata', 'A · Saved');
    undo.disabled=!history.length;
    meter.disabled=false;
    meter.textContent=ui('Pareggia ascolto', 'Match levels');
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
    meterText.textContent=ui('Misuro il campione…', 'Measuring sample…');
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
      meterText.textContent=ui('Misura non disponibile. Puoi usare il confronto A/B manuale.', 'Measurement unavailable. Try manual A/B comparison.');
      return;
    }
    measured=result;
    const signed=v=>(v>0?'+':'')+v.toFixed(1);
    meterText.textContent='RMS B−A '+signed(result.delta_db)+ui(' dB · picco B ', ' dB · B peak ')+signed(result.peak_db)+
      ' dBFS · solo in ascolto '+signed(result.trim_db)+' dB. Campione '+result.seconds.toFixed(2)+' s, più coda. Esclusi EQ, automazioni, bus e master.';
    meter.textContent=ui('Togli pareggio', 'Disable matching');
    originalOn=false;
    compare.textContent=ui('A · Salvata', 'A · Saved');
    preview();
  }
  function paint() {
    field.replaceChildren();
    for (const [i,s] of steps.entries()) {
      const line=add(field,'article');
      add(line,'strong',(i+1)+' · '+names[s.effect]);
      const fixed=savedLocks.includes(s.effect);
      if (fixed || (s.effect==='gain' && gainLocked)) {
        if (fixed) button(line,lock.has(s.effect)?ui('Sblocca', 'Unlock'):ui('Annulla sblocco', 'Undo unlock'),()=>edit(()=>{
          if (lock.has(s.effect)) lock.delete(s.effect); else lock.add(s.effect);
        }));
        add(line,'small',s.effect==='gain' && gainLocked ? ui('Livello protetto in Tela.', 'Level locked in Canvas.') : ui('Per modificare sblocca e conferma con Tieni catena.', 'Unlock to edit and confirm with Keep chain.'));
        continue;
      }
      button(line,s.bypass?ui('Attiva', 'Enable'):'Bypass',()=>edit(()=>{s.bypass=!s.bypass;}));
      button(line,lock.has(s.effect)?ui('Sblocca', 'Unlock'):ui('Blocca', 'Lock'),()=>edit(()=>{
        if(lock.has(s.effect)) lock.delete(s.effect); else lock.add(s.effect);
      }));
      for (const direction of [-1,1]) {
        const neighbor=steps[i+direction];
        if (!neighbor || s.effect==='reverb' || neighbor.effect==='reverb') continue;
        const move=button(line,direction<0?'↑':'↓',()=>edit(()=>{
          steps.splice(i,1);
          steps.splice(i+direction,0,s);
        }));
        move.setAttribute('aria-label',(direction<0?ui('Anticipa ', 'Move up '):ui('Posticipa ', 'Move down '))+names[s.effect]);
      }
      button(line,ui('Rimuovi', 'Remove'),()=>edit(()=>{steps.splice(i,1);lock.delete(s.effect);}));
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
    add(field,'small',ui('Blocca conserva i valori nei gesti successivi. Il riverbero resta in mandata. Chiudi per annullare.', 'Lock keeps these settings during later gestures. Reverb stays on a send. Close to cancel.'));
    undo=button(field,ui('Annulla modifica', 'Undo edit'),()=>{
      restore(history.pop());
      paint();
      audition();
    });
    undo.disabled=!history.length;
    compare=button(field,ui('A · Salvata', 'A · Saved'),()=>{
      originalOn=!originalOn;
      compare.textContent=originalOn?ui('B · Modifica', 'B · Edit'):ui('A · Salvata', 'A · Saved');
      preview();
    });
    meter=button(field,ui('Pareggia ascolto', 'Match levels'),measure);
    meterText=add(field,'small','','forma-meter');
    meterText.setAttribute('role','status');
    button(field,ui('Copia rack', 'Copy rack'),()=>{store.services.formaClipboard=structuredClone(steps);actions.toast?.(ui('Catena copiata', 'Chain copied'));});
    function load(source) {
      try {
        const restored=validateRack(source);
        if (gainLocked && !equal(restored.filter(s=>s.effect==='gain'),original.filter(s=>s.effect==='gain')))
          return actions.toast?.(ui('Livello protetto in Tela.', 'Level locked in Canvas.'));
        edit(()=>{steps=restored;lock.clear();});
      } catch { actions.toast?.(ui('Preset non valido.', 'Invalid preset.')); }
    }
    if (!savedLocks.length && store.services.formaClipboard) button(field,ui('Incolla', 'Paste'),()=>load(store.services.formaClipboard));
    button(field,ui('Salva preset', 'Save preset'),()=>{
      const name=window.prompt(ui('Nome del preset', 'Preset name'))?.trim();
      if (!name) return;
      try {
        localStorage.setItem('roccia.rack.'+name,JSON.stringify(steps));
        actions.toast?.(ui('Preset salvato', 'Preset saved'));
        presets();
      } catch {actions.toast?.(ui('Memoria locale non disponibile.', 'Local storage unavailable.'));}
    });
    const library=add(field,'div','','forma-presets');
    function presets() {
      if (savedLocks.length) return;
      library.replaceChildren();
      try {
        const keys=Object.keys(localStorage).filter(k=>k.startsWith('roccia.rack.')).sort();
        if (keys.length) options(library,'Preset',{'':ui('Scegli…', 'Choose…'),...Object.fromEntries(keys.map(k=>[k,k.slice(12)]))},'',key=>{
          if (!key) return;
          try {load(JSON.parse(localStorage.getItem(key)));}
          catch {actions.toast?.(ui('Preset non valido.', 'Invalid preset.'));}
        });
      } catch { /* The browser may have disabled local storage. */ }
    }
    presets();
    button(field,ui('Tieni catena', 'Keep chain'),()=>{
      if(store.state.model!==model) return dialog.close();
      dialog.dispatchEvent(new Event('forma-close'));
      if(actions.apply(ui('Catena · ', 'Chain · ')+id,a=>{saveSculpt(a,id,steps,{replace:true,locked:[...lock]});return a;})!==null) dialog.close();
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
  auto:ui('Il gesto modella la zona e può regolare EQ e catena sulla riga.', 'Shape the region and adjust EQ and effects on the row.'),
  volume:ui('Su e giù regoli il livello. Di lato crei una salita o una discesa.', 'Drag up or down to set level. Drag sideways to fade in or out.'),
  body:ui('Verso l’alto o a destra rinforzi i bassi. Nel verso opposto li alleggerisci.', 'Drag up or right to boost bass, down or left to reduce it.'),
  light:ui('Verso l’alto o a destra apri gli alti. Nel verso opposto li attenui.', 'Drag up or right to boost treble, down or left to reduce it.'),
  attack:ui('Rinforza o smussa il colpo nel punto scelto.', 'Sharpen or soften the attack at this point.'),
  tail:ui('Fai emergere o ritira la parte finale della zona.', 'Bring out or soften the end of the region.'),
  texture:ui('A destra aggiungi saturazione. A sinistra ammorbidisci le armoniche alte.', 'Drag right for saturation or left to soften upper harmonics.'),
  space:ui('Aggiungi una riflessione breve tra i due canali, confinata alla zona.', 'Add a short reflection between channels in this region.'),
  width:ui('A destra allarghi, a sinistra stringi. In mono allarga per creare lati compatibili con la somma mono.', 'Drag right to widen or left to narrow. Widen a mono signal to create mono-compatible sides.'),
  motion:ui('Modula il volume nella zona. Il verso del gesto sceglie la fase.', 'Modulate volume in this region. Drag direction sets the phase.'),
  clean:ui('Attenua i tratti sotto la soglia. Un gesto più lungo pulisce di più.', 'Reduce sound below the threshold. Drag farther for stronger reduction.'),
  dynamics:ui('Verso l’alto o a destra comprimi gli accenti. Nel verso opposto li espandi.', 'Drag up or right to compress accents, down or left to expand them.'),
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
    add(holder,'summary',ui('Impostazioni del prossimo gesto', 'Next gesture settings'));
  }
  const field=add(holder,'fieldset','','forma-field forma-brush');
  const notify=()=>{ change?.(); describe(); };
  add(field,'legend',ui('Forma', 'Shape'));
  const mode=options(field,ui('Timbro', 'Tone'),{model:ui('Modella · conserva', 'Shape · preserve'),explore:ui('Esplora · varia', 'Explore · vary')},settings.explore?'explore':'model',v=>{
    settings.explore=v==='explore';
    if (settings.explore) settings.tool='auto';
    if (tool) tool.value=settings.tool;
    precision();
    notify();
  });
  let tool;
  if (wave) {
    tool=options(field,ui('Pennello', 'Brush'),tools,settings.tool,v=>{
      settings.tool=v;
      if (v!=='auto') {settings.explore=false;mode.value='model';}
      precision();
      notify();
    });
    numeric(field,ui('Raggio · ms', 'Radius · ms'),0,10000,1,settings.radius,v=>{settings.radius=v;notify();});
  }
  const hint=add(field,'small','','forma-hint');
  const zone=wave && add(field,'output','','forma-zone');
  function describe() {
    hint.textContent=settings.explore ? ui('Esplora può cambiare la sorgente. Torna a Modella per conservarla.', 'Explore can change the source. Switch back to Shape to keep it.') :
      wave ? hints[settings.tool] : ui('Modella mantiene le sorgenti. Esplora può sostituire fino a due strumenti compatibili.', 'Shape keeps the sources. Explore can replace up to two compatible instruments.');
    if (!zone) return;
    const local=settings.tool!=='auto';
    const fixed=local && Number.isFinite(settings.centerMs);
    const radius=settings.radius;
    const timing=fixed && radius ?
      Math.max(0,settings.centerMs-radius)+'–'+Math.min(durationMs || Infinity,settings.centerMs+radius)+' ms' :
      (fixed ? ui('Centro ', 'Center ')+settings.centerMs+' ms' : ui('Al tocco', 'At touch'))+' · '+(radius?ui('fino a ', 'up to ')+(2*radius)+' ms':ui('raggio automatico', 'automatic radius'));
    zone.textContent=(local?ui('Solo zona', 'Region only'):ui('Zona e riga', 'Region and row'))+' · '+timing;
  }

  if (compare) {
    const ab=button(active?.context || field,ui('A · Originale', 'A · Original'),()=>{
      active?.stop();
      const originalOn=compare();
      ab.textContent=originalOn?ui('B · Prova', 'B · Preview'):ui('A · Originale', 'A · Original');
      root.dispatchEvent(new CustomEvent('forma-compare',{detail:{originalOn}}));
    });
    ab.title=ui('Ascolto del campione pareggiato in RMS, massimo ±12 dB. Gli insert possono cambiare il livello.', 'Sample matched by RMS, up to ±12 dB. Inserts can change the level.');
  }
  if (cancelNative) button(field,ui('Usa subito l’ascolto corrente', 'Use current preview'),cancelNative);
  const details=add(field,'details','','forma-editor forma-precision');
  const summary=add(details,'summary');
  const controls=add(details,'div','','forma-parameters');
  function precision() {
    const local=wave && settings.tool!=='auto';
    summary.textContent=local?ui('Precisione e stereo', 'Precision and stereo'):ui('Impostazioni del gesto', 'Gesture settings');
    controls.replaceChildren();
    if (!local) {
      const box=add(controls,'label',ui('Adatta al suono', 'Adapt to sound'),'forma-check');
      const adapt=add(box,'input');
      Object.assign(adapt,{type:'checkbox',checked:settings.adaptive!==false});
      adapt.onchange=()=>{settings.adaptive=adapt.checked;notify();};
      if (wave && native) options(controls,ui('Nota synth', 'Synth note'),{off:ui('Immediata', 'Instant'),on:ui('Ricalcola in locale', 'Recalculate locally')},
        settings.native?'on':'off',v=>{settings.native=v==='on';notify();});
    }
    if (!wave) return;
    const align=options(controls,ui('Allinea', 'Align'),{relative:ui('Per forma', 'By shape'),time:ui('Stesso istante', 'Same instant'),peak:ui('Al picco', 'At peak')},
      settings.align,v=>{settings.align=v;notify();});
    if (!local) return;
    const cfg=brushParams(settings);
    const center=add(add(controls,'label',ui('Centro · ms', 'Center · ms')),'input');
    const end=Math.max(0,Math.floor(durationMs || 3600000));
    Object.assign(center,{type:'number',min:0,max:end,step:1,placeholder:ui('Al tocco', 'At touch'),value:settings.centerMs??''});
    align.disabled=Number.isFinite(settings.centerMs);
    center.onchange=()=>{
      if (!Number.isFinite(center.valueAsNumber)) delete settings.centerMs;
      else settings.centerMs=Math.max(0,Math.min(end,Math.round(center.valueAsNumber)));
      center.value=settings.centerMs??'';
      align.disabled=Number.isFinite(settings.centerMs);
      notify();
    };
    numeric(controls,ui('Intensità · %', 'Intensity · %'),0,100,1,cfg.mixPct,v=>{settings.mixPct=v;notify();});
    numeric(controls,ui('Sfumatura · %', 'Fade · %'),1,100,1,cfg.fadePct,v=>{settings.fadePct=v;notify();});
    const extra=brushExtras[settings.tool];
    if (extra) {
      const [title,lo,hi,step]=extra;
      numeric(controls,title,lo,hi,step,cfg.brushValue,v=>{
        settings.values={...settings.values,[settings.tool]:v};
        notify();
      });
    }
    if (settings.tool!=='width') {
      const channel=options(controls,ui('Canale', 'Channel'),{stereo:ui('Entrambi', 'Both'),left:ui('Sinistro', 'Left'),right:ui('Destro', 'Right'),mid:ui('Centro · Mid', 'Mid'),side:ui('Lati · Side', 'Side')},
        cfg.channel,v=>{settings.channel=v;notify();});
      if (channels===1 && cfg.channel==='stereo') channel.disabled=true;
    }
    add(controls,'small',ui('Lascia vuoto il centro per seguire il tocco. La sfumatura indica quanta parte del raggio raccorda la zona al suono originale.', 'Leave the center empty to follow your touch. Fade sets how much of the radius blends into the original sound.'));
    button(controls,ui('Ripristina precisione', 'Reset precision'),()=>{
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
    if (!masterIn || ctx?.state==='closed') throw Error(ui('Ascolto locale non disponibile.', 'Local playback unavailable.'));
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
  add(field,'legend',ui('Ultimo gesto', 'Last gesture'));
  const label=add(field,'strong');
  const line=add(field,'div','','forma-transport');
  const play=button(line,ui('Loop zona', 'Loop region'),()=>player.playing ? stop() : start());
  const choices=[ui('A · Prima', 'A · Before'),ui('B · Dopo', 'B · After')].map((name,i)=>button(line,name,()=>{
    side=i;
    if (!player.playing) start();
    else {player.select(side,match.checked);describe();}
  }));
  const match=add(add(field,'label',ui('Pareggia volume', 'Match levels'),'forma-check'),'input');
  Object.assign(match,{type:'checkbox',checked:true});
  match.onchange=()=>{player.select(side,match.checked);describe();};
  const info=add(field,'small','','forma-zone-info');
  info.setAttribute('role','status');
  const detail=editable && add(field,'details','','forma-editor forma-precision');
  const context=add(field,'div','','forma-context');
  add(context,'span',ui('Nel brano', 'In song'));
  function describe() {
    const p=revisedParams(part(),changes);
    const ms=part().buffer.duration*1000;
    label.textContent=id+' · '+(tools[p.tool] || ui('Forma', 'Shape'))+' · '+Math.round(Math.max(0,p.at-p.radius)*ms)+'–'+
      Math.round(Math.min(1,p.at+p.radius)*ms)+' ms';
    play.textContent=player.playing?ui('Ferma zona', 'Stop region'):ui('Loop zona', 'Loop region');
    const mode=player.playing && (side===0?'A':'B');
    if (mode!==announced) {
      announced=mode;
      dialog.dispatchEvent(new CustomEvent('forma-zone',{detail:{active:player.playing,side:side===0?'A':'B'}}));
    }
    for (const [i,b] of choices.entries()) b.setAttribute('aria-pressed',String(side===i));
    const measured=player.sound;
    const level=!match.checked?ui('Livelli reali', 'Actual levels'):!measured?ui('Pareggio K', 'K-weighted match'):measured.valid ?
      ui('Correzione B ', 'B adjustment ')+measured.trimDb.toFixed(1)+' dB':ui('Pareggio non disponibile', 'Matching unavailable');
    info.textContent=ui('File isolato, prima di EQ e catena · ', 'Isolated file before EQ and effects · ')+level+(measured && measured.length<.4*part().buffer.sampleRate?ui(' · pausa tra i giri', ' · pause between loops'):'');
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
    add(detail,'summary',ui('Modifica ultimo gesto', 'Edit last gesture'));
    if (parts.size>1) add(detail,'small',ui('Ascolti ', 'Previewing ')+id+ui('. Le modifiche riguardano tutte le ', '. Edits affect all ')+parts.size+ui(' tracce collegate.', ' linked tracks.'));
    const form=add(detail,'div','','forma-parameters');
    const p=revisedParams(part(),changes);
    const ms=part().buffer.duration*1000;
    const row=add(detail,'div','','forma-transport');
    button(row,ui('Ripristina gesto', 'Reset gesture'),()=>{
      changes={};
      paint();
      if (player.playing) start();
    });
    const commit=button(row,ui('Aggiorna gesto', 'Update gesture'),()=>{
      try {
        const updated=reviseStroke(audio.ctx,point,changes);
        stop();
        if (!stroke.replace(updated,point)) throw Error(ui('La prova è cambiata. Riapri Catena.', 'Preview changed. Reopen Chain.'));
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
    field(ui('Centro attuale · ms', 'Current center · ms'),'centerMs',0,Math.floor(ms),.1,p.at*ms);
    field(ui('Raggio attuale · ms', 'Current radius · ms'),'radiusMs',.1,Math.min(ms,10000),.1,p.radius*ms);
    if (p.tool==='volume') {
      field(ui('Livello al centro · dB', 'Center level · dB'),'db',-15,7,.1,p.db);
      field(ui('Pendenza · %', 'Slope · %'),'slope',-100,100,1,p.tone*100);
    } else field(ui('Azione · %', 'Amount · %'),'amount',-100,100,1,brushAmount(p.db,p.tone)*100);
    field(ui('Intensità attuale · %', 'Current intensity · %'),'mixPct',0,100,1,p.mixPct);
    field(ui('Sfumatura attuale · %', 'Current fade · %'),'fadePct',1,100,1,p.fadePct);
    const extra=brushExtras[p.tool];
    if (extra) field(extra[0],'brushValue',extra[1],extra[2],extra[3],p.brushValue);
    if (p.tool!=='width' && source().numberOfChannels>1) {
      options(form,ui('Canale attuale', 'Current channel'),{stereo:ui('Entrambi', 'Both'),left:ui('Sinistro', 'Left'),right:ui('Destro', 'Right'),mid:ui('Centro · Mid', 'Mid'),side:ui('Lati · Side', 'Side')},
        p.channel,v=>revise('channel',v));
    }
    add(detail,'small',ui('Aggiorna sostituisce il gesto in prova. Tab lo conferma in Suono. Chiudi per lasciare il gesto com’era.', 'Update replaces the previewed gesture. Press Tab to confirm in Sound. Close to leave it unchanged.'));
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
