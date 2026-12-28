// Plan with indexed measurements only. Never fetch the whole bank to try a sound.
import { personal } from './costellazione-geo.js';
import { generatedAlias } from './libreria-locale.js';
import { profile, affinityModes, prepareAffinity, scoreCandidate, explainCandidate, automatedLevels } from './affinita.js';
import { songEndOf } from './audio.js';
import { layerTonic } from './frase.js';
import { previewSounds } from './model.js';
import { inRegion } from './montaggio.js';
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

// A V7 design is stored beside recordings for portability. Only a published,
// licensed instrument may participate in automatic neighbour selection.
function privateSample(item) {
  return (item.upload || personal(item.ref)) && !(item.generated === true &&
    ['free','attribution','share-alike'].includes(item.music_use));
}

export function palette(items,info) {
  const pools=new Map(), byRef=new Map(), seeds=[];
  for (const row of items) {
    const detail=info?.(row.ref);
    const item=detail && detail!==row ? {...row,...detail,ref:row.ref} : row;
    if (!item.ref || item.category==='ir' || item.kind==='ir' || item.kind==='loop') continue;
    const d=describe(item);
    byRef.set(item.ref,d);
    const alias=generatedAlias(item);
    if (alias && !byRef.has(alias)) byRef.set(alias,d);
    if (!personal(item.ref)) for (const ref of item.aliases || []) byRef.set(ref,d);
    if (!d.family || ['unknown','personal-only'].includes(item.music_use)) continue;
    seeds.push(d);
    // A vocal chop or a private sound must be an explicit artistic choice.
    if (privateSample(item) || item.category==='vocal' || d.family==='accent') continue;
    if (!pools.has(d.family)) pools.set(d.family,[]);
    pools.get(d.family).push(d);
  }
  return {pools,byRef,seeds};
}

function line(t,notes,bank,model,scoped,loop,ranges) {
  const scored=t.kind==='stem', events=scored ? notes?.get(t.id) : t.events;
  const locks=model.arr.meta?.roccia_locks?.[t.id] || [];
  if (locks.includes('source') || scored && (locks.includes('notes') || locks.includes('timing'))) return;
  if (!t.ref || !events?.length || model.arr.meta?.voice_takes?.[t.id] ||
      [t.bus,t.id,t.role,t.ref].some(x=>/(?:^|[\/_ .-])(?:voce|voci|voice|vocals?|vox|takes?|registrazioni)(?:$|[\/_ .-]|\d)/i.test(x)) ||
      scored && !['music','bass','musica','basso'].includes(t.bus)) return;
  const old=bank.byRef.get(t.ref);
  if (old?.item.category==='vocal' || (old ? privateSample(old.item) : personal(t.ref)) ||
      /^(vocal|vox|voce)/i.test(t.role || '')) return;
  const source=old ? {...old} : describe({ref:t.ref,role:t.role || t.id,root_midi:t.root_midi},t);
  const bass=t.bus==='bass' || t.bus==='basso';
  const drums=t.bus==='drums' || t.bus==='batteria';
  if (scored) source.family=bass?'bass':'music';
  // Imported arrangements predate the use of standard English bus names.
  if (!source.family) {
    if (bass) source.family='bass';
    else if (drums || t.bus==='taiko') { source.family='drums'; source.group='perc'; }
    else if (['sd','texture','acqua','forgia','ferro'].includes(t.bus)) source.family='fx';
    else if (['musica','chitarre','ottoni','campana','screech','shamisen','fischio'].includes(t.bus)) source.family='music';
  }
  if (!source.family || source.family==='accent') return;
  // A sub-drop filed under FX can play the bass line, or a noise burst
  // can serve as percussion. Don't open the whole FX bank for either.
  if (scoped && bass) source.family='bass';
  if (scoped && drums && source.family==='fx') {
    source.family='drums';
    source.group='perc';
  }
  const sections=model.sections.length ? model.sections : [{from:0,to:model.bars}];
  const weights=sections.map(()=>0);
  let length=0,n=0,reverse=false;
  const pitches=[], attacks=[];
  const end=songEndOf(model)/model.barS;
  const from=loop?.[0] ?? 0, to=Math.min(loop?.[1] ?? end,end);
  const windows=ranges ? ranges.map(([a,b])=>[Math.max(a,from),Math.min(to,b)]) : [[from,to]];
  const levels=automatedLevels(t,events,source,model,windows);
  let gap=Infinity,last=-Infinity;
  for (const [index,e] of events.entries()) if (e.vel>0) {
    const at=e.bar+(e.step ?? 0)/16;
    gap=Math.min(gap,at-last);
    last=at;
    if (Number.isFinite(e.note)) pitches.push(e.note);
    reverse ||= !!e.align_end;
    if (levels ? levels[index]>0 : t.gain_db+t.sound_gain_db>-60 &&
        windows.some(([a,b])=>inRegion(at,e.align_end,a,b))) attacks.push(at);
    const gate=e.max_s || t.max_s || source.len || model.barS/4;
    length+=Math.min(gate,model.barS);
    n++;
    const i=Math.max(0,sections.findIndex(s=>e.bar>=s.from && e.bar<s.to));
    weights[i]+=e.vel**2*Math.min(gate,model.barS);
  }
  if (!attacks.length) return;
  // The committed sound plays on the whole row. Check spacing outside
  // the audition loop too, so a quiet intro never disguises a later roll.
  if (loop) gap=Math.min(gap,to-attacks.at(-1)+attacks[0]-from);
  const accent=!scored && !reverse && !pitches.length && gap>=.5 && n<=model.bars &&
    ((source.family==='fx' && source.group!=='sweep') ||
      source.family==='drums' && !['kick','snare','hat','shaker'].includes(source.group));
  const gain=10**(clamp(t.gain_db+t.sound_gain_db,-36,6)/20);
  for (let i=0;i<weights.length;i++) weights[i]=gain*Math.sqrt(weights[i]/Math.max(1,sections[i].to-sections[i].from));
  return {t,source,locks,events:scored?events:null,weights,priority:sum(weights),reverse,
    attacks,levels,accent,spacing:gap*model.barS,key:model.key,
    pitch:pitches.length ? sum(pitches)/pitches.length : t.note,
    duration:length/n,density:n/model.bars};
}

