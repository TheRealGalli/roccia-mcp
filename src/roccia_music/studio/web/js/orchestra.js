// Plan with indexed measurements only. Never fetch the whole bank to try a sound.
import { personal } from './costellazione-geo.js';
import { profile } from './affinita.js';
import { edit } from './model.js';
import { clamp } from './vista-geo.js';

function hash(s) {
  let n=2166136261;
  for (let i=0;i<s.length;i++) n=Math.imul(n^s.charCodeAt(i),16777619);
  return n>>>0;
}
const sum=a=>a.reduce((s,v)=>s+v,0);
function describe(item,track) {
  let {family,group,role}=profile(item,track);
  if (item.category==='synth' && role==='fx') family='fx';
  if (/^(riser|build|reverse|transition|whoosh)/.test(role)) group='sweep';
  if (/^(pad|strings|choir|texture|drone)/.test(role)) group='sustain';
  const fallback=family==='bass' || group==='kick' ? .19 : group==='hat' ? .91 : .56;
  const centre=clamp(item.x ?? fallback,0,1);
  // Amplitude compressed to keep quieter registers represented in the target.
  const bins=Array.from({length:7},(_,i)=>Number.isFinite(item.bands?.[i]) ?
    10**(clamp(item.bands[i],-70,0)/32) : Math.exp(-.6*(i-centre*6)**2));
  const norm=sum(bins)||1;
  const color=bins.map(x=>x/norm);
  const bright=sum(color.map((v,i)=>v*i/6));
  return {item,family,group,role,color,bright,key:hash(item.ref || ''),len:item.duration_s || 0};
}

export function palette(items,info) {
  const pools=new Map(), byRef=new Map();
  for (const row of items) {
    const detail=info?.(row.ref);
    const item=detail && detail!==row ? {...row,...detail,ref:row.ref} : row;
    if (!item.ref || item.category==='ir' || item.kind==='ir' || item.kind==='loop') continue;
    const d=describe(item);
    byRef.set(item.ref,d);
    for (const ref of item.aliases || []) byRef.set(ref,d);
    if (!d.family || ['unknown','personal-only'].includes(item.music_use) || item.upload || personal(item.ref) || item.category==='vocal') continue;
    if (!pools.has(d.family)) pools.set(d.family,[]);
    pools.get(d.family).push(d);
  }
  return {pools,byRef};
}

function line(t,notes,bank,model,scoped) {
  const scored=t.kind==='stem', events=scored ? notes?.get(t.id) : t.events;
  if (!t.ref || !events?.length || personal(t.ref) || model.arr.meta?.voice_takes?.[t.id] ||
      [t.bus,t.id,t.role,t.ref].some(x=>/(?:^|[\/_ .-])(?:voce|voci|voice|vocals?|vox|takes?|registrazioni)(?:$|[\/_ .-]|\d)/i.test(x)) ||
      scored && !['music','bass'].includes(t.bus)) return;
  const old=bank.byRef.get(t.ref);
  if (old?.item.category==='vocal' || old?.item.upload || /^(vocal|vox|voce)/i.test(t.role || '')) return;
  const source=old ? {...old} : describe({ref:t.ref,role:t.role || t.id,root_midi:t.root_midi},t);
  if (scored) source.family=t.bus==='bass'?'bass':'music';
  if (!source.family || source.family==='accent') return;
  // A sub-drop filed under FX can play the bass line, or a noise burst
  // can serve as percussion. Don't open the whole FX bank for either.
  if (scoped && t.bus==='bass') source.family='bass';
  if (scoped && t.bus==='drums' && source.family==='fx') {
    source.family='drums';
    source.group='perc';
  }
  const sections=model.sections.length ? model.sections : [{from:0,to:model.bars}];
  const weights=sections.map(()=>0);
  let length=0,n=0,reverse=false;
  const pitches=[];
  for (const e of events) if (e.vel>0) {
    if (Number.isFinite(e.note)) pitches.push(e.note);
    reverse ||= !!e.align_end;
    const gate=e.max_s || t.max_s || source.len || model.barS/4;
    length+=Math.min(gate,model.barS);
    n++;
    const i=Math.max(0,sections.findIndex(s=>e.bar>=s.from && e.bar<s.to));
    weights[i]+=e.vel**2*Math.min(gate,model.barS);
  }
  if (!n) return;
  const gain=10**(clamp(t.gain_db+t.sound_gain_db,-36,6)/20);
  for (let i=0;i<weights.length;i++) weights[i]=gain*Math.sqrt(weights[i]/Math.max(1,sections[i].to-sections[i].from));
  return {t,source,events:scored?events:null,weights,priority:sum(weights),reverse,
    pitch:pitches.length ? sum(pitches)/pitches.length : t.note,
    duration:length/n,density:n/model.bars};
}

