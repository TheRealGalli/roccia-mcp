// The mesh follows the sample envelope. Quiet tails take less room than the
// attack, so the cursor uses the same time map as the particle rings.
import { regionMeasure } from './profilo.js';
import { clamp } from './scolpisci-geo.js';
import { solidMesh, drawSolid, pickSurface, sampleTime } from './solido.js';

export function surface(cols, ref) {
  const count = cols.length;
  const rings = [];
  let distance = 0;
  let radius = 0, timbre = 0;
  for (let i = 0; i < count; i++) {
    const { peak, rms, zcr } = cols[i];
    const strength = clamp(0.55 * peak / ref.peak + 0.45 * rms / ref.rms, 0, 1.2);
    // A little release keeps transient spikes connected without filling rests.
    radius = Math.max(Math.sqrt(strength), radius * .85);
    const previous = distance;
    distance += .22 + radius;
    // Integrate brightness before decimation. Small and full-size views then
    // wind by the same angle at any point in the sound.
    timbre += clamp((zcr ?? 0) * 5, 0, 1) * strength / count;
    rings.push({ radius, strength, zcr, timbre, u: (distance + previous) / 2 });
  }
  for (const ring of rings) ring.u /= distance || 1;
  return rings;
}

export function cloudLayout(w, h, left, right, expanded = true) {
  const narrow = w < 800;
  const top = !expanded ? 92 : narrow ? 157 : h < 570 ? 128 : 151;
  const hint = h - (!expanded ? 94 : !narrow && h < 650 ? 184 : 214);
  const x0 = left + (w - left - right) * .075;
  const x1 = w - right - (x0 - left);
  return { x0, x1, cx: (x0 + x1) / 2, cy: (top + hint) / 2,
    hh: clamp((hint - top) * .41, 12, expanded ? 222 : 322), top, hint };
}

// One instrument uses the same seams, sampling and projection as the mix.
export function createCloud() {
  let level = 0;
  const calm = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  return function paint(G, L, rings, values, { pointer, progress, meter, playing, source, seconds, inspect }) {
    const energy = meter ?? (progress == null ? 0 : rings[Math.floor(progress * rings.length)]?.strength || 0);
    level = calm || (!playing && progress == null) ? 0 : Math.max(energy, level * .78);
    const layers = [{ rings, values, level, source }];
    const mesh = solidMesh(L, layers);
    const flat = playing === false && progress == null && !inspect;
    drawSolid(G, mesh, layers, null, progress, pickSurface(mesh, pointer), {flat,seconds});
    return mesh;
  };
}

// Project a sample-time window onto the same warped axis as sampleTime().
// Bin centres map to ring.u. The two caps represent the file boundaries.
export function timeToU(rings, time) {
  const k = clamp(time,0,1)*rings.length - .5;
  if (k < 0) return (2*k+1)*rings[0].u;
  const i = Math.floor(k), left = rings[i].u;
  if (i === rings.length-1) return left+2*(k-i)*(1-left);
  return left+(k-i)*(rings[i+1].u-left);
}

// Invert the horizontal projection. A quiet tail has fewer pixels per second.
export function pointAt(rings, L, pan, x) {
  const width = Math.max(1, L.x1 - L.x0);
  const u = .5 + (x - L.cx - width * .065 * pan) / (width * .88);
  return sampleTime(rings, u);
}

// Smooth bell with zero slope at both edges. Every frame starts from the same
// immutable sample. A drag can return to zero without accumulating distortion.
export function shapePoint(source, dest, { at, radius, db }) {
  const n = source.length;
  const center = at * (n - 1), half = Math.max(1, radius * n);
  const begin = Math.max(0, Math.ceil(center - half)), end = Math.min(n, Math.floor(center + half) + 1);
  const gain = 10 ** (db / 20) - 1;
  for (let c = 0; c < source.numberOfChannels; c++) {
    const input = source.getChannelData(c), output = dest.getChannelData(c);
    output.set(input);
    for (let i = begin; i < end; i++) {
      const t = (i - center) / half;
      output[i] = clamp(input[i] * (1 + gain * (1 - t * t) ** 2), -1, 1);
    }
  }
  return dest;
}

