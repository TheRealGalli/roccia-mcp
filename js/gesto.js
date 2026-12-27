// One gesture, one set of parameters for the live strip and the renderer.
// The analysis is sampled at contact. A sustained note cannot reconfigure
// its own processing on every subsequent FFT frame.
import { clamp } from './vista-geo.js';
const unit=x=>clamp(x,0,1);
const round=x=>Math.round(x*1000)/1000;
const emphasis={
  bass:[1,.62,.22,.08],kick:[1,.58,.36,.15],snare:[.23,.9,1,.62],
  clap:[.09,.68,1,.79],perc:[.32,.82,.86,.54],hat:[.04,.17,.74,1],
  shaker:[.03,.22,.69,1],cymbal:[.08,.24,.66,1],fx:[.45,.6,.87,.9],
  melody:[.32,1,.91,.53],voice:[.1,.77,1,.59],
};

export function response(family,band,balance) {
  const hint=emphasis[family]?.[band] ?? .65;
  if (!balance || !balance.some(v=>v>0)) return hint;
  return .35*hint+.65*Math.sqrt(unit(balance[band]/Math.max(...balance)));
}

export function gesture({family,band,x,y,balance,scope='single',energy=.5,width=.5,lane=0}) {
  const low=family==='bass' || family==='kick';
  const drum=['kick','snare','clap','hat','cymbal','perc','shaker'].includes(family);
  const voice=family==='voice', double=voice && lane===2;
  const affinity=response(family,band,balance);
  const weight=scope==='single' ? 1 : scope==='group' ? .61+.39*affinity : .12+.88*affinity;
  const amount=unit(Math.hypot(y,x*.88)), drive=unit((amount-.16)/.84);
  const strength=drive*weight*(double ? .91 : voice ? .64 : 1);
  const up=Math.max(0,y), down=Math.max(0,-y);
  const open=unit(.5+.32*x+.18*y);
  const density=unit(energy), spread=unit(width);
  const hz=[90,460,2400,8300][band];
  const eq=[[Math.round(hz*2**(.65*x)),round(weight*(y*(y<0?12:8)+x*2)),round(1.45-.83*spread)]];
  const steps=[];
  const name=band===0 ? (y<0?'Sottile':'Fondamento') : band===1 ? (y<0?'Scavo':'Calore') :
    band===2 ? (y<0?'Velluto':'Attacco') : (y<0?'Ombra':'Aria');
  // Small corrections stay proportional. Larger strokes open a new space,
  // reshape transients and generate harmonics instead of just adding gain.
  if (strength<.07) return {steps,eq,label:'EQ',strength};
  const grit=[2.6,3.8,2.1,1.15][band]*(1+.32*x+.28*up-.27*down);
  const saturation=round(1+strength*grit);
  const ratio=round(1+strength*(1.9+2.6*density+(drum?1.4:0)));
  const threshold=round(-12-11*strength-4*down);
  const attack=round((drum?17:low?23:9)*(1-.67*down+.5*up));
  const release=Math.round(48+spread*113+open*70+(low?34:0));
  const room=round(unit((double?.18:0)+[.14,.32,.49,.68][band]+.21*x+.09*up+.08*spread));
  const wet=round(strength*(low?.045:double?.32:voice?.13:drum?.19:.36)*(.44+.78*open+.24*down));
  const damping=round(unit(.79-.14*band-.16*x+.13*down));
  const db=round(strength*(1.1+1.4*density-1.6*up));
  steps.push({effect:'saturate',params:{drive:saturation}},
    {effect:'compressor',params:{threshold_db:threshold,ratio,attack_ms:attack,release_ms:release}},
    {effect:'gain',params:{db}});
  if (wet>.008) steps.push({effect:'reverb',params:{room,hp:low?420:drum?300:200,wet,damping}});
  const space=room<.3?'Studio':room<.6?'Sala':'Hall';
  return {steps,eq,label:name+' · '+space,strength};
}

// Object key order can change during an MCP round trip. Claim an existing
// block only if it matches uniquely, even if an agent added more stages.
export function equal(a,b) {
  if (a===b) return true;
  if (!a || !b || typeof a!=='object' || typeof b!=='object' || Array.isArray(a)!==Array.isArray(b)) return false;
  const keys=Object.keys(a);
  return keys.length===Object.keys(b).length && keys.every(k=>Object.hasOwn(b,k) && equal(a[k],b[k]));
}

export function sculptBlock(arr,id) {
  const saved=arr?.meta?.roccia_sculpt?.[id];
  const inserts=arr?.tracks.find(t=>t.id===id)?.inserts;
  if (!Array.isArray(saved) || !saved.length || !Array.isArray(inserts)) return null;
  let index=-1;
  for (let i=0;i<=inserts.length-saved.length;i++) {
    if (!saved.every((step,k)=>equal(inserts[i+k],step))) continue;
    if (index>=0) return null;
    index=i;
  }
  return index<0 ? null : {index,steps:inserts.slice(index,index+saved.length)};
}

