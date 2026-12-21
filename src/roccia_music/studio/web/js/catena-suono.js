import { bands } from './frequenze.js';

const num = n => String(+n.toFixed(2)).replace('.',',');
const families = {kick:'Cassa',hat:'Hi-hat',snare:'Rullante',clap:'Clap',shaker:'Shaker',
  bass:'Basso',voice:'Voce',melody:'Melodia',perc:'Percussioni',cymbal:'Piatti',fx:'Effetti',stem:'Audio',sample:'Campione'};
const zone = hz => bands.find(b => hz < b.max) || bands.at(-1);

export function chainLines(strip, saved, trial) {
  const {lp,hp,q,qh,send,eq,gdb,pan,vol,pa,bake,maxS,sampleGain,semis}=strip;
  const lines=[];
  const add=(name,value,color)=>lines.push({name,value,color});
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
  for (const [label,steps] of [['Nel file',saved?.ref===strip.ref && saved.strokes],['Prova',trial]]) {
    for (const p of steps || []) {
      if (p.trim) add(label,'Taglio '+(p.trim==='start'?'inizio':'coda')+' · '+num(p.frames*1000/p.sampleRate)+' ms');
      else if (p.tone!=null) add(label,'Zona '+num(p.at*100)+' % · '+num(p.db)+' dB · colore '+num(p.tone)+
        (p.db>0?' · saturazione':'')+' · controllo picchi');
      else add(label,'Modifica locale');
      if (p.controls) {
        const c=p.controls;
        add('Filtro locale',num(c.cutoff)+' Hz · Q '+num(c.resonance)+' · drive '+num(c.drive));
        if (c.attack) add('Transiente',num(c.attack*100)+' %');
        if (c.chorus) add('Chorus',num(c.chorus*100)+' %');
      }
      if (p.native) for (const [key,value] of Object.entries(p.native)) add(key,num(value));
    }
  }
  add('Livello', num(gdb)+' dB'+(vol!==1?' · automazione '+num(20*Math.log10(vol))+' dB':'')+
    ' · pan '+(pan?num(Math.abs(pan)*100)+' % '+(pan<0?'S':'D'):'centro')+
    (pa.some(v=>v!==1)?' · bilanciamento automatico S/D '+pa.map(num).join('/'):''));
  return lines;
}

// The project specifies bus processing for the next render. Never present
// these settings as inserts in the browser's real-time signal path.
export function renderLines(arr,buses) {
  const lines=[];
  const selected=new Set(buses);
  for (const bus of selected) {
    const b=arr.buses?.[bus];
    if (!b) continue;
    const fx=[];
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
  for (const sc of [arr.sidechain || []].flat()) {
    for (const bus of sc.to || []) if (selected.has(bus)) lines.push(['Sidechain',
      sc.from.join(' + ')+' → '+bus+' · '+num(sc.db)+' dB · '+(sc.release_ms ?? 140)+' ms']);
  }
  const master=arr.master || {};
  lines.push(['Master','Passa-alto 25 Hz · '+(master.glue?'compressione · ':'')+
    (master.console===false?'':'Console7Buss se disponibile · ')+'soft clip · limiter · '+
    num(master.lufs ?? -9)+' LUFS · tetto '+num(master.ceiling_db ?? -1)+' dB']);
  return lines;
}

// A snapshot stays readable while the playhead continues underneath.
export function showChain(rows,audio,bar,arr,trial,point) {
  const dialog=document.createElement('dialog');
  dialog.className='sc-report';
  dialog.setAttribute('aria-label','Catena per strumento');
  const append=(el,tag,text)=>{
    const node=document.createElement(tag);
    node.textContent=text;
    el.appendChild(node);
    return node;
  };
  const top=append(dialog,'header','');
  append(top,'strong','Catena · '+(trial?'Prova':audio.engine==='anteprima'?'Anteprima':'Progetto'));
  append(top,'button','Chiudi ×').onclick=()=>dialog.close();
  append(dialog,'p','Istantanea alla battuta '+num(bar)+' · '+rows.length+(rows.length===1?' traccia':' tracce')+
    (audio.engine==='anteprima'?'':' · Impostazioni del progetto, il render è già elaborato'));
  const info=append(dialog,'details','');
  append(info,'summary','Bus e master · impostazioni di render');
  for (const [name,text] of renderLines(arr,rows.map(r=>r.track?.bus))) append(info,'p',name+' · '+text);
  if (audio.engine==='anteprima') append(dialog,'small','Uscita live · compressore di protezione e controllo dei picchi');
  for (const {id,family,track} of rows) {
    const strip=audio.stripAt(id,bar,track);
    if (!strip) continue;
    const section=append(dialog,'section','');
    append(section,'h3',[id,families[family],strip.enabled?'':'Esclusa'].filter(Boolean).join(' · '));
    const actions=point?.parts?.get(id)?.history || (!point?.parts && point ? [point.params] : null);
    for (const line of chainLines(strip,arr.meta?.roccia_forme?.[id],actions)) {
      const row=append(section,'div','');
      const name=append(row,'span',line.name);
      if (line.color) name.style.color=line.color;
      append(row,'span',line.value);
    }
  }
  dialog.onclose=()=>dialog.remove();
  dialog.onclick=e=>{
    if (e.target!==dialog) return;
    const box=dialog.getBoundingClientRect();
    if (e.clientX<box.left || e.clientX>box.right || e.clientY<box.top || e.clientY>box.bottom) dialog.close();
  };
  document.body.appendChild(dialog);
  dialog.showModal();
  return dialog;
}
