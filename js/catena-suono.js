import { busEditor } from './compressione.js';
import { tools, brushPanel, rackEditor } from './forma.js';
import { sculptBlock, equal } from './gesto.js';
import { brushExtras } from './forma-dsp.js';
import { liveStage } from './sculpt-live.js';
import { bands } from './frequenze.js';

const num = n => Number.isFinite(n) ? String(+n.toFixed(2)).replace('.',',') : '—';
const signed = n => (n>0 ? '+' : '')+num(n);
const families = {kick:'Cassa',hat:'Hi-hat',snare:'Rullante',clap:'Clap',shaker:'Shaker',
  bass:'Basso',voice:'Voce',melody:'Melodia',perc:'Percussioni',cymbal:'Piatti',fx:'Effetti',stem:'Audio',sample:'Campione'};
const zone = hz => bands.find(b => hz < b.max) || bands.at(-1);

export function chainLines(strip, saved, trial) {
  const {lp,hp,q,qh,send,eq=[],gdb=0,pan,vol=1,pa=[1,1],bake,maxS,sampleGain,semis}=strip;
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
        add('Adattamento',a.why+' · picco iniziale '+num(a.peakDb)+' dBFS · cresta '+num(a.crestDb)+' dB'+
          (a.durationMs?' · '+num(a.durationMs)+' ms':'')+(a.sampled?' · stima su campioni':''));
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
    if (effect==='saturate' && (p.drive ?? 1.3)>1) add('Saturazione','Drive ×'+num(p.drive ?? 1.3));
    if (effect==='compressor') add('Compressore',num(p.threshold_db ?? -18)+' dB · rapporto '+num(Math.min(20,p.ratio ?? 3))+
      '∶1 · attacco '+num(p.attack_ms ?? 12)+' ms · rilascio '+num(Math.min(1000,p.release_ms ?? 90))+' ms');
    if (effect==='gain') add('Compensazione',num(p.db ?? 0)+' dB');
    if (effect==='reverb' && (p.wet ?? .1)>0) add('Riverbero', 'Stanza '+num((p.room ?? .45)*100)+' % · smorzamento '+
      num((p.damping ?? .55)*100)+' % · passa-alto '+num(p.hp ?? 240)+' Hz · mandata '+num((p.wet ?? .1)*100)+' %');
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
  vocoder:'Voce synth',harmony:'Armonia',pitch_correct:'Intonazione',edit_audio:'Montaggio',vocal_double:'Raddoppio',deess:'De-esser'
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
    const params=Object.entries(s.params || {}).filter(([,v])=>Number.isFinite(v));
    const values=params.slice(0,5).map(([k,v])=>k.replaceAll('_',' ')+' '+num(v));
    const detail=(managed?'Forma':'Insert')+' '+(i+1)+scope(s)+(locked?' · bloccato':'')+
      (values.length?' · '+values.join(' · ')+(params.length>5?' …':''):'');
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
  add(section,'p',label+(scope?' · zona e riga':' · zona del file'),'cv-gesture');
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

// The summary always describes the saved route. Display trial edits
// separately, since local and standalone inserts follow different rules.
function routeSummary(root,path) {
  if (!path) return;
  const active=path.stages.filter(s=>s.mode!=='off');
  const short=active.map(s=>s.label==='EQ della riga' ? 'EQ' : s.label);
  const el=add(root,'p','','cv-route');
  add(el,'b','Progetto');
  const labels=short.length>9 ? [...short.slice(0,7),'+'+(short.length-8),short.at(-1)] : short;
  add(el,'span',labels.join(' → '));
  if (path.native) {
    const names=active.filter(s=>s.mode==='native').map(s=>s.label);
    add(root,'p','Verifica nel render locale · '+names.slice(0,2).join(', ')+
      (names.length>2?' +'+(names.length-2):''),'cv-local');
  }
}

export function rackChanges(before=[],after=[]) {
  const changes=[];
  const old=before.filter(s=>!bypassed(s)), now=after.filter(s=>!bypassed(s));
  const exists=(steps,s)=>steps.find(t=>t.effect===s.effect);
  const order=(steps,other)=>steps.filter(s=>exists(other,s)).map(s=>s.effect);
  if (!equal(order(old,now),order(now,old))) changes.push('ordine modificato');
  for (const s of now) {
    const prev=exists(old,s);
    if (!prev) changes.push((exists(before,s)?'attivo · ':'+ ')+stageName(s));
    else if (!equal(s,prev)) changes.push(stageName(s)+' ≠ A');
  }
  for(const s of old) if (!exists(now,s)) changes.push((exists(after,s)?'bypass ':'− ')+stageName(s));
  return changes;
}

function openingChanges(record) {
  const {score,part,strip,original}=record;
  const changes=[];
  if (part) changes.push(part.params?.trim?'taglio':'audio');
  if (score && !equal(strip.eq || [],score.eq || [])) changes.push('EQ');
  if (score && (strip.pan ?? 0)!==(score.pan ?? 0)) changes.push('pan');
  if (score && Number.isFinite(strip.gdb) && strip.gdb!==(score.gain_db ?? 0)) changes.push('livello');
  if (strip.semis) changes.push('altezza');
  if (strip.bake) changes.push(strip.bake.effetto);
  return changes.concat(rackChanges(original,strip.sculpt || []));
}

function control(root,label,action) {
  const b=add(root,'button',label);
  b.type='button';
  b.onclick=action;
  return b;
}

function buildRecord(root,record,arr,trial,editor) {
  const {id,part,strip,path,adaptive}=record;
  const section=add(root,'section','','cv-track');
  section.setAttribute('aria-label','Dettagli · '+id);
  if (editor) rackEditor(section,root,editor.store,id,arr,trial);
  savedPath(section,path,trial);
  const snapshot=add(section,'details','','cv-snapshot');
  add(snapshot,'summary',trial?'Parametri della prova':'Parametri all’apertura');
  add(snapshot,'small','Valori all’apertura del pannello. Il confronto e le regolazioni successive non modificano questa lettura.');
  trialInfo(snapshot,part,part && editor?.options?.sourceBuffer?.(id),part?.params?.adaptive || adaptive);
  const actions=part?.history || (part?.params ? [part.params] : null);
  for (const line of chainLines(strip,arr.meta?.roccia_forme?.[id],actions)) {
    const row=add(snapshot,'div');
    const name=add(row,'span',line.name);
    if (line.color) name.style.color=line.color;
    add(row,'span',line.value);
  }
  record.section=section;
  record.rack=section.querySelector('.forma-rack');
}

// Switching the inspected row must never change the song selection,
// leave a hidden rack audition playing, or discard a draft silently.
export function showChain(rows,audio,bar,arr,trial,point,editor) {
  const records=[];
  const opts=editor?.options || {};
  for(const row of rows) {
    const {id}=row;
    const score=arr.tracks?.find(t=>t.id===id);
    const track=row.track || row.base || score;
    const strip=audio.stripAt(id,bar,track);
    if (!strip) continue;
    const part=point?.parts?.get(id) || (!point?.parts ? point : null);
    records.push({...row,score,strip,part,path:signalPath(arr,id),original:sculptBlock(arr,id)?.steps || []});
  }
  const dialog=document.createElement('dialog');
  dialog.className='sc-report cv-chain';
  dialog.setAttribute('aria-label','Catena per strumento');
  const top=add(dialog,'header');
  const heading=add(top,'h2','Catena');
  heading.tabIndex=-1;
  heading.autofocus=true;
  const state=add(top,'output','','cv-state');
  state.setAttribute('aria-live','polite');
  const close=control(top,'×',()=>dialog.close());
  close.setAttribute('aria-label','Chiudi');
  const context=add(dialog,'p','','cv-context');
  const nav=add(dialog,'nav','','cv-nav');
  nav.setAttribute('aria-label','Riga da ispezionare');
  const warning=add(dialog,'aside','','cv-warning');
  warning.setAttribute('role','alert');
  const focus=add(dialog,'article','','cv-focus');
  if (editor) brushPanel(dialog,editor.settings,opts);
  const end=document.createElement('footer');
  end.className='cv-end';
  const info=add(end,'details','','cv-buses');
  add(info,'summary','Bus e master · impostazioni di render');
  add(info,'small','Dal vivo puoi ascoltare la compressione della somma. Controlla gli altri effetti dei bus e il master nel render locale.');
  for (const [name,text] of renderLines(arr,rows.map(r=>r.track?.bus || arr.tracks?.find(t=>t.id===r.id)?.bus))) add(info,'p',name+' · '+text);
  if (audio.engine==='anteprima') add(info,'small','Uscita live · compressore di protezione e controllo dei picchi');
  let current,previous,next,select,originalOn=false,bus,zone;
  function refresh() {
    focus.replaceChildren();
    const rack=current?.preview;
    const compare=rack || opts.compare;
    const activeA=rack ? rack.originalOn : originalOn;
    state.textContent=zone ? zone+' · Zona' : compare ? (activeA?'A · Originale':'B · Prova') :
      trial?'Prova':audio.engine==='anteprima'?'Anteprima':'Render';
    state.classList.toggle('cv-testing',zone ? zone==='B' : !!(compare && !activeA));
    if (!current) return;
    if (current.strip.enabled===false) add(focus,'p','Riga esclusa dall’ascolto','cv-local');
    routeSummary(focus,current.path);
    if (rack || trial) {
      const changes=rack ? rackChanges(current.original,rack.steps) : openingChanges(current);
      if (changes.length) add(focus,'p','B · '+changes.join(' · '),'cv-delta');
      const reason=current.part?.params?.adaptive?.why || current.adaptive?.why;
      if (reason) add(focus,'p',reason,'cv-why');
    }
    if (rack?.trimDb && !activeA) add(focus,'p','Pareggio in ascolto · '+signed(rack.trimDb)+' dB','cv-why');
  }
  function visit(i,discard=false) {
    const target=records[i];
    if (!target || target===current) return;
    warning.replaceChildren();
    if (current?.preview && !discard) {
      if (select) select.value=String(records.indexOf(current));
      add(warning,'p','Prova in corso su '+current.id+'. Per conservarla usa Tieni catena.');
      control(warning,'Rimani',()=>{warning.replaceChildren();select?.focus();}).focus();
      control(warning,'Scarta e passa a '+target.id,()=>{visit(i,true);select?.focus();});
      return;
    }
    if (current) {
      if (current.rack) current.rack.open=false;
      current.section.hidden=true;
    }
    current=target;
    if (!current.section) {
      buildRecord(dialog,current,arr,trial,editor);
      dialog.insertBefore(current.section,end);
      current.rack?.addEventListener('toggle',()=>{
        if (bus) bus.hidden=!!current.rack?.open;
      });
    }
    current.section.hidden=false;
    if (current.rack) current.rack.hidden=!!bus?.open;
    if (select) {
      select.value=String(i);
      previous.disabled=i===0;
      next.disabled=i===records.length-1;
    }
    refresh();
    dialog.dispatchEvent(new CustomEvent('forma-track',{detail:{id:target.id}}));
  }
  const title=r=>[r.id,families[r.family],r.strip.enabled===false?'Esclusa':''].filter(Boolean).join(' · ');
  const scope=opts.selectionLabel || 'Battuta '+num(bar);
  if (records.length>1) {
    context.textContent=scope+' · '+records.length+' righe';
    add(nav,'b','Dettaglio');
    previous=control(nav,'‹',()=>visit(records.indexOf(current)-1));
    previous.setAttribute('aria-label','Riga precedente');
    select=add(nav,'select');
    select.setAttribute('aria-label','Riga in dettaglio');
    for(const [i,r] of records.entries()) {
      add(select,'option',(i+1)+' · '+r.id+(r.strip.enabled===false?' · esclusa':'')+
        (r.path?.native?' · motore':'')).value=i;
    }
    select.onchange=()=>visit(Number(select.value));
    next=control(nav,'›',()=>visit(records.indexOf(current)+1));
    next.setAttribute('aria-label','Riga successiva');
  } else {
    nav.hidden=true;
    context.textContent=records.length ? title(records[0])+' · '+scope : 'Nessuna riga disponibile';
  }
  dialog.addEventListener('forma-rack',({detail})=>{
    const row=records.find(r=>r.id===detail.id);
    if (!row) return;
    row.preview=detail.steps ? detail : null;
    if (row!==current) return;
    warning.replaceChildren();
    refresh();
  });
  dialog.addEventListener('forma-zone',({detail})=>{zone=detail.active ? detail.side : null; refresh();});
  dialog.addEventListener('forma-compare',({detail})=>{originalOn=detail.originalOn; refresh();});
  if (editor && !trial) {
    busEditor(dialog,editor.store,rows,arr,trial);
    bus=dialog.querySelector(':scope > details.forma-editor:not(.forma-next)');
    if (bus) {
      end.prepend(bus);
      bus.addEventListener('toggle',()=>{
        for (const row of records) if(row.rack) row.rack.hidden=bus.open;
      });
    }
  }
  dialog.appendChild(end);
  visit(Math.max(0,records.findIndex(r=>r.id===opts.stroke?.id)));
  dialog.onclose=()=>dialog.remove();
  document.body.appendChild(dialog);
  dialog.showModal();
  return dialog;
}
