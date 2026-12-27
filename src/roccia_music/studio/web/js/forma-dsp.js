// Local, deterministic PCM edits. The destination can be reused between
// pointer moves. Always restart from the immutable audio at pointerdown.
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const limit = (x, a, b, fallback) => Number.isFinite(x) ? clamp(x,a,b) : fallback;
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

export function localEdit(buffer, out, params) {
  const {tool} = params;
  const {mixPct, fadePct, channel, brushValue} = brushParams(params);
  const {length:n, sampleRate:sr} = buffer;
  const left = buffer.getChannelData(0);
  const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
  const L = out.getChannelData(0);
  const R = out.numberOfChannels > 1 ? out.getChannelData(1) : null;
  L.set(left);
  R?.set(right);
  for (let c=2;c<out.numberOfChannels;c++) out.getChannelData(c).set(buffer.getChannelData(c));
  const db = limit(params.db,-30,18,0), tone = limit(params.tone,-1,1,0);
  if (!n || !mixPct || (!db && !tone) || (!R && (channel==='right' || channel==='side'))) return out;

  const pos = limit(params.at,0,1,.5)*(n-1), span = Math.max(1,limit(params.radius,0,1,.1)*n);
  const lo = Math.max(0,Math.ceil(pos-span)), hi = Math.min(n,Math.floor(pos+span)+1);
  const fade = Math.max(1,span*fadePct/100);
  const amount = clamp(tone + db/(db<0?15:7),-1,1);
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
