import { Momentary } from './livelli.js';
import { profileOf, previewProfile } from './profilo.js';

// Local, deterministic PCM edits. The destination can be reused between
// pointer moves. Always restart from the immutable audio at pointerdown.
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const limit = (x, a, b, fallback) => Number.isFinite(x) ? clamp(x,a,b) : fallback;
export const brushAmount = (db,tone) => clamp(tone + db/(db<0?15:7),-1,1);
const amp = db => 10 ** (db/20);

// [label, low, high, increment, default] shared with the precision panel.
export const brushExtras = {
  body:['Frequenza · Hz',60,1200,1,360],
  light:['Frequenza · Hz',800,16000,1,3000],
  attack:['Durata · ms',1,160,1,18],
  tail:['Curvatura',.25,4,.05,1],
  texture:['Drive',1,12,.1,5],
  space:['Ritardo · ms',2,350,1,43],
  width:['Proteggi i bassi sotto · Hz',20,1200,1,150],
  motion:['Velocità · Hz',.2,24,.1,4],
  clean:['Soglia locale · dB',-75,-12,1,-32],
  dynamics:['Soglia locale · dB',-60,-3,1,-30],
};

export function brushParams(settings) {
  const {tool, channel} = settings;
  const control = brushExtras[tool];
  const params = {
    mixPct:limit(settings.mixPct,0,100,100),
    fadePct:limit(settings.fadePct,1,100,65),
    channel:tool !== 'width' && ['left','right','mid','side'].includes(channel) ? channel : 'stereo',
  };
  if (control) {
    const [,lo,hi,,fallback] = control;
    params.brushValue = limit(settings.brushValue ?? settings.values?.[tool],lo,hi,fallback);
  }
  return params;
}

// Apply the same soft peak restraint to both deltas, preserving mid/side
// cancellation. Existing peaks and unedited samples are never normalized.
function room(sample, delta) {
  const next = Math.abs(sample + delta);
  const knee = Math.max(.96, Math.abs(sample));
  if (next <= knee) return 1;
  const free = 1 - knee;
  const target = free <= 0 ? knee : knee + free * Math.tanh((next-knee)/free);
  return clamp(1 - (next-target)/Math.abs(delta),0,1);
}

function bounds(n,params) {
  const pos=limit(params.at,0,1,.5)*(n-1), span=Math.max(1,limit(params.radius,0,1,.1)*n);
  return { pos, span, lo:Math.max(0,Math.ceil(pos-span)), hi:Math.min(n,Math.floor(pos+span)+1) };
}

