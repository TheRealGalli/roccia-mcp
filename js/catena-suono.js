import { busEditor } from './compressione.js';
import { tools, brushPanel, rackEditor } from './forma.js';
import { sculptBlock } from './gesto.js';
import { brushExtras } from './forma-dsp.js';
import { liveStage } from './sculpt-live.js';
import { bands } from './frequenze.js';

const num = n => Number.isFinite(n) ? String(+n.toFixed(2)).replace('.',',') : '—';
const signed = n => (n>0 ? '+' : '')+num(n);
const families = {kick:'Cassa',hat:'Hi-hat',snare:'Rullante',clap:'Clap',shaker:'Shaker',
  bass:'Basso',voice:'Voce',melody:'Melodia',perc:'Percussioni',cymbal:'Piatti',fx:'Effetti',stem:'Audio',sample:'Campione'};
const zone = hz => bands.find(b => hz < b.max) || bands.at(-1);

export function chainLines(strip, saved, trial) {
  const {lp,hp,q,qh,send,eq,gdb,pan,vol,pa,bake,maxS,sampleGain,semis}=strip;
  const lines=[];
  const add=(name,value,color)=>lines.push({name,value,color});
  const auto=strip.autoMix;
  if (auto?.master) {
    const row=(name,text)=>add('Auto · '+name,text,'#ff7326');
    row(auto.family,'Passa-alto '+auto.hp_hz+' Hz · espansione fino a '+auto.gate.depth_db+' dB');
    row('Livellamento','±'+num(auto.leveler.max_gain_db)+' dB');
    for (const [hz,g] of auto.eq) row('EQ',hz+' Hz · '+num(g)+' dB');
    row('Compressore',num(auto.compressor.threshold_db)+' dB · '+num(auto.compressor.ratio)+'∶1');
    row('De-esser',auto.deess.hz+' Hz · fino a −'+num(auto.deess.max_db)+' dB');
    if (auto.drive>1) row('Saturazione','Drive ×'+num(auto.drive));
    if (auto.delay.mix) row('Delay',Math.round(auto.delay.seconds*1000)+' ms · '+num(auto.delay.mix*100)+' %');
    if (auto.room.wet) row('Ambiente',num(auto.room.decay_s)+' s · '+num(auto.room.wet*100)+' %');
    if (auto.duck_db) row('Spazio nella base','2 kHz · fino a −'+num(auto.duck_db)+' dB');
    row('Master','Compressione '+num(auto.master.glue.ratio)+'∶1 · margine '+num(auto.master_trim_db)+' dB · limiter');
  }
  for (const [hz,db,width] of eq) {
    if (!db) continue;
    const b=zone(hz);
    add(b.label+' · EQ',num(hz)+' Hz   '+(db>0?'+':'')+num(db)+' dB   Q '+num(width),b.color);
  }
  if (hp!=null) add('Passa-alto',num(hp)+' Hz   Q '+num(qh),zone(hp).color);
  if (lp!=null) add('Passa-basso',num(lp)+' Hz   Q '+num(q),zone(lp).color);
  if (send>0) add('Riverbero','Mandata '+num(send*100)+' %');
  if (bake) add('Prova',bake.effetto+'  '+Object.entries(bake.parametri || {}).map(([k,v])=>k+' '+v).join(' · '));
  if (semis) add('Altezza',num(semis)+' semitoni');
  if (maxS && maxS<3600) add('Durata massima',num(maxS*1000)+' ms');
  if (sampleGain) add('Campione',num(sampleGain)+' dB');
  for (const [label,steps] of [['Nel file',saved && saved.ref===strip.ref && saved.strokes],['Prova',trial]]) {
    if (!Array.isArray(steps)) continue;
    for (const p of steps) {
      if (!p) continue;
      if (p.trim) add(label,'Taglio '+(p.trim==='start'?'inizio':'coda')+' · '+num(p.frames*1000/p.sampleRate)+' ms');
      else if(p.tool && p.tool!=='auto') add(label,(tools[p.tool] || p.tool)+' · '+num(p.at*100)+' % · solo nella zona');
      else if (p.tone!=null) add(label,'Zona '+num(p.at*100)+' % · '+num(p.db)+' dB · colore '+num(p.tone)+
        (p.db>0?' · saturazione':'')+' · controllo picchi');
      else add(label,'Modifica locale');
      if (p.channel && p.tool!=='auto') {
        const channel=({left:'Sinistro',right:'Destro',mid:'Mid',side:'Side',stereo:'Entrambi'})[p.channel];
        add('Canali',channel+' · intensità '+num(p.mixPct)+' % · sfumatura '+num(p.fadePct)+' %');
      }
      if (Number.isFinite(p.brushValue) && brushExtras[p.tool]) add(brushExtras[p.tool][0],num(p.brushValue));
      if (p.adaptive) {
        const a=p.adaptive;
        add('Adattamento',a.why+' · picco iniziale '+num(a.peakDb)+' dBFS · cresta '+num(a.crestDb)+' dB');
        if (a.trimDb) add('Correzione rack',signed(a.trimDb)+' dB');
        if (a.sourceTrimDb) add('Correzione zona',signed(a.sourceTrimDb)+' dB');
      }
      if (p.controls) {
        const c=p.controls;
        add('Filtro locale',num(c.cutoff)+' Hz · Q '+num(c.resonance)+' · drive '+num(c.drive));
        if (c.attack) add('Transiente',num(c.attack*100)+' %');
        if (c.chorus) add('Chorus',num(c.chorus*100)+' %');
      }
      if (p.patchRef) add('Preset',p.patchRef.split('/').pop());
      if (p.nativeRequested && !p.native) add('Sintesi','Anteprima locale');
      if (p.native) add('Nota nativa',p.preset || 'Synth');
      if (p.native) for (const [key,value] of Object.entries(p.native)) add(key,num(value));
    }
  }
  add('Livello', num(gdb)+' dB'+(vol!==1?' · automazione '+num(20*Math.log10(vol))+' dB':'')+
    ' · pan '+(pan?num(Math.abs(pan)*100)+' % '+(pan<0?'S':'D'):'centro')+
    (pa.some(v=>v!==1)?' · bilanciamento automatico S/D '+pa.map(num).join('/'):''));
  for (const step of strip.sculpt || []) {
    if (!liveStage(step)) continue;
    const {effect,params:p={}}=step;
    if (effect==='saturate' && p.drive>1) add('Saturazione','Drive ×'+num(p.drive));
    if (effect==='compressor') add('Compressore',num(p.threshold_db ?? -18)+' dB · rapporto '+num(Math.min(20,p.ratio ?? 3))+
      '∶1 · attacco '+num(p.attack_ms ?? 12)+' ms · rilascio '+num(Math.min(1000,p.release_ms ?? 90))+' ms');
    if (effect==='gain') add('Compensazione',num(p.db ?? 0)+' dB');
    if (effect==='reverb' && p.wet>0) add('Riverbero', 'Stanza '+num(p.room*100)+' % · smorzamento '+
      num(p.damping*100)+' % · passa-alto '+num(p.hp)+' Hz · mandata '+num(p.wet*100)+' %');
  }
  return lines;
}

