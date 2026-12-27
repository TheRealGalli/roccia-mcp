// Use the same pre-strip measurements as Forma. A drag reads only the 128
// cached bins of its starting buffer, never the sound of its own preview.
import { peakTrace, profileOf } from './profilo.js';

const unit=x=>Math.max(0,Math.min(1,x));
const round=x=>Math.round(x*1000)/1000;
const names=['low','mid','high','air'];

export function sourceTraits(buffer,at=.5,radius=.5) {
  if (!buffer?.getChannelData) return null;
  const bins=peakTrace(profileOf(buffer))?.bins;
  if (!bins?.length) return null;
  const lo=Math.min(bins.length-1,Math.floor(unit(at-radius)*bins.length));
  const hi=Math.max(lo+1,Math.ceil(unit(at+radius)*bins.length));
  let power=0, peak=0, width=0;
  const energies=[0,0,0,0];
  for (let i=lo;i<hi;i++) {
    const b=bins[i];
    power+=b.power;
    peak=Math.max(peak,b.peak);
    width+=(b.width || 0)*b.power;
    for (let k=0;k<4;k++) energies[k]+=b[names[k]];
  }
  if (!(peak>1e-6 && power>0) || !Number.isFinite(peak+power+width)) return null;
  const total=energies.reduce((a,b)=>a+b);
  const rms=Math.sqrt(power/((hi-lo)*(buffer.numberOfChannels || 1)));
  const peakDb=20*Math.log10(peak), crestDb=Math.max(0,20*Math.log10(peak/rms));
  return {peakDb,crestDb,width:unit(width/power),rms,bands:energies.map(e=>total ? e/total : 0)};
}

// A guide only for the selected sources. This is potential spectral overlap,
// not a claim about simultaneous notes or loudness after the insert chain.
export function groupTraits(rows) {
  const sources=new Map(), strongest=[0,0,0,0], second=[0,0,0,0];
  for (const {id,buffer,family} of rows) {
    const traits=sourceTraits(buffer);
    if (!traits) continue;
    const scores=traits.bands.map((share,b)=>traits.rms*Math.sqrt(share)*
      (b===0 && family==='kick' || b===2 && family==='voice' ? 1.6 : 1));
    sources.set(id,{traits,scores});
    for (const [b,s] of scores.entries()) {
      if (s>=strongest[b]) { second[b]=strongest[b]; strongest[b]=s; }
      else second[b]=Math.max(second[b],s);
    }
  }
  for (const r of sources.values()) r.overlap=r.scores.map((s,b)=>{
    const peer=strongest[b]===s ? second[b] : strongest[b];
    return peer>0 ? unit(peer/(peer+s)*1.6-.35) : 0;
  });
  return sources;
}

// Apply conservative constraints to the existing gesture rather than adding
// another processor. A reduction only affects positive gain, never a cut.
export function adaptGesture(fx,traits,{band,overlap=0,db=0,eq=true,rack=true}) {
  if (!traits) return null;
  const {peakDb,crestDb,width,bands}=traits;
  const transient=unit((crestDb-9)/10), dense=unit((7-crestDb)/5);
  const near=unit((peakDb+8)/7), surplus=unit((bands[band]-.42)/.5);
  const eqScale=1-unit(.33*near+.28*surplus+.28*overlap);
  const [bell]=fx.eq;
  const boost=eq && bell?.[1]>0;
  if (boost) bell[1]=round(bell[1]*eqScale);
  const driveScale=1-.39*near-.28*dense-.23*transient;
  const wetScale=1-.68*unit((width-.25)/.45)-.21*overlap;
  let trimDb=0;
  if (rack) for (const {effect,params:p} of fx.steps) {
    if (effect==='saturate') p.drive=round(1+(p.drive-1)*driveScale);
    if (effect==='compressor') {
      p.attack_ms=round(p.attack_ms+transient*18);
      p.ratio=round(1+(p.ratio-1)*(1-.57*dense-.28*transient));
      p.threshold_db=round(p.threshold_db+4*dense+2*transient);
    }
    if (effect==='reverb') p.wet=round(p.wet*wetScale);
    if (effect==='gain') {
      const before=p.db;
      p.db=round(Math.min(before,Math.max(0,-peakDb-1))-
        fx.strength*(near*1.6+overlap*.7+(boost ? bell[1]*.24 : 0)));
      trimDb=round(p.db-before);
    }
  }
  const level=db>0 ? round(Math.min(db*(1-.35*transient),Math.max(0,-peakDb-1)+db*.07)) : db;
  const dynamics=rack && fx.steps.length;
  const why=transient>.42 && (dynamics || db>0) ? 'Attacco preservato' :
    near>.6 && (boost || dynamics || db>0) ? 'Meno spinta sui picchi' :
    overlap>.38 && (boost || dynamics) ? 'Spazio alle altre tracce' :
    surplus>.48 && boost ? 'Banda già in evidenza' :
    dense>.4 && dynamics ? 'Compressione più leggera' :
    width>.42 && dynamics ? 'Meno ambiente sui lati' : 'Risposta del campione';
  return {level,driveScale,wetScale,transient,report:{why,peakDb:round(peakDb),
    crestDb:round(crestDb),trimDb,sourceTrimDb:round(level-db)}};
}

export function adaptControls(controls,a) {
  if (!a) return controls;
  return {...controls,drive:1+(controls.drive-1)*a.driveScale,
    attack:controls.attack*(1-.75*a.transient),chorus:controls.chorus*a.wetScale};
}

// Strong gestures already reach the soft knee in shapeRegion. Partial
// blends can overshoot on bright, nearly full-scale attacks. Restrict only
// the added delta, by the same fraction in both channels. Never turn down
// an existing peak or touch the material outside the brush.
export function guardPeaks(source,buffer,{at,radius,db,tone,adaptive}) {
  if (!adaptive || Math.abs(db)*.5+Math.abs(tone)>=1) return;
  const n=buffer.length, center=at*(n-1), span=Math.max(1,radius*n);
  const lo=Math.max(0,Math.ceil(center-span)), hi=Math.min(n,Math.floor(center+span)+1);
  const input=Array.from({length:source.numberOfChannels},(_,c)=>source.getChannelData(c));
  const output=input.map((_,c)=>buffer.getChannelData(c));
  for (let i=lo;i<hi;i++) {
    let fraction=1;
    for (let ch=0;ch<input.length;ch++) {
      const current=input[ch][i], next=output[ch][i];
      const knee=Math.max(.96,Math.abs(current));
      const excess=Math.abs(next)-knee;
      if (excess<=0) continue;
      const free=Math.max(0,1-knee);
      const over=free>0 ? excess-free*Math.tanh(excess/free) : excess;
      fraction=Math.min(fraction,unit(1-over/Math.abs(next-current)));
    }
    if (fraction<1) for (let ch=0;ch<input.length;ch++) {
      const current=input[ch][i];
      output[ch][i]=current+fraction*(output[ch][i]-current);
    }
  }
}
