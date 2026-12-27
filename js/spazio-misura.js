// Probe the actual PCM at its written pitch and timing. A quick estimate
// before inserts, never an attempt to separate or transcribe a stereo mix.
import { automationAt } from './audio.js';
import { mayOverlap, sampleBacking } from './bilancia.js';
import { checkLocks, cropCurve, changeMovement } from './automazione-curve.js';
import { isVoice, printedVoice, voiceSlot } from './vista-geo.js';
import { musicBus } from './auto-voce.js';
import { bakedMix } from './mix-auto.js';
import { assertLocks } from './protezioni.js';
import { equal } from './gesto.js';

const RATE=24000, HOP=.05, N=192;
const hann=Float64Array.from({length:N},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/N));
const coeff=Float64Array.from({length:17},(_,i)=>2*Math.cos(2*Math.PI*(8+i)/N));
const clamp=(v,min,max)=>Math.max(min,Math.min(v,max));
const db=v=>10*Math.log10(Math.max(1e-12,v));
const round=v=>Math.round(v*100)/100;

// Hann-windowed Goertzel bins, spaced 125 Hz from 1 to 3 kHz. Keep three
// adjacent bands on BOTH channels. Opposite-panned parts compete less.
function presence(buffer) {
  const frames=[];
  const scratch=new Float64Array(N);
  for (let k=0;k*HOP*RATE+N<=buffer.length;k++) {
    const start=k*HOP*RATE;
    const at=Math.min(buffer.length-N,Math.round(start+(HOP*RATE-N)/2));
    const bands=new Float64Array(6);
    let level=0;
    for (let side=0;side<2;side++) {
      const samples=buffer.getChannelData(side);
      let energy=0;
      for (let i=0;i<N;i++) {
        const x=samples[at+i];
        energy+=x*x;
        scratch[i]=x*hann[i];
      }
      level+=energy/(2*N);
      if (energy/N<1e-8) continue;
      for (let bin=0;bin<coeff.length;bin++) {
        const c=coeff[bin];
        let a=0,b=0;
        for (let i=0;i<N;i++) {
          const y=scratch[i]+c*a-b;
          b=a;
          a=y;
        }
        bands[side*3+(bin<4 ? 0 : bin<10 ? 1 : 2)]+=(a*a+b*b-c*a*b)/(.375*N*N);
      }
    }
    frames.push({level,bands});
  }
  return frames;
}

async function measure(t,model,range,audio,project,signal,trim) {
  const start=range[0]*model.barS, end=range[1]*model.barS;
  const row=trim ? {...t,gain_db:t.gain_db+trim} : t;
  const frames=[];
  // Bound memory independently of song length. Only the short descriptors
  // survive between chunks and between candidate tracks.
  for (let from=start;from<end;from+=20) {
    signal.throwIfAborted();
    const pcm=await sampleBacking(model,[row],audio,project,from,Math.min(end,from+20),signal,()=>{},RATE);
    frames.push(...presence(pcm));
    await new Promise(resolve=>setTimeout(resolve,0));
  }
  signal.throwIfAborted();
  return frames;
}

function collisions(voice,backing,gate,lo,hi) {
  const result=[];
  let run;
  for (let i=0;i<voice.length;i++) {
    const v=voice[i], b=backing[i];
    if (v.level<gate || !b || b.level<1e-6) continue;
    let common=0, voicePower=0;
    for (let k=0;k<6;k++) {
      voicePower+=v.bands[k];
      common+=Math.min(v.bands[k],b.bands[k]);
    }
    if (voicePower<Math.max(1e-7,v.level*.001) || common<Math.max(1e-7,b.level*.0005)) continue;
    const relative=db(common/voicePower);
    if (relative < -14) continue;
    const start=lo+i*HOP, end=Math.min(start+HOP,hi);
    if (!run || start-run.end>.100001) {
      run={start,end,duration:0,strength:0};
      result.push(run);
    }
    run.end=end;
    run.duration+=end-start;
    run.strength+=(end-start)*clamp((relative+16)/16,.15,1);
  }
  return result.filter(r=>r.duration>=.09999).map(r=>({...r,strength:r.strength/r.duration}));
}

function musical(t) {
  if (t.mute || isVoice(t) || !(musicBus(t.bus) || /^(base|backing|instrumental|piano)$/i.test(t.bus))) return false;
  return !/(^|[^a-z])(kick|snare|drums?|bass|basso|sub|subbass|808|perc|hats?|clap|cassa|rullante)([^a-z]|$)/i.test([t.id,t.role,t.soundKey].join(' '));
}

const volume=t=>t.automation?.find(a=>a.type==='volume');
function baseline(t,arr,range) {
  checkLocks(arr,[t.id],'volume');
  if (t.automation.filter(a=>a.type==='volume').length>1) throw Error('più curve di volume');
  const prior=(arr.meta?.voice_space?.moves || []).find(m=>m.id===t.id && m.range[0]<range[1] && range[0]<m.range[1]);
  if (!prior) return t;
  if (!equal(prior.range,range) || !equal(cropCurve('volume',volume(t)?.points,range),prior.after)) {
    throw Error('spazio già modificato · usa Movimento');
  }
  // Reopening the exact same edit replaces its attenuation. Any hand edits
  // outside the range continue to belong to the current arrangement.
  const automation=changeMovement(arr,t.id,{type:'volume',points:prior.before},range)
    .tracks.find(row=>row.id===t.id).automation;
  return {...t,automation};
}