export function savedSculpt(arr,id) {
  return sculptBlock(arr,id)?.steps ?? null;
}

export function protectSteps(arr,id,steps) {
  const locked=new Set(arr?.meta?.roccia_rack?.[id]?.locked || []);
  if (arr?.meta?.roccia_locks?.[id]?.includes('gain')) locked.add('gain');
  const previous=savedSculpt(arr,id);
  if (!previous) return steps.filter(s=>!locked.has(s.effect));
  for (const step of previous) if (step.bypass || step.mix===0) locked.add(step.effect);
  // A bypass or a deliberate parallel blend survives the next stroke.
  const next=steps.filter(s=>!locked.has(s.effect)).map(s=>{
    const old=previous.find(p=>p.effect===s.effect);
    return old ? {...old,params:s.params} : s;
  });
  const result=[];
  for (const old of previous) {
    if (locked.has(old.effect)) result.push(old);
    else {
      const i=next.findIndex(s=>s.effect===old.effect);
      if (i>=0) result.push(next.splice(i,1)[0]);
    }
  }
  // Follow the existing order and place newly requested stages in their
  // conventional slot, without sorting manually ordered or locked stages.
  const order=['saturate','compressor','gain','reverb'];
  for (const step of next) {
    const i=result.findIndex(s=>order.indexOf(s.effect)>order.indexOf(step.effect));
    result.splice(i<0?result.length:i,0,step);
  }
  return result;
}

// Do not report a calculated gain correction if that stage was protected
// or left bypassed. The source adjustment, if any, is independent.
export function appliedReport(arr,id,steps,report) {
  const gain=steps?.find(s=>s.effect==='gain');
  const held=arr.meta?.roccia_locks?.[id]?.includes('gain') ||
    arr.meta?.roccia_rack?.[id]?.locked?.includes('gain');
  const result={...report};
  if (!gain || gain.bypass || gain.mix===0 || held) result.trimDb=0;
  const stage=(effect)=>{
    const step=steps?.find(s=>s.effect===effect);
    return step && !step.bypass && step.mix!==0 && !arr.meta?.roccia_rack?.[id]?.locked?.includes(effect);
  };
  if (result.why==='Attacco più lento' && !stage('compressor')) result.why='Cresta alta';
  if (result.why==='Compressione più leggera' && !stage('compressor')) result.why='Dinamica uniforme';
  if (result.why==='Meno ambiente sui lati' && !stage('reverb')) result.why='Sorgente ampia';
  return result;
}

// Never audition a replacement which cannot subsequently be kept.
export function liveSteps(arr,id,steps) {
  if (!steps.length || arr.meta?.roccia_locks?.[id]?.includes('inserts')) return [];
  const previous=savedSculpt(arr,id);
  if (!previous && arr.meta?.roccia_sculpt?.[id]?.length) return [];
  const next=protectSteps(arr,id,steps);
  const t=arr.tracks.find(t=>t.id===id);
  if (!t || (t.inserts?.length || 0)-(previous?.length || 0)+next.length>32) return [];
  return next;
}

// Keep filters created in the mix identifiable after editing one sample.
export function appendBells(arr,id,eq,bells) {
  const suffix=arr.meta?.roccia_vertices?.[id]?.filters;
  const n=suffix?.length && equal(suffix,eq.slice(-suffix.length)) ? suffix.length : 0;
  const i=eq.length-n;
  return [...eq.slice(0,i),...bells,...eq.slice(i)];
}

export function saveSculpt(arr,id,steps,{replace=false,locked}={}) {
  if (!steps?.length && !replace) return;
  const t=arr.tracks.find(t=>t.id===id);
  const old=sculptBlock(arr,id);
  if (!old && arr.meta?.roccia_sculpt?.[id]?.length) throw new Error('Catena cambiata o ambigua su '+id+' · controlla gli insert.');
  const prior=t.inserts || [], start=old?.index ?? prior.length;
  const n=old?.steps.length || 0;
  if (!replace) steps=protectSteps(arr,id,steps);
  if (prior.length-n+steps.length>32) throw new Error('Catena piena su '+id);
  t.inserts=[...prior.slice(0,start),...steps,...prior.slice(start+n)];
  const prev=arr.meta?.roccia_rack?.[id];
  const rack={order:'post_eq',locked:locked ?? prev?.locked ?? [],
    ids:steps.map(s=>'forma/'+s.effect)};
  arr.meta={...arr.meta,roccia_sculpt:{...arr.meta?.roccia_sculpt,[id]:structuredClone(steps)},
    roccia_rack:{...arr.meta?.roccia_rack,[id]:rack}};
}