// Only a brush drag owns its scratch buffers exclusively. On a subsequent
// move undo the previous affected range. Every other sample is still the
// unedited source. Fetch fresh views each time because Web Audio can detach
// channel arrays when acquiring a playing buffer.
export function localEdit(buffer, out, params, region=bounds(buffer.length,params), scratch=null) {
  const {tool} = params;
  const {mixPct, fadePct, channel, brushValue} = brushParams(params);
  const {length:n, sampleRate:sr} = buffer;
  const left = buffer.getChannelData(0);
  const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
  const L = out.getChannelData(0);
  const R = out.numberOfChannels > 1 ? out.getChannelData(1) : null;
  const previous = scratch?.get(out);
  if (previous?.source === buffer) {
    L.set(left.subarray(previous.lo,previous.hi),previous.lo);
    R?.set(right.subarray(previous.lo,previous.hi),previous.lo);
  } else {
    L.set(left);
    R?.set(right);
    for (let c=2;c<out.numberOfChannels;c++) out.getChannelData(c).set(buffer.getChannelData(c));
  }
  scratch?.set(out,{source:buffer,lo:region.lo,hi:region.hi});
  const db = limit(params.db,-30,18,0), tone = limit(params.tone,-1,1,0);
  if (!n || !mixPct || (!db && !tone) || (!R && (channel==='right' || channel==='side'))) return out;

  const {pos,span,lo,hi}=region;
  const fade = Math.max(1,span*fadePct/100);
  const amount = brushAmount(db,tone);
  if (tool!=='volume' && amount===0) return out;
  const drive = Math.abs(amount), value = brushValue ?? 1;
  const hz = tool==='texture' ? 3500 : value;
  const alpha = 1 - Math.exp(-2*Math.PI*Math.min(hz,sr*.44)/sr);
  const attack = 1-Math.exp(-1/(sr*.0015)), release = 1-Math.exp(-1/(sr*.06));
  const closeGate = 1-Math.exp(-1/(sr*.009));
  const threshold = tool==='clean' || tool==='dynamics' ? amp(value) : 1;
  const isSide = channel==='side', isMS = isSide || channel==='mid';
  const low = [0,0];
  const delay = Math.max(1,Math.round(Math.min(sr*(tool==='width' ? .009 : value*.001),(hi-lo)*.36)));
  const tapFade = Math.max(1,Math.min(delay/3,sr*.004));
  const mix = mixPct/100;
  let env=0, dynamicGain=1, gain=1, tapL=0, tapR=0;
  let mono = left===right;
  if (tool==='width' && !mono) {
    mono=true;
    for (let i=lo;i<hi;i++) if (left[i]!==right[i]) {mono=false; break;}
  }
  function change(v,c) {
    switch (tool) {
      case 'body': return amount*.9*low[c];
      case 'light': return amount*(v-low[c]);
      case 'texture': return amount<0 ? amount*(v-low[c]) : amount*(Math.tanh(v*(1+value*amount))/(1+amount)-v);
      case 'space': return amount*.5*(isMS ? (tapL+(isSide?-tapR:tapR))*.5 : c ? tapL : tapR);
      default: return v*(gain-1);
    }
  }

  for (let i=lo;i<hi;i++) {
    const l=left[i], r=right[i];
    const distance=Math.abs(i-pos);
    const edge=(span-distance)/fade;
    const wet=mix*(edge>=1 ? 1 : .5-.5*Math.cos(Math.PI*clamp(edge,0,1)));
    const u=(i-lo)/Math.max(1,hi-lo-1);
    const a=isMS ? (l+(isSide?-r:r))*.5 : l;
    if (tool==='body' || tool==='light' || tool==='texture') {
      low[0]+=alpha*(a-low[0]);
      low[1]+=alpha*(r-low[1]);
    } else if (tool==='volume') gain=amp(db+tone*10*(i-pos)/span);
    else if (tool==='attack') gain=amp(9*amount*Math.exp(-distance/(sr*value*.001)));
    else if (tool==='tail') gain=amp(14*amount*u**value);
    else if (tool==='motion') gain=1+.8*amount*Math.sin(2*Math.PI*value*(i-lo)/sr);
    else if (tool==='space' || tool==='width') {
      const t=i-delay;
      if (t>=lo) {
        const rise=Math.min(1,(t-lo)/tapFade);
        tapL=left[t]*rise;
        tapR=right[t]*rise;
      }
    } else if (tool==='clean' || tool==='dynamics') {
      // Linked peak detector with attack/release. Never gate individual
      // zero crossings or move a stereo source when its level changes.
      const level=isMS || channel==='left' ? Math.abs(a) : channel==='right' ? Math.abs(r) : Math.max(Math.abs(l),Math.abs(r));
      env+=(level-env)*(level>env ? attack : release);
      const above=Math.max(1,env/threshold);
      const gate=clamp(env/threshold,0,1);
      const target=tool==='clean' ? 1-drive*(1-gate*gate*(3-2*gate)) : clamp(above**(-.75*amount),.1,2.5);
      const speed = tool==='clean' ? (target<dynamicGain ? closeGate : attack) : (target<dynamicGain ? attack : release);
      dynamicGain+=(target-dynamicGain)*speed;
      gain=dynamicGain;
    }
    let dl,dr;
    if (tool==='width') {
      // Widen existing sides above the protected bass band. A mono
      // source acquires a short opposite-polarity delay only on widening.
      const side=mono ? tapL*.32 : (l-r)*.5;
      low[0]+=alpha*(side-low[0]);
      dl=(mono ? Math.max(0,amount) : amount)*(side-low[0]);
      dr=-dl;
    } else if (isMS) {
      dl=change(a,0);
      dr=isSide ? -dl : dl;
    } else {
      dl=channel==='right' ? 0 : change(l,0);
      dr=channel==='left' ? 0 : change(r,1);
    }
    const ratio=wet*Math.min(room(l,dl*wet),R ? room(r,dr*wet) : 1);
    L[i]=l+dl*ratio;
    if (R) R[i]=r+dr*ratio;
  }
  return out;
}

// Audition trim on the selected PCM only. Never write the trim to the score.
// Count a mono original twice when the edited file has gained a side channel.
export function matchDb(a,b) {
  let x=0,y=0;
  for (let c=0;c<Math.max(a.numberOfChannels,b.numberOfChannels);c++) {
    const left=a.getChannelData(c%a.numberOfChannels),right=b.getChannelData(c%b.numberOfChannels);
    const n=Math.min(left.length,right.length);
    for(let i=0;i<n;i++) { x+=left[i]*left[i]; y+=right[i]*right[i]; }
  }
  return x>1e-10 && y>1e-10 ? Math.min(12,Math.max(-12,10*Math.log10(x/y))) : 0;
}