// Only the chosen star can borrow an accent. Automatic neighbours always
// come from their own family, regardless of how many synth presets exist.
function seedFit(r,d) {
  if (r.source.item.ref===d.item.ref) return -Infinity;
  const direct=fit(r,d);
  if (Number.isFinite(direct)) return direct;
  if (!r.accent || d.group==='kick' || d.group==='sweep') return -Infinity;
  if (d.family==='accent' && r.spacing<Math.max(1.2,d.len)) return -Infinity;
  // An unpitched glissando can fill an isolated transition, never a melody.
  if (['music','bass'].includes(d.family) && !Number.isFinite(d.item.root_midi) &&
      (!d.len || r.spacing<d.len)) return -Infinity;
  const impact=['crash','cymbal','piatto','impact'].includes(r.source.group);
  return -5+(impact ? 1 : 0)-r.density-Math.max(0,d.len-r.spacing);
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
  const trim=r.locks?.includes('gain') ? r.t.sound_gain_db : r.events ? Math.min(-3,-8-r.t.gain_db) : Math.min(0,r.t.sound_gain_db,-r.t.gain_db);
  const tonic=!r.locks?.includes('notes') && r.pitch==null && ['music','bass'].includes(d.family) ? layerTonic(r.key,root_midi,category) : null;
  return {id:r.t.id,ref,events:r.events,preset,tonic,options:{role:role || category,root_midi:root_midi ?? null,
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

// A full family may contain thousands of presets. Only materialise the
// requested shortlist. Legacy calls retain their original catalog tie order.
function shortlist(pool,d,score,limit,mode) {
  const better=other=>score>other.score || mode && score===other.score && d.item.ref<other.d.item.ref;
  if (pool.length===limit && !better(pool[limit-1])) return;
  let lo=0, hi=pool.length;
  while (lo<hi) {
    const mid=(lo+hi)>>1;
    if (better(pool[mid])) hi=mid;
    else lo=mid+1;
  }
  if (pool.length===limit) pool.pop();
  pool.splice(lo,0,{d,score});
}

// The MCP can resolve a partial selection and its locks before ranking
// thousands of samples. The editor keeps its rows when the loop moves.
export function playableRows(model,bank,notes,scope,loop,ranges=null) {
  return model.tracks.filter(t=>!t.mute && (!scope || scope.has(t.id)))
    .map(t=>line(t,notes,bank,model,!!scope,loop,ranges)).filter(Boolean).sort((a,b)=>b.priority-a.priority);
}

export function orchestra(model,bank,notes,scope=null,loop=null,initialMode=null,ranges=null) {
  // An explicit list scopes the MCP edit. The editor's single [from,to]
  // span changes the analysis while keeping its existing row controls.
  const rows=playableRows(model,bank,notes,scope,loop,Array.isArray(ranges?.[0]) ? ranges : null);
  const originals=new Set(rows.map(r=>r.source.item.ref));
  const total=rows[0]?.weights.map((_,i)=>sum(rows.map(r=>r.weights[i]))) || [];
  const compatible=new Set();
  let mode, prepared=false;

  function candidates(row,filter,limit) {
    const pool=[];
    for (const d of bank.pools.get(row.source.family) || []) {
      if (filter && !filter.has(d)) continue;
      // The registry can expose a local star and a pack alias under one
      // canonical ref. Rank only the descriptor that playback resolves.
      if (mode && bank.byRef.get(d.item.ref)!==d) continue;
      const base=fit(row,d);
      if (!Number.isFinite(base)) continue;
      if (row.source.item.ref!==d.item.ref) compatible.add(d);
      if (originals.has(d.item.ref)) continue;
      const score=mode ? scoreCandidate(row,d,mode) : base;
      if (Number.isFinite(score)) shortlist(pool,d,score,limit,mode);
    }
    if (mode) for (const item of pool) item.reason=explainCandidate(row,item.d,mode);
    return pool;
  }

  function setMode(next=null) {
    if (next===mode) return;
    if (next!=null && !Object.hasOwn(affinityModes,next)) throw new Error('Modalità timbrica non valida');
    mode=next;
    if (mode && !prepared) {
      prepareAffinity(model,bank,rows,ranges ?? loop);
      prepared=true;
    }
    for (const row of rows) row.pool=candidates(row,null,80);
  }
  setMode(initialMode);
  for (const d of bank.seeds) {
    if (!compatible.has(d) && rows.some(r=>Number.isFinite(seedFit(r,d)))) compatible.add(d);
  }

  // Search filters precede truncation. Same instrument in several rows:
  // advertise it once, on its best fit, and pass that ID to plan(selected).
  function ranked(id=null,refs=null,limit=80) {
    if (!Number.isInteger(limit) || limit<=0) return [];
    const filter=refs && new Set(Array.from(refs,ref=>bank.byRef.get(ref)));
    if (filter?.size===0) return [];
    const best=new Map();
    for (const row of rows) {
      if (id!=null && row.t.id!==id) continue;
      let pool=filter ? row.pool.filter(item=>filter.has(item.d)) : row.pool;
      if (pool.length<limit && row.pool.length===80) pool=candidates(row,filter,limit);
      else pool=pool.slice(0,limit);
      for (const item of pool) {
        const ref=item.d.item.ref;
        const old=best.get(ref);
        if (!old || item.score>old.score || item.score===old.score && row.t.id<old.id)
          best.set(ref,{...item,id:row.t.id});
      }
    }
    return [...best.values()].sort((a,b)=>b.score-a.score || (a.d.item.ref<b.d.item.ref ? -1 : 1)).slice(0,limit);
  }
  function accepts(item) {
    return compatible.has(bank.byRef.get(item?.ref));
  }
  function plan(item,{selected,solo=[],mute=[],variation=0,bar}={}) {
    if (!accepts(item)) return null;
    const seed=bank.byRef.get(item.ref);
    let anchor, best=-Infinity;
    for (const r of rows) {
      const t=r.t;
      if (t.mute || mute.includes(t.id) || solo.length && !solo.includes(t.id)) continue;
      const fitScore=seedFit(r,seed);
      if (!Number.isFinite(fitScore)) continue;
      if (mode) {
        if (selected===t.id) { anchor=r; break; }
        // An explicitly picked accent can fill a gap, but an instrument
        // inside its own family always has priority.
        const score=Number.isFinite(fit(r,seed)) ? scoreCandidate(r,seed,mode) : -1;
        if (score>best || score===best && t.id<anchor?.t.id) { anchor=r; best=score; }
        continue;
      }
      // Favour a trigger arriving during playback, including the loop seam.
      let wait=Infinity;
      if (bar!=null) for (const at of r.attacks) {
        const delay=at-bar;
        if (delay>=0) wait=Math.min(wait,delay);
        else if (loop) wait=Math.min(wait,delay+loop[1]-loop[0]);
      }
      const score=fitScore+(selected===t.id ? 4 : 0)+3/(1+Math.max(0,wait)) + Math.min(.6,r.priority);
      if (score>best) { anchor=r; best=score; }
    }
    if (!anchor) return null;
    const choices=new Map(), used=new Set();
    // Per-section residual of the seven bands. Spend the least headroom in
    // sections that already gained energy from a louder or brighter voice.
    const delta=mode ? null : total.map(()=>new Float64Array(7));
    const pick=(r,d)=>{
      used.add(d.item.ref);
      if (r.source.item.ref!==d.item.ref) choices.set(r.t.id,assignment(r,d));
      if (delta) for (let i=0;i<total.length;i++) for (let b=0;b<7;b++)
        delta[i][b]+=r.weights[i]*(d.color[b]-r.source.color[b]);
    };
    pick(anchor,seed);
    for (const r of rows) {
      if (r===anchor || r.t.mute || mute.includes(r.t.id) || solo.length && !solo.includes(r.t.id)) continue;
      if (mode && !variation) {
        const first=r.pool.find(({d})=>!used.has(d.item.ref));
        if (first) pick(r,first.d);
        continue;
      }
      const target=mode ? null : r.source.color.map((v,b)=>{
        let offset=0;
        for (let i=0;i<total.length;i++) offset+=r.weights[i]*delta[i][b]/Math.max(.001,total[i]);
        return .72*v+.28/7-1.6*offset/Math.max(.001,r.priority);
      });
      const salt=hash(item.ref+'|'+r.t.id+'|'+variation);
      let winner,max=-Infinity;
      for (const {d,score} of r.pool) {
        if (used.has(d.item.ref)) continue;
        let error=0;
        if (target) for (let b=0;b<7;b++) error+=(target[b]-d.color[b])**2;
        const diversity=(Math.imul(d.key^salt,2654435761)>>>0)/4294967296;
        const scoreNow=mode ? score+diversity*.75 :
          score-3*error+diversity*1.35+.3*Math.abs(d.bright-seed.bright);
        if (scoreNow>max) { winner=d; max=scoreNow; }
      }
      if (winner) pick(r,winner);
    }
    if (!choices.size) return null;
    return {id:anchor.t.id,choices,variation,arr:previewSounds(model.arr,choices.values()),base:model};
  }
  // Explicit recalls use the user's order and the full eligible bank. They
  // never rewrite a shortlist, affect a score or grant a private sample access.
  const allowed=new Map();
  function recalled(row,ref) {
    const d=bank.byRef.get(ref);
    if (!row || !d || row.source.item.ref===d.item.ref || !Number.isFinite(fit(row,d))) return null;
    if (!allowed.has(d.family)) allowed.set(d.family,new Set(bank.pools.get(d.family)));
    return allowed.get(d.family).has(d) ? d : null;
  }
  function instrument(id,ref) {
    const row=rows.find(r=>r.t.id===id), d=recalled(row,ref);
    return d ? assignment(row,d) : null;
  }
  function recall(id,refs) {
    const row=rows.find(r=>r.t.id===id);
    const list=[], seen=new Set();
    for (const ref of refs) {
      const d=recalled(row,ref);
      if (!d || seen.has(d.item.ref)) continue;
      seen.add(d.item.ref);
      list.push({d,reason:mode ? explainCandidate(row,d,mode) : ''});
    }
    return list;
  }
  return {rows,plan,accepts,instrument,ranked,recall,setMode,get mode(){return mode;}};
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
    if (base.arr.meta?.roccia_locks?.[t.id]?.includes('gain')) {
      const gain=base.arr.sounds?.[old.soundKey]?.gain_db;
      if (gain==null) delete sound.gain_db;
      else sound.gain_db=gain;
      continue;
    }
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