// The project specifies bus processing for the next render. Never present
// these settings as inserts in the browser's real-time signal path.
export function renderLines(arr,buses) {
  const lines=[];
  const selected=new Set(buses);
  for (const sc of [arr.sidechain || []].flat()) {
    for (const bus of sc.to || []) if (selected.has(bus)) lines.push(['Sidechain',
      sc.from.join(' + ')+' → '+bus+' · '+num(sc.db)+' dB · '+(sc.release_ms ?? 140)+' ms']);
  }
  for (const stop of arr.tape_stops || []) {
    const targets=[...selected].filter(name=>stop.buses?.length ? stop.buses.includes(name) : !['fx','sd'].includes(name));
    if (targets.length) lines.push(['Arresto del nastro',targets.join(' + ')+' · battuta '+num(stop.bar)]);
  }
  for (const bus of selected) {
    const b=arr.buses?.[bus];
    if (!b) continue;
    const fx=[];
    if (b.compressor) fx.push('compressione della somma '+num(b.compressor.threshold_db ?? -18)+' dB '+num(b.compressor.ratio ?? 2)+'∶1');
    if (b.hp) fx.push('passa-alto '+b.hp+' Hz');
    if (b.lp) fx.push('passa-basso '+b.lp+' Hz');
    if (b.reverb) fx.push('riverbero '+(b.reverb.ir?.split('/').pop() || 'stanza')+
      (b.reverb.wet!=null?' '+num(b.reverb.wet*100)+' %':''));
    for (const [hz,db,q] of b.eq || []) fx.push(zone(hz).label+' '+hz+' Hz '+num(db)+' dB Q '+num(q));
    if (b.saturate>1) fx.push('saturazione ×'+num(b.saturate));
    if (b.density) fx.push('Density2');
    if (b.ott) fx.push('OTT');
    if (b.wide) fx.push('stereo '+num(b.wide.db ?? 3)+' dB sopra '+(b.wide.above ?? 1500)+' Hz');
    if (b.mono_below) fx.push('mono sotto '+b.mono_below+' Hz');
    if (fx.length) lines.push([bus,fx.join(' · ')]);
  }
  const master=arr.master || {};
  for (const [i,s] of (master.inserts || []).entries()) {
    lines.push(['Master · '+(i+1),stageName(s)+' · '+(bypassed(s)?'Escluso':'Motore')+scope(s)]);
  }
  lines.push(['Master','Passa-alto 25 Hz · '+(master.glue?'compressione · ':'')+
    (master.console===false?'':'Console7Buss se disponibile · ')+'soft clip · limiter · '+
    num(master.lufs ?? -9)+' LUFS · tetto '+num(master.ceiling_db ?? -1)+' dB']);
  return lines;
}

