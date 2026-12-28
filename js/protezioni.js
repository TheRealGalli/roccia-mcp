import {trackEvents} from './model.js';
import {savedSculpt, equal} from './gesto.js';

export function changesPitch(step) {
  return ['pitch_correct','harmony','vocoder'].includes(step.effect) ||
    (step.effect==='plugin' && ['Quackapella','Signalsmith Stretch'].includes(step.params?.name));
}

function value(arr,t,k) {
  const {gain_db=0,...sound}=arr.sounds?.[t.sound] || {};
  if(k==='source') return [t.stem,t.sound,sound];
  const curves=(...types)=>(t.automation || []).filter(a=>types.includes(a.type));
  const stages=(...types)=>(t.inserts || []).filter(s=>types.includes(s.effect));
  if(k==='gain') return [t.gain_db??0,gain_db,curves('volume'),stages('gain')];
  if(k==='eq') return [t.eq||[],curves('hp','lp'),stages('eq','highpass','lowpass')];
  if(k==='inserts') return [t.inserts||[],arr.buses?.[t.bus]?.compressor];
  if(k==='notes' || k==='timing') {
    const pitched=(t.inserts || []).filter(changesPitch);
    if(t.stem) return k==='timing'?[t.parts,arr.bpm]:pitched;
    const ev=trackEvents(arr,t);
    if(k==='notes') return [Object.hasOwn(t,'tuning')?t.tuning:arr.tuning,t.tuning_root??arr.tuning_root,
      ev.map(e=>[e.note,e.vel]),pitched];
    return [t.release_ms ?? 4,ev.map(e=>[e.t,e.max_s,e.choke,e.align_end])];
  }
  return t[k] || [];
}

export function assertLocks(before,after) {
  const meta=before.meta;
  if (!meta?.roccia_locks && !meta?.roccia_rack) return;
  for (const t of before.tracks) {
    const id=t.id, keys=meta.roccia_locks?.[id], effects=meta.roccia_rack?.[id]?.locked;
    if(!keys?.length && !effects?.length) continue;
    const target=after.tracks.find(row=>row.id===id);
    const blocked=k=>{throw Error(id+' · '+k+' bloccato. Sblocca prima di modificare.');};
    for (const k of keys || []) if (!target || !equal(value(before,t,k),value(after,target,k))) blocked(k);
    for (const k of effects || []) {
      const stage=a=>savedSculpt(a,id)?.filter(s=>s.effect===k);
      if(!target || !equal(stage(before),stage(after))) blocked(k);
    }
  }
}