export async function analyzeSpace({model,selection,range,monitor={},audio,project,signal,progress=()=>{}}) {
  const [lo,hi]=range.map(b=>b*model.barS);
  if (!(0<=lo && lo<hi && hi<=model.bars*model.barS)) throw Error('Seleziona un intervallo valido.');
  const voices=model.tracks.filter(t=>isVoice(t) && !printedVoice(t));
  const chosen=voices.filter(t=>selection?.tracks?.includes(t.id));
  const active=(chosen.length ? chosen : voices).filter(t=>!t.mute);
  const lead=active.find(t=>voiceSlot(t)===1) || active[0];
  if (!lead) throw Error('Attiva una take vocale registrata.');
  const baked=bakedMix(model.arr);
  const reserve=monitor.auto ? monitor.first_mix?.settings?.duck_db : 0;
  if (baked || monitor.incorporato) throw Error('Auto è già incorporato. Apri la versione prima di Auto per creare spazio.');
  if (monitor.auto && !Number.isFinite(reserve)) throw Error('Disattiva Auto per misurare la base senza una seconda attenuazione.');
  const trims=monitor.gain_db || {};
  const frames=await measure(lead,model,range,audio,project,signal,voiceSlot(lead)===1 ? trims.voce : trims.doppie);
  const sorted=frames.map(f=>f.level).filter(v=>v>1e-6).sort((a,b)=>a-b);
  if (sorted.length<2) throw Error('Voce troppo breve o debole. Seleziona una frase registrata.');
  const gate=Math.max(1e-5,sorted[Math.floor(sorted.length*.9)]*.0063);
  const candidates=model.tracks.filter(t=>musical(t) && mayOverlap(t,model,lo,hi));
  const rows=[], skipped=[];
  for (const [i,t] of candidates.entries()) {
    signal.throwIfAborted();
    progress(t.id,i,candidates.length);
    try {
      const source=baseline(t,model.arr,range);
      const backing=await measure(source,model,range,audio,project,signal,trims.base);
      const runs=collisions(frames,backing,gate,lo,hi);
      if (runs.length) rows.push({id:t.id,runs,before:cropCurve('volume',volume(source)?.points,range)});
    } catch (e) {
      signal.throwIfAborted();
      skipped.push(t.id+' · '+e.message);
    }
  }
  return {lead:lead.id,range,rows,skipped,reserve:Math.max(0,reserve || 0)};
}

// A 40 ms approach and a 160 ms return. Join neighbouring phrases at
// their boundary when the available pause is shorter than the two ramps.
function envelope(runs,barS,range,depth) {
  const pts=[[range[0],0]], lo=range[0]*barS, hi=range[1]*barS;
  for (const [i,run] of runs.entries()) {
    const start=Math.max(lo,run.start-.04,i ? (runs[i-1].end+run.start)/2 : lo);
    const end=Math.min(hi,run.end+.16,i+1<runs.length ? (run.end+runs[i+1].start)/2 : hi);
    const db=-round(run.strength*depth);
    if (start>lo) pts.push([start/barS,0]);
    pts.push([Math.max(start+.02,run.start)/barS,db],[Math.min(run.end,end-.02)/barS,db]);
    if (end<hi) pts.push([end/barS,0]);
  }
  pts.push([range[1],0]);
  return pts.filter(([x],i)=>i===0 || pts[i-1][0]!==x);
}

export function spaceDraft(model,report,amount,selected) {
  if (!Number.isFinite(amount) || !(amount>0 && amount<=1)) throw Error('Intensità non valida.');
  const {range,lead,rows,reserve}=report;
  const depth=amount*Math.max(0,2.5-reserve);
  let arr=model.arr;
  const changed=[];
  for (const {id,runs,before} of rows) {
    if (selected && !selected.has(id)) continue;
    const duck=envelope(runs,model.barS,range,depth);
    const bars=[...new Set([...before,...duck].map(p=>p[0]))].sort((a,b)=>a-b);
    let db=0;
    const after=bars.map(bar=>{
      const level=automationAt(before,bar);
      const next=Math.max(-80,level+automationAt(duck,bar));
      db=Math.max(db,level-next);
      return [bar,next];
    });
    if (db<.01 || equal(after,cropCurve('volume',volume(model.byId.get(id))?.points,range))) continue;
    arr=changeMovement(arr,id,{type:'volume',points:after},range);
    changed.push({id,voice:lead,range,db:round(db),before,after});
  }
  if (!changed.length) return {arr,changed};
  const moves=(arr.meta?.voice_space?.moves || []).filter(m=>!changed.some(c=>c.id===m.id && equal(c.range,m.range)));
  arr={...arr,meta:{...arr.meta,voice_space:{moves:[...moves,...changed]}}};
  assertLocks(model.arr,arr);
  return {arr,changed};
}
