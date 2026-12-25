// Local, stateless bridge to the actual Studio planner. No web server or DOM.
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { studioRows } from './web/js/row-refs.js';
import { buildModel, edit, partToHits } from './web/js/model.js';
import { splitTrackId, volumeDip } from './web/js/model-split.js';
import { melodicParts } from './web/js/affinita.js';
import { makeSearch } from './web/js/cerca-stelle.js';
import { combineScores } from './web/js/spartito.js';
import { orchestra, palette, balanceOrchestra } from './web/js/orchestra.js';

function check(value, message) {
  if (!value) throw new Error(message);
}

function planning({arr, score, versionScore, catalog, query, tracks, limit, mode, seed, variation, overrides}) {
  const model = buildModel(arr);
  const bytes = data => data ? Buffer.from(data, 'base64') : null;
  const notes = melodicParts(combineScores(bytes(score), bytes(versionScore)), model);
  const bank = palette(catalog);
  const engine = orchestra(model, bank, notes, tracks ? new Set(tracks) : null);
  const ids = engine.rows.map(r => r.t.id);
  for (const id of tracks || []) check(ids.includes(id), 'Unavailable or protected row: '+id);
  if (mode === 'search') {
    const results = makeSearch(catalog)(query).filter(item => engine.accepts(item));
    return {catalog:catalog.length, matches:results.length, rows:engine.rows.map(({t,events}) => ({
      id:t.id, bus:t.bus, ref:t.ref, midi:!!events, attacks:(events || t.events).length
    })), sounds:results.slice(0,limit).map(item => {
      const {ref,role,category,description,root_midi,duration_s,licence}=item;
      const summary={ref,role,category,description,root_midi,duration_s,licence};
      if (!item.generated) return summary;
      const {name,mcp_ref,recipe,genre_tags,bands,star,music_use,credit,peak_db,loudness_lufs,width_db,centroid_hz}=item;
      return {...summary,generated:true,name,mcp_ref,recipe,genre_tags,bands,star,music_use,credit,
        peak_db,loudness_lufs,width_db,centroid_hz};
    })};
  }
  const plan = (planner, ref) => {
    const item = bank.byRef.get(ref)?.item;
    check(item && planner.accepts(item), 'Sound missing, protected or incompatible: '+ref);
    const result = planner.plan(item,{variation});
    check(result, 'No replacement for '+ref);
    return result.choices;
  };
  const choices = seed ? plan(engine,seed) : new Map();
  for (const [id,ref] of Object.entries(overrides)) {
    check(ids.includes(id), 'Outside scope or protected: '+id);
    choices.set(id,plan(orchestra(model,bank,notes,new Set([id])),ref).get(id));
  }
  check(choices.size, 'Specify a compatible seed or overrides');
  return {choices:[...choices.values()], previous:[...choices.keys()].map(id => {
    const row = model.byId.get(id);
    return row.kind === 'sound' ? row.ref : null;
  })};
}

// The Python decoder sends only attack/sustain samples for this plan.
function balance(arr, choices, buffers, trims) {
  const base = buildModel(arr);
  const plan = {base,arr:edit.setSounds(arr,choices),choices:new Map(choices.map(c=>[c.id,c]))};
  const cache = new Map();
  balanceOrchestra(plan, ref => {
    if (!Object.hasOwn(buffers,ref)) return null;
    if (!cache.has(ref)) {
      const {rate,channels,data} = buffers[ref];
      const samples = new Float32Array(Uint8Array.from(Buffer.from(data,'base64')).buffer);
      const length = samples.length/channels;
      cache.set(ref,{length,numberOfChannels:channels,sampleRate:rate,
        getChannelData:i=>samples.subarray(i*length,(i+1)*length)});
    }
    return cache.get(ref);
  });
  for (const [id,db] of Object.entries(trims)) {
    const row=plan.arr.tracks.find(t=>t.id===id);
    check(plan.choices.has(id) && Number.isFinite(db) && Math.abs(db)<=12,'Invalid trim on '+id);
    const sound=plan.arr.sounds[row.sound];
    sound.gain_db=+(sound.gain_db+db).toFixed(2);
  }
  return plan.arr;
}

const position = hit => hit[0]+hit[1]/16;
const contains = (intervals,t) => intervals.some(([lo,hi])=>lo<=t && t<hi);
function select(parts, keep) {
  return parts.map(partToHits).map(p=>({...p,hits:p.hits.filter(h=>keep(position(h)))}))
    .filter(p=>p.hits.length);
}

// A choke group used to live in a single sampler. Cap only the tails
// whose next trigger now belongs to a different line.
function preserveChokes(row,parts,belongs) {
  const events=[];
  for (const p of parts) {
    for (const h of p.hits) events.push({h,pos:position(h),choke:p.choke ?? row.choke});
  }
  events.sort((a,b)=>a.pos-b.pos);
  for (let i=0;i<events.length-1;i++) {
    const {h,pos,choke}=events[i], next=events[i+1].pos;
    if (!choke || next<=pos || belongs(pos)===belongs(next)) continue;
    const steps=(next-pos)*16;
    if (!h[4] || h[4]>steps) {
      if (h.length===3) h.push(null);
      h[4]=steps;
    }
  }
  return parts;
}