// Grab a time column, also in the empty margin above/below a quiet tail.
// A stroke keeps that instant and its side even if the pointer crosses zero.
export function grabColumn(mesh,p) {
  if (!mesh?.length) return null;
  const j=Math.max(1,mesh.findIndex(col=>col.points[0].x>=p.x));
  const k=p.x>mesh.at(-1).points[0].x ? mesh.length-1 : j;
  const a=mesh[k-1],b=mesh[k];
  const f=clamp((p.x-a.points[0].x)/(b.points[0].x-a.points[0].x || 1),0,1);
  return {u:a.u+f*(b.u-a.u),side:p.y<=a.center+f*(b.center-a.center) ? 1 : -1};
}

// A short transient needs a tighter brush than a held note. A long stem
// still edits a phrase, even when its timeline covers several minutes.
export function brush(rings, at, duration, family, x, y) {
  const pos = Math.min(rings.length - 1, Math.floor(at * rings.length));
  let energy = 0, light = 0, flux = 0;
  for (let i=Math.max(0,pos-2); i<=Math.min(rings.length-1,pos+2); i++) {
    const r=rings[i];
    energy += r.strength;
    light += r.strength * (r.light ?? 0);
    flux = Math.max(flux,r.flux || 0);
  }
  // Choose the response from the sound around the grab, even if a low
  // note arrives very late or a bright transient opens the recording.
  const measured=regionMeasure(rings,(pos-2)/rings.length,(pos+3)/rings.length);
  const band = measured?.band>=0 ? measured.band :
    clamp(Math.floor(4 * (.53*at + .47*light/(energy || 1))),0,3);
  const drum = ['kick','snare','perc','clap','hat','cymbal','shaker'].includes(family);
  const base = drum ? .19 : family==='voice' ? .26 : .33;
  const width = clamp(base*(1-.28*flux)+.25*Math.abs(x)+.15*Math.abs(y),.1,.78);
  const seconds = (drum ? .55 : family==='voice' ? 2 : 3.5) * (1+Math.abs(x));
  return {band, energy:clamp(energy/5,0,1), width, radius:Math.min(width,seconds/Math.max(.01,duration))};
}

// Shared by preview and edit. With time alignment, the first source sets
// the clock even if it is muted. A fixed local centre takes precedence.
export function focusRegion(rings,duration,family,column,settings,params,{tone=0,y=0,time}={}) {
  if (!(duration>0)) return null;
  let at=params?.at, radius=params?.radius, stroke;
  if (!params) {
    if (settings.tool!=='auto' && Number.isFinite(settings.centerMs)) {
      at=settings.centerMs/(duration*1000);
    } else if (settings.align==='time' && time!=null) {
      at=time/duration;
    } else if (settings.align==='peak') {
      let peak=0;
      for (let k=1;k<rings.length;k++) if (rings[k].strength>rings[peak].strength) peak=k;
      at=(peak+.5)/rings.length;
    } else at=sampleTime(rings,column.u);
    if (at>1 || at<0) return null;
    stroke=brush(rings,at,duration,family,tone,y);
    radius=settings.radius ? Math.min(1,settings.radius/(duration*1000)) : stroke.radius;
  }
  if (!(radius>0) || !Number.isFinite(at)) return null;
  return {...stroke,at,radius,from:Math.max(0,at-radius),to:Math.min(1,at+radius)};
}