const names={
  gain:'Livello',compressor:'Compressore',saturate:'Saturazione',reverb:'Riverbero',
  eq:'EQ',highpass:'Passa-alto',lowpass:'Passa-basso',delay:'Eco',vocal_level:'Livellamento',
  pitch_correct:'Intonazione',edit_audio:'Montaggio',vocal_double:'Raddoppio',deess:'De-esser'
};
const stageName=s=>s.effect==='plugin' ? s.params?.name || 'Plug-in' : names[s.effect] || s.effect;
const bypassed=s=>s.bypass || s.mix===0;
const scope=s=>(s.bars ? ' · battute '+s.bars.map(num).join('–')+' (fine esclusa)' : '')+
  (s.mix>0 && s.mix<1?' · mix '+num(100*s.mix)+' %':'');
const modes={native:'Motore',approx:'Stima live',direct:'Live',baked:'Nel file',off:'Escluso'};

// Show saved processing in engine order, including inserts before and
// after Forma. The live snapshot remains separate throughout a trial.
export function signalPath(arr,id) {
  const track=arr.tracks?.find(t=>t.id===id);
  if (!track) return null;
  const meta=arr.meta || {}, rack=meta.roccia_rack?.[id];
  const ref=track.stem || arr.sounds?.[track.sound]?.file;
  const baked=ref && (meta.roccia_forme?.[id]?.ref===ref || !!meta.voice_edits?.[ref]);
  const stages=[], block=sculptBlock(arr,id);
  const post=block && rack?.order==='post_eq';
  const inserts=track.inserts || [];
  const split=post ? block.index : inserts.length;
  const stale=!block && !!meta.roccia_sculpt?.[id]?.length;
  const legacy=!!block && !post;
  stages.push({label:track.stem?'Registrazione / audio':'Campione',mode:baked?'baked':'direct',
    detail:[ref?.split('/').pop(),baked?'Modifiche già applicate':''].filter(Boolean).join(' · ')});
  if (track.gain_db || track.pan) stages.push({label:'Livello e pan',mode:'direct',
    detail:signed(track.gain_db || 0)+' dB · pan '+num(track.pan || 0)});
  function insert(s,i) {
    const managed=block && i>=block.index && i<block.index+block.steps.length;
    const locked=managed && rack?.locked?.includes(s.effect);
    const mode=bypassed(s) ? 'off' : !managed || !liveStage(s) ? 'native' :
      s.effect==='gain' ? 'direct' : 'approx';
    const detail=(managed?'Forma':'Insert')+' '+(i+1)+scope(s)+(locked?' · bloccato':'');
    stages.push({label:stageName(s),mode,detail,number:i+1});
  }
  for(let i=0;i<split;i++) insert(inserts[i],i);
  const bands=(track.eq || []).filter(b=>b[1]);
  if (bands.length) stages.push({label:'EQ della riga',mode:'approx',
    detail:bands.map(([hz,db])=>signed(db)+' dB a '+num(hz)+' Hz').join(' · ')});
  for (const move of track.automation || []) {
    const name=({lp:'Passa-basso',hp:'Passa-alto',pan:'Pan',volume:'Volume',reverb:'Mandata'})[move.type];
    stages.push({label:name || move.type,mode:'approx',detail:'Automazione'});
  }
  for(let i=split;i<inserts.length;i++) insert(inserts[i],i);
  if (track.bus) stages.push({label:'Bus · '+track.bus,mode:arr.buses?.[track.bus]?.compressor ? 'approx' : 'direct',
    detail:arr.buses?.[track.bus]?.compressor?'Somma compressa':'Somma delle righe'});
  return {stages,legacy,stale,native:stages.filter(s=>s.mode==='native').length};
}