function fit(r,d) {
  const {source:s,pitch,reverse,duration,density}=r;
  if (s.family!==d.family) return -Infinity;
  if (s.family==='drums') {
    const kit = g => ['snare','clap','rim'].includes(g) ? 'backbeat' :
      ['hat','cymbal','shaker','ride','crash'].includes(g) ? 'high' : g;
    if ((s.group==='kick')!==(d.group==='kick')) return -Infinity;
    if (kit(s.group)!==kit(d.group) && ![s.group,d.group].some(g=>['perc','drums'].includes(g))) return -Infinity;
  }
  if ((reverse || s.group==='sweep') && d.group!=='sweep' && d.role!==s.role) return -Infinity;
  if ((r.events || pitch!=null && ['music','bass'].includes(s.family)) && !Number.isFinite(d.item.root_midi)) return -Infinity;
  const shift=pitch==null || d.item.root_midi==null ? 0 : pitch-d.item.root_midi;
  const played=d.len*2**(-shift/12);
  const length=played ? Math.abs(Math.log2(played/Math.max(.04,duration))) : 1;
  const role=s.role===d.role ? 3 : s.group===d.group ? 2 : 0;
  return role-.36*length-.035*Math.abs(shift)-.24*Math.max(0,played*density/4-1)
    + (d.item.star ? .12 : 0);
}

export function assignment(r,d) {
  const {ref,role,category,licence,root_midi,description,preset}=d.item;
  // Hold back hot source trims when a replacement is already normalised.
  const trim=r.events ? Math.min(-3,-8-r.t.gain_db) : Math.min(0,r.t.sound_gain_db,-r.t.gain_db);
  return {id:r.t.id,ref,events:r.events,preset,options:{role:role || category,root_midi:root_midi ?? null,
    licence,description,gain_db:trim}};
}

// A listening selection can include vocals and unscored audio. Preserve
// those in the monitor, but only pass playable instruments to the planner.
// null = full mix. An empty set means that every selected row is muted.
export function orchestraScope({pinnedRows,solo,selection,mute},model) {
  const rows=pinnedRows?.length ? pinnedRows : solo?.length ? solo :
    selection?.tracks?.length && (selection.scope==='riga' || !selection.scope && !selection.cell && !selection.bars && !selection.hits?.length)
      ? selection.tracks : null;
  if (!rows && !mute?.length && !model.tracks.some(t=>t.mute)) return null;
  const ids=rows && new Set(rows);
  return new Set(model.tracks.filter(t=>(!ids || ids.has(t.id)) && !t.mute && !mute?.includes(t.id)).map(t=>t.id));
}

