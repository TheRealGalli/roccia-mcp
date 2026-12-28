// One editable audition. A numbered version lends only an indexed instrument.
// The current notes, rack, routing, mix and other rows remain authoritative.
import { edit, cellOf } from './model.js';
import { inRegion, montage } from './montaggio.js';
import { balanceOrchestra } from './orchestra.js';

export const protections = {
  source:'Sorgente', notes:'Note', timing:'Tempo', gain:'Livello',
  eq:'EQ', inserts:'Effetti', automation:'Automazioni',
};

export function startingRange(selection, bars, loop) {
  if (selection?.scope==='zona' && selection.bars) return [...selection.bars];
  if (selection?.scope!=='riga' && selection?.hits?.length) {
    let lo=Infinity, hi=-Infinity;
    for (const h of selection.hits) {
      const c=cellOf(h.bar,h.step);
      lo=Math.min(lo,c);
      hi=Math.max(hi,c);
    }
    return [Math.max(0,(lo-.5)/16),Math.min(bars,(hi+.5)/16)];
  }
  return loop ? [...loop] : [0,bars];
}

export function instrumentFromVersion(engine, donor, track) {
  const other=donor.tracks?.find(t=>t.id===track.id);
  if (!other?.sound || other.stem || other.bus!==track.bus || donor.meta?.voice_takes?.[track.id]) return null;
  const ref=donor.sounds?.[other.sound]?.file;
  return ref ? engine.instrument(track.id,ref) : null;
}

export function restriction(base,id,[from,to]) {
  const row=base.byId.get(id);
  const locks=base.arr.meta?.roccia_locks?.[id] || [];
  if (!row || row.kind!=='sound' || locks.includes('source')) return 'Sorgente protetta · '+id;
  if ((from!==0 || to!==base.bars) && (locks.includes('notes') || locks.includes('timing')))
    return 'Note o tempo protetti · scegli la riga intera per '+id;
  if (!row.events.some(e=>e.vel>0 && inRegion(e.bar+e.step/16,e.align_end,from,to)))
    return 'Nessun attacco nell’intervallo · '+id;
}

export function trialPlan(base, choices, [from,to], sample) {
  if (!(from>=0 && from<to && to<=base.bars)) throw new Error('Controlla le battute di inizio e fine.');
  if (!choices.size) throw new Error('Scegli un suono per la prova B.');
  const full=from===0 && to===base.bars;
  for (const id of choices.keys()) {
    const reason=restriction(base,id,[from,to]);
    if (reason) throw new Error(reason);
  }
  const plan={base,choices,arr:edit.setSounds(base.arr,choices.values())};
  balanceOrchestra(plan,sample || (()=>null));
  if (full) return {arr:plan.arr, parents:new Map()};
  plan.arr.meta.roccia_constellation={tracks:[...choices.keys()]};
  const {arr,changes}=montage(base.arr,{trial:plan.arr},[{version:'trial',from,to}]);
  return {arr,parents:new Map(changes.filter(c=>c.id!==c.target).map(c=>[c.target,c.id]))};
}

// Apply the locks after a successful audition so a new protection can freeze
// the result. Locks already present when opening the dialog stay in force.
export function setProtections(arr, changed, parents=new Map()) {
  if (!changed.size) return arr;
  const locks=new Map(Object.entries(arr.meta?.roccia_locks || {}));
  function put(id,values) {
    if (values.length) locks.set(id,[...values]);
    else locks.delete(id);
  }
  for (const [id,values] of changed) put(id,values);
  for (const [child,id] of parents) if (changed.has(id)) put(child,changed.get(id));
  return {...arr,meta:{...arr.meta,roccia_locks:Object.fromEntries(locks)}};
}
