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

// Replace only the exact suffix authored here. Never infer ownership of
// an external insert just because it has the same plugin name.
export function savedSculpt(arr,id) {
  const saved=arr?.meta?.roccia_sculpt?.[id];
  if (!Array.isArray(saved) || !saved.length) return null;
  const inserts=arr.tracks.find(t=>t.id===id)?.inserts;
  if (!Array.isArray(inserts) || inserts.length<saved.length) return null;
  const tail=inserts.slice(-saved.length);
  return JSON.stringify(tail)===JSON.stringify(saved) ? tail : null;
}

export function saveSculpt(arr,id,steps) {
  if (!steps?.length) return;
  const t=arr.tracks.find(t=>t.id===id);
  const n=savedSculpt(arr,id)?.length || 0;
  const prior=t.inserts || [];
  if (prior.length-n+steps.length>32) throw new Error('Catena piena su '+id);
  t.inserts=prior.slice(0,prior.length-n).concat(steps);
  arr.meta={...arr.meta,roccia_sculpt:{...arr.meta?.roccia_sculpt,[id]:steps}};
}