export function orchestra(model,bank,notes,scope=null) {
  const rows=model.tracks.filter(t=>!t.mute && (!scope || scope.has(t.id))).map(t=>line(t,notes,bank,model,!!scope)).filter(Boolean).sort((a,b)=>b.priority-a.priority);
  const originals=new Set(rows.map(r=>r.source.item.ref));
  const total=rows[0]?.weights.map((_,i)=>sum(rows.map(r=>r.weights[i]))) || [];
  const compatible=new Set();
  // A shortlist per instrument is reused while the listener changes the seed.
  for (const r of rows) {
    const candidates=[];
    for (const d of bank.pools.get(r.source.family) || []) {
      const score=fit(r,d);
      if (!Number.isFinite(score)) continue;
      if (rows.length>1 || r.source.item.ref!==d.item.ref) compatible.add(d.item.ref);
      if (!originals.has(d.item.ref)) candidates.push({d,score});
    }
    r.pool=candidates.sort((a,b)=>b.score-a.score).slice(0,80);
  }
  // Personal instruments can be a deliberate seed but never an automatic
  // replacement. Use the same fit and licensing constraints as plan().
  function accepts(item) {
    const d=bank.byRef.get(item.ref);
    if (!d || d.item.category==='vocal' || ['unknown','personal-only'].includes(d.item.music_use)) return false;
    return compatible.has(d.item.ref) || (d.item.upload || personal(d.item.ref)) &&
      rows.some(r=>r.source.item.ref!==d.item.ref && Number.isFinite(fit(r,d)));
  }
  function plan(item,{selected,solo=[],mute=[],variation=0,bar}={}) {
    if (!item?.ref || item.kind==='loop' || item.kind==='ir' || item.category==='ir') return null;
    const seed=bank.byRef.get(item.ref) || describe(item);
    if (seed.item.category==='vocal' || ['unknown','personal-only'].includes(seed.item.music_use)) return null;
    let anchor, best=-Infinity;
    for (const r of rows) {
      const t=r.t;
      if (t.mute || mute.includes(t.id) || solo.length && !solo.includes(t.id)) continue;
      const soon=bar!=null && (r.events || t.events).some(e=>e.bar>=bar && e.bar<bar+2);
      const score=fit(r,seed)+(selected===t.id ? 4 : 0)+(soon ? 1 : 0)+Math.min(.6,r.priority)
        -(r.source.item.ref===seed.item.ref ? 3 : 0);
      if (score>best) { anchor=r; best=score; }
    }
    if (!anchor) return null;
    const choices=new Map(), used=new Set();
    // Per-section residual of the seven bands. Spend the least headroom in
    // sections that already gained energy from a louder or brighter voice.
    const delta=total.map(()=>new Float64Array(7));
    const pick=(r,d)=>{
      used.add(d.item.ref);
      if (r.source.item.ref!==d.item.ref) choices.set(r.t.id,assignment(r,d));
      for (let i=0;i<total.length;i++) for (let b=0;b<7;b++)
        delta[i][b]+=r.weights[i]*(d.color[b]-r.source.color[b]);
    };
    pick(anchor,seed);
    for (const r of rows) {
      if (r===anchor || r.t.mute || mute.includes(r.t.id) || solo.length && !solo.includes(r.t.id)) continue;
      const target=r.source.color.map((v,b)=>{
        let offset=0;
        for (let i=0;i<total.length;i++) offset+=r.weights[i]*delta[i][b]/Math.max(.001,total[i]);
        return .72*v+.28/7-1.6*offset/Math.max(.001,r.priority);
      });
      const salt=hash(item.ref+'|'+r.t.id+'|'+variation);
      let winner,max=-Infinity;
      for (const {d,score} of r.pool) {
        if (used.has(d.item.ref)) continue;
        let error=0;
        for (let b=0;b<7;b++) error+=(target[b]-d.color[b])**2;
        const diversity=(Math.imul(d.key^salt,2654435761)>>>0)/4294967296;
        const scoreNow=score-3*error+diversity*1.35+.3*Math.abs(d.bright-seed.bright);
        if (scoreNow>max) { winner=d; max=scoreNow; }
      }
      if (winner) pick(r,winner);
    }
    if (!choices.size) return null;
    return {id:anchor.t.id,choices,variation,arr:edit.setSounds(model.arr,choices.values()),base:model};
  }
  return {rows,plan,accepts};
}

// Cache a bounded attack + sustain estimate per decoded instrument. Ignore
// long release tails. Never scan a recording or fetch extra sounds on hover.
const energies=new WeakMap();
function energy(buffer) {
  if (!buffer?.sampleRate || !buffer.length || !buffer.numberOfChannels) return null;
  if (energies.has(buffer)) return energies.get(buffer);
  const frames=Math.min(buffer.length,Math.round(buffer.sampleRate*1.5));
  const stride=Math.max(1,Math.ceil(frames/4096));
  const bins=new Float64Array(30);
  const channels=Math.min(2,buffer.numberOfChannels);
  for (let i=0;i<channels;i++) {
    const data=buffer.getChannelData(i);
    for (let k=0;k<frames;k+=stride) {
      const index=Math.min(29,Math.floor(k*20/buffer.sampleRate));
      bins[index]+=data[k]*data[k]*stride*20/(channels*buffer.sampleRate);
    }
  }
  const peak=Math.max(...bins);
  const db=peak>1e-7 ? 10*Math.log10(.7*peak+.3*sum(bins)/bins.length) : null;
  energies.set(buffer,db);
  return db;
}

export function balanceOrchestra(plan,sample) {
  const {arr,base,choices}=plan;
  const trims={...arr.meta?.constellation_mix};
  for (const t of arr.tracks) {
    const choice=choices.get(t.id);
    if (!choice) continue;
    delete trims[t.id];
    const old=base.byId.get(t.id), sound=arr.sounds[t.sound];
    const next=energy(sample(choice.ref));
    if (next==null || !old || !sound) continue;
    const prev=old.kind==='sound' ? energy(sample(old.ref)) : null;
    // Keep the relative mix and avoid normalising every transient. Scored
    // stems have no comparable single strike, use a conservative target.
    const prior=base.arr.meta?.constellation_mix?.[t.id];
    const previousDb=prior?.ref===old.ref ? prior.db : 0;
    if (previousDb && sound.gain_db===old.sound_gain_db) sound.gain_db-=previousDb;
    const level=prev==null ? -16 : prev+old.sound_gain_db-(sound.gain_db || 0);
    const db=clamp(.75*(level-next),-8,3);
    const delta=Math.round(10*Math.min(db,Math.max(0,-3-next-(sound.gain_db || 0))))/10;
    if (!delta) continue;
    sound.gain_db=+(sound.gain_db+delta).toFixed(2);
    trims[t.id]={ref:choice.ref,db:delta};
  }
  arr.meta={...arr.meta,constellation_mix:trims};
}