// Shape only the touched part of the recording. Smooth compact support keeps
// both ends at the original sample, including when a stroke changes width.
// The transient shelf, gain and soft knee are applied together in one pass.
// Combine a resonant filter, soft drive and a short modulated tap. The
// envelope weights never extend beyond the part the user grabbed.
export function timbreParams(family,tone,db,at,synth) {
  const bass=family==='bass' || family==='kick';
  const skin=['kick','snare','perc','clap','hat','cymbal','shaker'].includes(family);
  const pivot=bass ? 410 : family==='voice' ? 2700 : skin ? 5200 : 2100;
  const amount=Math.max(Math.abs(tone),Math.min(1,Math.abs(db)/10));
  return {
    cutoff:Math.round(clamp(pivot*2**(tone*2.7+db*.045),90,15500)),
    resonance:.71+Math.abs(tone)*(synth?2.45:.85),
    drive:1+Math.max(0,db)*.27+Math.max(0,tone)*(synth?3:1.3),
    chorus:synth && !bass ? amount*(.11+.22*at) : 0,
    attack:skin ? amount*Math.max(0,1-at*3) : 0,
  };
}

export function shapeRegion(src,dest,{at,radius,db,tone,family,synth,controls,patchRate=1},patch,offset=0) {
  const n=src.length, center=at*(n-1), half=Math.max(1,n*radius);
  const lo=Math.max(0,Math.ceil(center-half)), hi=Math.min(n,Math.floor(center+half)+1);
  const low=family==='bass' || family==='kick';
  const pivot=low ? 320 : family==='voice' ? 2300 : 1400;
  const alpha=1-Math.exp(-2*Math.PI*pivot/src.sampleRate);
  const gain=10**(db/20);
  const tilt=clamp(tone*.55+db*.025,-.75,.65)*(low ? .48 : 1);
  const {cutoff,resonance,drive,chorus,attack}=controls || timbreParams(family,tone,db,at,synth);
  const wet=clamp(db*.045+Math.max(0,tone)*.45,0,.58);
  const f=Math.tan(Math.PI*Math.min(.44,cutoff/src.sampleRate)), k=1/resonance;
  const a=1/(1+f*(f+k)), b=f*a, c=f*b;
  const darkness=clamp(-tone*.95-db*.025,0,.95);
  const presence=Math.max(0,tone)*.42;
  const colorMix=patch ? Math.min(.88,Math.abs(tone)*.82+Math.abs(db)*.06) : 0;
  const knee=Math.min(1,Math.abs(db)*.5+Math.abs(tone));
  for (let ch=0;ch<src.numberOfChannels;ch++) {
    const input=src.getChannelData(ch), output=dest.getChannelData(ch);
    output.set(input);
    const native=patch?.getChannelData(ch%patch.numberOfChannels);
    const rate=patch ? patchRate*patch.sampleRate/src.sampleRate : 1;
    let lp=input[lo] || 0, s1=0, s2=lp;
    const omega=2*Math.PI*(ch ? .43 : .37)/src.sampleRate;
    for (let i=lo;i<hi;i++) {
      const t=(i-center)/half, blend=(1-t*t)**2;
      const sample=input[i];
      let x=sample;
      if (colorMix) {
        const pos=(i+offset*src.sampleRate)*rate;
        const j=Math.floor(pos);
        if (j+1<native.length) {
          const value=native[j]+(native[j+1]-native[j])*(pos-j);
          const edge=Math.min(1,(native.length-1-pos)/(.008*patch.sampleRate));
          x+=edge*colorMix*(value-sample);
        }
      }
      if (chorus) {
        const pos=i-src.sampleRate*(.014+.0028*Math.sin(i*omega));
        if (pos>=0) {
          const j=Math.floor(pos), tap=input[j]+(input[j+1]-input[j])*(pos-j);
          x+=chorus*(tap-x);
        }
      }
      const v=x-s2, band=a*s1+b*v, lowpass=s2+b*s1+c*v;
      s1=2*band-s1; s2=2*lowpass-s2;
      lp+=alpha*(x-lp);
      const eq=x+(tilt+attack*.35)*(x-lp)+darkness*(lowpass-x)+presence*band;
      const boosted=gain*(eq+wet*(Math.tanh(eq*drive)/Math.sqrt(drive)-eq));
      const level=Math.abs(boosted);
      const soft=level<=.8 ? boosted : Math.sign(boosted)*(.8+.19*Math.tanh((level-.8)/.19));
      output[i]=sample+blend*(boosted+knee*(soft-boosted)-sample);
    }
  }
  return dest;
}