// Compare only corresponding source samples. A head cut or a new patch
// has no reliable point-to-point reference. Bound costs for long stems.
export function strokeLevels(a,b,params) {
  if (!a?.length || a.length!==b?.length || !(a.sampleRate>0) || a.sampleRate!==b.sampleRate ||
      !(a.numberOfChannels>0) || !(b.numberOfChannels>0) || !Number.isFinite(params?.at) ||
      !(params.radius>0) || params.patchRef || params.native) return null;
  const n=a.length, center=params.at*(n-1), span=params.radius*n;
  const start=Math.max(0,Math.ceil(center-span)), end=Math.min(n,Math.floor(center+span)+1);
  if (end<=start || end-start>12*a.sampleRate) return null;
  let x=0,y=0,peak=0;
  // Width can turn a mono source into a dual-channel buffer.
  for(let c=0;c<Math.max(a.numberOfChannels,b.numberOfChannels);c++) {
    const left=a.getChannelData(c%a.numberOfChannels),right=b.getChannelData(c%b.numberOfChannels);
    for(let i=start;i<end;i++) {
      x+=left[i]*left[i];
      y+=right[i]*right[i];
      peak=Math.max(peak,Math.abs(right[i]));
    }
  }
  if (!(x>1e-10 && y>1e-10)) return null;
  return {duration:1000*(end-start)/a.sampleRate,delta:10*Math.log10(y/x),peak:20*Math.log10(peak)};
}

function add(el,tag,text='',cls='') {
  const node=document.createElement(tag);
  node.textContent=text;
  if (cls) node.className=cls;
  el.appendChild(node);
  return node;
}

function savedPath(section,path,trial) {
  if (!path) return;
  if (path.stale) add(section,'p','Catena ambigua · verifica gli insert nel motore.','cv-alert');
  else if (path.legacy) add(section,'p','Ordine precedente · nel render Forma precede EQ e automazioni. Dal vivo li segue.','cv-alert');
  const box=add(section,'details','','cv-path');
  const summary=add(box,'summary',trial?'Percorso prima della prova':'Percorso del segnale');
  if (path.native) add(summary,'span',path.native+' nel motore','cv-count');
  add(box,'small','Ordine di render. Il browser approssima gli stadi “Stima live”. Gli insert “Motore” si verificano nel render o nella stampa della stessa versione.');
  const list=add(box,'ol');
  for(const s of path.stages) {
    const item=add(list,'li');
    add(item,'b',s.label);
    add(item,'span',modes[s.mode],'cv-tag cv-'+s.mode);
    if (s.detail) add(item,'small',s.detail);
  }
}