// A correction belongs to the last pending local gesture. Changing only
// strength must leave the time and radius of every linked source intact.
export function revisedParams(part, changes) {
  const p={...part.params};
  const ms=part.buffer.length/part.buffer.sampleRate*1000;
  if (Number.isFinite(changes.centerMs)) {
    if (changes.centerMs<0 || changes.centerMs>ms) throw Error('Il centro supera la durata di una delle sorgenti.');
    p.at=changes.centerMs/ms;
  }
  if (Number.isFinite(changes.radiusMs)) p.radius=clamp(changes.radiusMs/ms,1/part.buffer.length,1);
  if (p.tool==='volume') {
    if (Number.isFinite(changes.db)) {
      p.db=clamp(changes.db,-15,7);
      p.y=p.db/(p.db<0?15:7);
    }
    if (Number.isFinite(changes.slope)) p.tone=clamp(changes.slope/100,-1,1);
  } else if (Number.isFinite(changes.amount)) {
    p.db=p.y=0;
    p.tone=clamp(changes.amount/100,-1,1);
  }
  for (const key of ['mixPct','fadePct','brushValue','channel']) {
    if (Object.hasOwn(changes,key)) p[key]=changes[key];
  }
  return {...p,...brushParams(p)};
}

const channelsFor=(source,params)=>params.tool==='width' ? Math.max(2,source.numberOfChannels) : source.numberOfChannels;

export function reviseStroke(ctx, point, changes) {
  const parts=new Map();
  const plan=[];
  for (const [id,part] of point.parts) {
    if (!part.origin?.buffer || !part.params.tool || part.params.tool==='auto') throw Error('Gesto non modificabile.');
    plan.push({id,part,params:revisedParams(part,changes)});
  }
  for (const {id,part,params} of plan) {
    const source=part.origin.buffer;
    const buffer=ctx.createBuffer(channelsFor(source,params),source.length,source.sampleRate);
    localEdit(source,buffer,params);
    const rings=previewProfile(buffer,profileOf(source),part.origin.rings,params);
    parts.set(id,{...part,buffer,params,rings,history:[...(part.history || []).slice(0,-1),params]});
  }
  return {...point,...parts.values().next().value,parts};
}

// Consecutive 400 ms windows use Studio's existing K weighting. Sum the
// powers (no gate) with an identical padded last window for short strokes.
export function zoneLevels(before,after) {
  const meter=new Momentary(before.sampleRate,2);
  const size=4*meter.size;
  const power=[0,0], peak=[0,0];
  const channels=[before,after].map(b=>[b.getChannelData(0),b.getChannelData(b.numberOfChannels>1?1:0)]);
  for (let start=0;start<before.length;start+=size) {
    const n=Math.min(size,before.length-start);
    const inputs=channels.map((pair,i)=>pair.map(data=>{
      const slice=data.subarray(start,start+n);
      for (let j=0;j<n;j++) peak[i]=Math.max(peak[i],Math.abs(slice[j]));
      return slice;
    }));
    let db=meter.push(inputs,n);
    if (n<size) db=meter.push([[],[]],size-n);
    for (let i=0;i<2;i++) power[i]+=10**(db[i]/10);
  }
  const valid=power.every(v=>Number.isFinite(v) && v>1e-10);
  const trimDb=valid ? clamp(10*Math.log10(power[0]/power[1]),-12,12) : 0;
  const gain=amp(trimDb);
  // Attenuate both sides by the same amount if B needed a lift.
  const level=.7/Math.max(1,peak[0],peak[1]*gain);
  return {valid,trimDb,matched:[level,level*gain],raw:[level,level]};
}

// Recompute only the audible slice while tuning a gesture. A full-size
// buffer is allocated once, on explicit confirmation, even for long stems.
export function zoneLoop(ctx,part,source,changes={}) {
  const params=Object.keys(changes).length ? revisedParams(part,changes) : part.params;
  const {lo,hi,pos,span}=bounds(source.length,params);
  const n=hi-lo, sr=source.sampleRate;
  if (n<2 || part.buffer.length!==source.length || sr!==part.buffer.sampleRate)
    throw Error('Zona troppo breve o sorgente cambiata.');
  const frames=Math.max(n,Math.round(.4*sr));
  const copy=buffer=>{
    const clip=ctx.createBuffer(buffer.numberOfChannels,frames,sr);
    for (let i=0;i<clip.numberOfChannels;i++)
      clip.getChannelData(i).set(buffer.getChannelData(i).subarray(lo,hi));
    return clip;
  };
  const a=copy(source);
  let b;
  if (Object.keys(changes).length) {
    b=ctx.createBuffer(channelsFor(source,params),frames,sr);
    localEdit(a,b,params,{lo:0,hi:n,pos:pos-lo,span});
  } else b=copy(part.buffer);
  const fade=Math.min(Math.floor(n/5),Math.round(sr*.003));
  for (const clip of [a,b]) for (let c=0;c<clip.numberOfChannels;c++) {
    const data=clip.getChannelData(c);
    for (let i=0;i<fade;i++) {
      const w=.5-.5*Math.cos(Math.PI*i/fade);
      data[i]*=w;
      data[n-i-1]*=w;
    }
  }
  return {clips:[a,b],length:n,...zoneLevels(a,b)};
}