function attach(arr, donor, row, id) {
  let key=id, n=2;
  while (Object.hasOwn(arr.sounds,key)) key=id+'-'+n++;
  const sound=donor.sounds[row.sound];
  arr.sounds[key]=sound;
  for (const k of ['roccia_vertices','roccia_sculpt','roccia_forme','constellation_mix','roccia_midi']) {
    const item=donor.meta?.[k]?.[row.id];
    if (item) (arr.meta[k] ??= {})[id]=structuredClone(item);
    else if (arr.meta[k]) delete arr.meta[k][id];
  }
  const rules=arr.sidechain || [];
  for (const sc of Array.isArray(rules) ? rules : [rules]) {
    if (row.id===id) continue;
    if (sc.from===row.id) sc.from=[row.id,id];
    else if (Array.isArray(sc.from) && sc.from.includes(row.id)) sc.from.push(id);
  }
  return key;
}

// Select exact attacks, including microtiming and chords. Repeated visits to
// a universe share one child line. No cutting or concatenation of masters.
function montage(arr, donors, regions) {
  const out=structuredClone(arr);
  out.meta ??= {};
  out.sounds ??= {};
  const touched=[];
  const selected=new Map();
  for (const {version,from,to,tracks} of regions) {
    const donor=donors[version];
    const available=donor.meta.roccia_constellation.tracks;
    for (const id of tracks || available) {
      check(available.includes(id), 'No replacement in '+version+' for '+id);
      if (!selected.has(id)) selected.set(id,[]);
      const spans=selected.get(id);
      check(!spans.some(s=>from<s.to && s.from<to), 'Overlapping changes on '+id);
      spans.push({from,to,version});
    }
  }
  for (const [id,spans] of selected) {
    const original=out.tracks.find(t=>t.id===id);
    check(original, 'Missing row '+id);
    const groups=new Map(), active=[];
    for (const {from,to,version} of spans.sort((a,b)=>a.from-b.from)) {
      const donor=donors[version];
      const row=donor.tracks.find(t=>t.id===id);
      check(row?.sound && donor.sounds[row.sound], 'Missing sound '+version+'/'+id);
      if (!original.stem) check(isDeepStrictEqual(original.parts,row.parts),'Changed score on '+id);
      const part=select(row.parts,t=>from<=t && t<to);
      if (!part.length) continue;
      if (!groups.has(version)) groups.set(version,{donor,row,ranges:[]});
      groups.get(version).ranges.push([from,to]);
      const last=active.at(-1);
      if (last && last[1]===from) last[1]=to;
      else active.push([from,to]);
    }
    if (!active.length) continue;
    const full=active.length===1 && active[0][0]===0 && active[0][1]===arr.bars;
    const source=original.stem ? null : preserveChokes(original,original.parts.map(partToHits),
      t=>spans.find(s=>t>=s.from && t<s.to)?.version);
    const left=source && select(source,t=>!contains(active,t));
    const reuse=original.stem ? full : !left.length;
    if (!reuse && original.stem) {
      for (const span of active) original.automation=volumeDip(original.automation,...span);
    } else if (!reuse) original.parts=left;
    let first=true, insert=out.tracks.indexOf(original)+1;
    for (const [version,{donor,row,ranges}] of groups) {
      const parts=select(source || row.parts,t=>contains(ranges,t));
      if (!source) {
        for (const p of parts) for (const h of p.hits) {
          const pos=position(h);
          const end=active.find(([a,b])=>a<=pos && pos<b)[1];
          h[4]=Math.min(h[4],(end-pos)*16);
        }
      }
      const target=first && reuse ? id : splitTrackId(out,id);
      const sound=attach(out,donor,row,target);
      const child={...structuredClone(row),id:target,sound,parts};
      if (target===id) out.tracks[out.tracks.indexOf(original)]=child;
      else {
        delete child.main;
        out.tracks.splice(insert++,0,child);
      }
      first=false;
      touched.push({id,target,version,ranges,ref:donor.sounds[row.sound].file,
        attacks:parts.reduce((n,p)=>n+p.hits.length,0)});
    }
  }
  check(touched.length, 'No attacks in these regions');
  return {arr:out,changes:touched};
}

function run(q) {
  if (q.op==='rows') return studioRows(buildModel(q.arr));
  if (q.op==='plan') return planning(q);
  if (q.op==='montage') return montage(q.arr,q.donors,q.regions);
  const donor=balance(q.arr,q.choices,q.buffers,q.trims);
  const changes=q.choices.map(({id,ref})=>({id,ref}));
  donor.meta.roccia_constellation={tracks:changes.map(c=>c.id)};
  if (q.ranges) return montage(q.arr,{draft:donor},q.ranges.map(([from,to])=>({version:'draft',from,to})));
  return {arr:donor,changes};
}
try {
  process.stdout.write(JSON.stringify(run(JSON.parse(readFileSync(0,'utf8')))));
} catch (error) {
  process.stderr.write(error.message);
  process.exitCode=1;
}
