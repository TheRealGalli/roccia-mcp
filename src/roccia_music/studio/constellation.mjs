// Local, stateless bridge to the actual Studio planner. No web server or DOM.
import { readFileSync } from 'node:fs';
import { studioRows } from './web/js/row-refs.js';
import { buildModel, edit } from './web/js/model.js';
import { montage } from './web/js/montaggio.js';
import { melodicParts, explainCandidate } from './web/js/affinita.js';
import { makeSearch } from './web/js/cerca-stelle.js';
import { combineScores } from './web/js/spartito.js';
import { orchestra, palette, balanceOrchestra, playableRows } from './web/js/orchestra.js';

function check(value, message) {
  if (!value) throw new Error(message);
}

function writtenParts(model,score,versionScore,bars) {
  const bytes = data => data ? Buffer.from(data, 'base64') : null;
  const end=Number.isFinite(bars?.[1]) ? Math.min(model.bars,bars[1]) : model.bars;
  return melodicParts(combineScores(bytes(score), bytes(versionScore)),model,bars?.[0] ?? 0,end);
}

// Project the same written gates that a replacement will use. Do not fetch
// the sample catalogue or open a second Node process for a row inspection.
function rowInfo({arr,number,bars,score,versionScore,includeScore}) {
  const model=buildModel(arr),rows=studioRows(model);
  if (!includeScore) return rows;
  const ids=number==null ? null : new Set(rows[number-1]?.tracks.map(t=>t.id));
  const tracks=model.tracks.filter(t=>(!ids || ids.has(t.id)) && !arr.meta?.voice_takes?.[t.id]);
  const written=writtenParts({...model,tracks},score,versionScore,bars);
  const parts=[];
  for (const [id,events] of written) {
    parts.push([id,events.map(e=>[e.bar,e.step,e.vel,e.note,e.max_s/model.stepS])]);
  }
  return {rows,parts:Object.fromEntries(parts)};
}

function planning({arr, score, versionScore, catalog, query, tracks, limit, mode, seed, variation, overrides, ranges,
                   affinity=null, seed_role='', candidate_refs=null}) {
  const model = buildModel(arr);
  const notes = writtenParts(model,score,versionScore);
  const bank = palette(catalog);
  let scope=tracks ? new Set(tracks) : null;
  if (mode==='variations' && ranges) {
    const partial=ranges.length!==1 || ranges[0][0]!==0 || ranges[0][1]!==model.bars;
    const ids=playableRows(model,bank,notes,scope,null,ranges).filter(({locks,t})=>
      !(partial && (locks.includes('notes') || locks.includes('timing') ||
        t.kind==='stem' && locks.includes('automation')))).map(r=>r.t.id);
    scope=new Set(ids);
  }
  const engine=orchestra(model,bank,notes,scope,null,affinity,ranges);
  const ids = engine.rows.map(r => r.t.id);
  for (const id of tracks || []) check(ids.includes(id), 'Unavailable or protected row: '+id);
  if (mode==='variations') {
    const skipped=[];
    // Only the public, licensed neighbour pools. No private takes as random seeds.
    function* candidates() {
      if (candidate_refs) {
        // The same protected, playable pool as automatic casts, in the caller's order.
        // Resolve pack aliases to canonical refs without allowing a text fallback.
        const eligible=new Set(engine.ranked(ids[0],new Set(candidate_refs)).map(r=>r.d));
        for (const ref of candidate_refs) {
          const d=bank.byRef.get(ref);
          if (!eligible.delete(d)) { skipped.push(ref); continue; }
          yield {item:d.item,selected:ids[0],requested:ref};
        }
      } else if (affinity || seed_role) {
        // A description containing "piano" can refer to dynamics on a choir recording.
        // Match the exact catalogue role before truncation, leaving the rest of the cast free.
        const items=query.trim() ? makeSearch(catalog)(query) : catalog;
        const refs=query.trim() || seed_role ? new Set(items.filter(item=>
          !seed_role || String(item.role || '').trim().toLowerCase()===seed_role).map(i=>i.ref)) : null;
        for (const {id,d} of engine.ranked(null,refs)) {
          if (!seed_role || String(d.item.role || '').trim().toLowerCase()===seed_role) yield {item:d.item,selected:id};
        }
      } else if (query.trim()) {
        // Search the entire eligible catalog before truncating to the best local fits.
        const allowed=new Set([...bank.pools.values()].flat().map(d=>d.item));
        const original=new Set(engine.rows.map(r=>r.source.item.ref));
        for (const item of makeSearch(catalog)(query)) {
          if (allowed.has(item) && !original.has(item.ref) && engine.accepts(item)) yield {item};
        }
      } else {
        for (let k=0;k<80;k++) for (const row of engine.rows) {
          if (row.pool[k]) yield {item:row.pool[k].d.item};
        }
      }
    }
    const used=new Set(), plans=[];
    const rowsById=new Map(engine.rows.map(r=>[r.t.id,r]));
    for (const {item,selected,requested} of candidates()) {
      if (used.has(item.ref)) continue;
      used.add(item.ref);
      const variation=plans.length;
      const plan=engine.plan(item,{variation,selected});
      if (!plan) { if (requested) skipped.push(requested); continue; }
      const choices=[...plan.choices.values()];
      const key=JSON.stringify(choices.map(c=>[c.id,c.ref]).sort());
      if (plans.some(p=>p.key===key)) continue;
      const proposal={key,seed:item.ref,variation,choices};
      if (requested && requested!==item.ref) proposal.requested=requested;
      if (affinity) {
        proposal.details=Object.fromEntries(choices.map(({id,ref})=>{
          const d=bank.byRef.get(ref);
          const reason=explainCandidate(rowsById.get(id),d,affinity);
          const {role,root_midi,music_use,licence,credit}=d.item;
          return [id,{reason,role,root_midi,music_use,licence,credit}];
        }));
      }
      plans.push(proposal);
      if (plans.length===limit) break;
    }
    const roles = plans.length ? undefined : [...new Set([...bank.pools.values()].flat()
      .filter(d=>engine.accepts(d.item)).map(d=>d.item.role).filter(Boolean))].sort().slice(0,64);
    return {plans,roles,skipped,rows:engine.rows.map(r=>({id:r.t.id,ref:r.t.kind==='sound' ? r.t.ref : null}))};
  }
  if (mode === 'search') {
    const results = makeSearch(catalog)(query).filter(item => engine.accepts(item));
    const roles=[...new Set(results.map(item=>item.role).filter(Boolean))].sort().slice(0,64);
    return {catalog:catalog.length, matches:results.length, roles, rows:engine.rows.map(({t,events}) => ({
      id:t.id, bus:t.bus, ref:t.ref, midi:!!events, attacks:(events || t.events).length
    })), sounds:results.slice(0,limit).map(item => {
      const {ref,role,category,description,root_midi,duration_s,licence}=item;
      const summary={ref,name:item.name,role,category,description,root_midi,duration_s,licence};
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
    check(!arr.meta?.roccia_locks?.[id]?.includes('gain'), 'Gain protected on '+id);
    const sound=plan.arr.sounds[row.sound];
    sound.gain_db=+(sound.gain_db+db).toFixed(2);
  }
  return plan.arr;
}

function run(q) {
  if (q.op==='rows') return rowInfo(q);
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
