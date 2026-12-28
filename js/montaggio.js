// The same non-destructive instrument montage runs in Studio and the MCP bridge.
import { partToHits } from './model.js';
import { splitTrackId, volumeDip } from './model-split.js';

function check(value,message) {
  if (!value) throw new Error(message);
}

// JSON objects can be serialised in a different property order.
function equal(a,b) {
  if (a===b) return true;
  if (!a || !b || typeof a!=='object' || typeof b!=='object' || Array.isArray(a)!==Array.isArray(b)) return false;
  const keys=Object.keys(a);
  return keys.length===Object.keys(b).length && keys.every(k=>Object.hasOwn(b,k) && equal(a[k],b[k]));
}

const position = hit => hit[0]+hit[1]/16;
// A rise ending on the downbeat belongs to the preceding section. A
// forward hit at that exact position starts the following section.
export function inRegion(at,alignEnd,from,to) {
  return alignEnd ? from<at && at<=to : from<=at && at<to;
}
const contains = (intervals,t,end) => intervals.some(([lo,hi])=>inRegion(t,end,lo,hi));
function select(row,parts,keep) {
  return parts.map(partToHits).map(p=>({...p,hits:p.hits.filter(h=>keep(position(h),p.align_end ?? row.align_end))}))
    .filter(p=>p.hits.length);
}

// A choke group used to live in a single sampler. Cap only the tails
// whose next trigger now belongs to a different line.
function preserveChokes(row,parts,belongs) {
  const events=[];
  for (const p of parts) {
    for (const h of p.hits) events.push({h,pos:position(h),choke:p.choke ?? row.choke,end:p.align_end ?? row.align_end});
  }
  events.sort((a,b)=>a.pos-b.pos);
  for (let i=0;i<events.length-1;i++) {
    const {h,pos,choke,end}=events[i], next=events[i+1];
    if (!choke || end || next.pos<=pos || belongs(pos,end)===belongs(next.pos,next.end)) continue;
    const steps=(next.pos-pos)*16;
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
  arr.sounds[key]=structuredClone(sound);
  if (id!==row.id && arr.meta.roccia_locks?.[row.id]) {
    arr.meta.roccia_locks[id]=[...arr.meta.roccia_locks[row.id]];
  }
  for (const k of ['roccia_vertices','roccia_rack','roccia_sculpt','roccia_forme','constellation_mix','roccia_midi']) {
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
export function montage(arr, donors, regions) {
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
    const locks=arr.meta?.roccia_locks?.[id] || [];
    check(!locks.includes('source'), 'Source protected on '+id);
    const groups=new Map(), active=[];
    for (const {from,to,version} of spans.sort((a,b)=>a.from-b.from)) {
      const donor=donors[version];
      const row=donor.tracks.find(t=>t.id===id);
      check(row?.sound && donor.sounds[row.sound], 'Missing sound '+version+'/'+id);
      if (!original.stem) check(equal(original.parts,row.parts),'Changed score on '+id);
      if (locks.includes('gain')) {
        const old=arr.sounds?.[original.sound]?.gain_db;
        check((old ?? 0)===(donor.sounds[row.sound].gain_db ?? 0), 'Gain protected on '+id);
      }
      const part=select(original.stem ? row : original,row.parts,(t,end)=>inRegion(t,end,from,to));
      if (!part.length) continue;
      if (!groups.has(version)) groups.set(version,{donor,row,ranges:[]});
      groups.get(version).ranges.push([from,to]);
      const last=active.at(-1);
      if (last && last[1]===from) last[1]=to;
      else active.push([from,to]);
    }
    if (!active.length) continue;
    const full=active.length===1 && active[0][0]===0 && active[0][1]===arr.bars;
    const scoreLocked=locks.includes('notes') || locks.includes('timing');
    check(!scoreLocked || (full && !original.stem && groups.size===1), 'Score protected on '+id);
    check(!original.stem || full || !locks.includes('automation'), 'Automation protected on '+id);
    const source=original.stem ? null : preserveChokes(original,original.parts.map(partToHits),
      (t,end)=>spans.find(s=>inRegion(t,end,s.from,s.to))?.version);
    const left=source && select(original,source,(t,end)=>!contains(active,t,end));
    const reuse=original.stem ? full : !left.length;
    if (!reuse && original.stem) {
      for (const span of active) original.automation=volumeDip(original.automation,...span);
    } else if (!reuse) original.parts=left;
    let first=true, insert=out.tracks.indexOf(original)+1;
    for (const [version,{donor,row,ranges}] of groups) {
      const parts=full && groups.size===1 && source ? structuredClone(original.parts) :
        select(source ? original : row,source || row.parts,(t,end)=>contains(ranges,t,end));
      if (!source) {
        for (const p of parts) for (const h of p.hits) {
          const pos=position(h);
          const end=active.find(([a,b])=>a<=pos && pos<b)[1];
          h[4]=Math.min(h[4],(end-pos)*16);
        }
      }
      const target=first && reuse ? id : splitTrackId(out,id);
      const sound=attach(out,donor,row,target);
      // A donor supplies a sound, never another mix or automation lane.
      const child={...structuredClone(arr.tracks.find(t=>t.id===id)),id:target,sound,parts};
      delete child.stem;
      if (!scoreLocked && row.note!=null) child.note ??= row.note;
      if (target===id) out.tracks[out.tracks.indexOf(original)]=child;
      else {
        delete child.main;
        out.tracks.splice(insert++,0,child);
      }
      first=false;
      touched.push({id,target,version,ranges,ref:donor.sounds[row.sound].file,
        attacks:parts.reduce((n,p)=>n+partToHits(p).hits.length,0)});
    }
  }
  check(touched.length, 'No attacks in these regions');
  return {arr:out,changes:touched};
}