function trialInfo(section,part,source,adaptive) {
  const p=part?.params;
  if (adaptive?.why) add(section,'p',adaptive.why,'cv-why');
  if (!p) {
    if (Number.isFinite(adaptive?.peakDb)) {
      add(section,'small','Sorgente · picco '+num(adaptive.peakDb)+' dBFS · cresta '+num(adaptive.crestDb)+' dB'+
        (adaptive.trimDb?' · correzione rack '+signed(adaptive.trimDb)+' dB':''));
    }
    return;
  }
  const label=p.trim?'Taglio':tools[p.tool] || 'Forma';
  const scope=p.tool==='auto' || part.history?.some(h=>h.tool==='auto') || part.fx?.steps?.length;
  add(section,'p',label+(scope?' · controlla anche EQ e catena':' · sul file in prova'),'cv-gesture');
  if (p.nativeRequested && !p.native) add(section,'small','Nota nativa non confermata · ascolto dal campione.');
  if (part.history?.some(h=>h.trim || h.patchRef || h.native)) return;
  const stats=strokeLevels(source,part.buffer,p);
  if (!stats) return;
  const level=add(section,'p','','cv-level');
  add(level,'b',num(stats.duration)+' ms');
  add(level,'span',signed(stats.delta)+' dB RMS');
  add(level,'span',num(stats.peak)+' dBFS',stats.peak>=0?'cv-peak':'');
  add(section,'small','Zona dell’ultimo gesto · differenza B − A e picco di B prima di EQ, rack e pareggio.');
}

// Parameter values are frozen at opening. Auditions and edits have their
// own indicators and never overwrite this reference during playback.
export function showChain(rows,audio,bar,arr,trial,point,editor) {
  const dialog=document.createElement('dialog');
  dialog.className='sc-report';
  dialog.setAttribute('aria-label','Catena per strumento');
  const top=add(dialog,'header');
  add(top,'strong','Catena · '+(trial?'Prova':audio.engine==='anteprima'?'Anteprima':'Progetto'));
  const close=add(top,'button','×');
  close.type='button';
  close.setAttribute('aria-label','Chiudi');
  close.onclick=()=>dialog.close();
  add(dialog,'p','Battuta '+num(bar)+' · '+rows.length+(rows.length===1?' traccia':' tracce')+
    (audio.engine==='anteprima'?' · valori all’apertura':' · il render è già elaborato'),'cv-context');
  if(editor) brushPanel(dialog,editor.settings,editor.options);
  if(editor) busEditor(dialog,editor.store,rows,arr,trial);
  const info=add(dialog,'details','','cv-buses');
  add(info,'summary','Bus e master · impostazioni di render');
  add(info,'small','Dal vivo puoi ascoltare la compressione della somma. Controlla gli altri effetti dei bus e il master nel render locale.');
  for (const [name,text] of renderLines(arr,rows.map(r=>r.track?.bus))) add(info,'p',name+' · '+text);
  if (audio.engine==='anteprima') add(info,'small','Uscita live · compressore di protezione e controllo dei picchi');
  for (const {id,family,track,adaptive} of rows) {
    const strip=audio.stripAt(id,bar,track);
    if (!strip) continue;
    const section=add(dialog,'section','','cv-track');
    add(section,'h3',[id,families[family],strip.enabled?'':'Esclusa'].filter(Boolean).join(' · '));
    const part=point?.parts?.get(id) || (!point?.parts ? point : null);
    const actions=part?.history || (part?.params ? [part.params] : null);
    trialInfo(section,part,part && editor?.options?.sourceBuffer?.(id),part?.params?.adaptive || adaptive);
    if (editor) rackEditor(section,dialog,editor.store,id,arr,trial);
    savedPath(section,signalPath(arr,id),trial);
    const snapshot=add(section,'details','','cv-snapshot');
    add(snapshot,'summary',trial?'Parametri della prova':'Parametri all’apertura');
    for (const line of chainLines(strip,arr.meta?.roccia_forme?.[id],actions)) {
      const row=add(snapshot,'div');
      const name=add(row,'span',line.name);
      if (line.color) name.style.color=line.color;
      add(row,'span',line.value);
    }
  }
  dialog.onclose=()=>dialog.remove();
  document.body.appendChild(dialog);
  dialog.showModal();
  return dialog;
}
