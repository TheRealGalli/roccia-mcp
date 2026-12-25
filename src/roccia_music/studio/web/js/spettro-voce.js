// One pass over the source, before faders. Keep filter memory across input
// blocks, never between channels. Energies add even for opposite stereo phases.
export function voiceSpectrum(peaks, rate, hop) {
  const bands = new Float32Array(peaks.length * 3);
  const a = 1 - Math.exp(-2*Math.PI*250/rate);
  const b = 1 - Math.exp(-2*Math.PI*3500/rate);
  const low = [], wide = [];
  const data = {peaks,bands,hop,head:0};
  data.add = (ch, samples, first, end, k) => {
    let l=low[ch] || 0, w=wide[ch] || 0, p=0, lo=0, mid=0, hi=0;
    for (let i=first;i<end;i++) {
      const v=samples[i];
      p=Math.max(p,Math.abs(v));
      l+=a*(v-l);
      w+=b*(v-w);
      lo+=l*l;
      mid+=(w-l)*(w-l);
      hi+=(v-w)*(v-w);
    }
    low[ch]=l;
    wide[ch]=w;
    peaks[k]=Math.max(peaks[k],Math.min(1,p));
    bands[k*3]+=lo;
    bands[k*3+1]+=mid;
    bands[k*3+2]+=hi;
    data.head=k+1;
    return p;
  };
  return data;
}

const LEAD = [['#dd3749','#ff626b','#ff8073'], ['#ff8294','#ff9e9e','#ffad9a']];
const DOUBLES = [['#3dbe73','#63e786','#97ee71'], ['#78f4ab','#a3ffb6','#c7ffaf']];

export function voiceInk(bands,k,peak,slot=1) {
  if (peak>=.99999) return '#FF454F';
  const i=k*3;
  const band=!bands ? 1 : bands[i]>bands[i+1] && bands[i]>bands[i+2] ? 0 : bands[i+2]>bands[i+1] ? 2 : 1;
  return (slot===2 ? DOUBLES : LEAD)[peak>.78 ? 1 : 0][band];
}

// One shared centre line. The foreground voice owns the core, backing
// and doubles leave their strongest points on the outside of each crest.
const histories=new WeakMap();
const mixInks=['#54212a','#ff5766','#62b8f2','#64db92'];
export function monitorMix(canvas,playing,getPeaks,live,now=performance.now()) {
  if (!canvas?.clientWidth || !canvas.clientHeight) return;
  const w=canvas.clientWidth,h=canvas.clientHeight,d=Math.min(2,window.devicePixelRatio || 1);
  const count=Math.floor(w/4);
  if (!count) return;
  let m=histories.get(canvas);
  if (!m || m.w!==w || m.h!==h || m.d!==d) {
    canvas.width=Math.round(w*d);
    canvas.height=Math.round(h*d);
    m={w,h,d,at:-Infinity,channels:[0,1,2].map(()=>new Float32Array(count))};
    histories.set(canvas,m);
  }
  if (now-m.at<18) return;
  m.at=now;
  let scale=1;
  if (playing || live) {
    // A restart during release must not bring old crests back to full height.
    if (m.stop!=null) for (const row of m.channels)
      for (let i=0;i<count;i++) row[i]*=m.scale;
    m.stop=null;
    const peaks=getPeaks?.() || [0,0,0];
    if (live?.data.head) peaks[live.slot]=Math.max(peaks[live.slot],live.data.peaks[live.data.head-1]);
    for (let j=0;j<3;j++) {
      const row=m.channels[j];
      row.copyWithin(0,1);
      row[count-1]=Math.sqrt(Math.min(1,peaks[j] || 0));
    }
  } else {
    m.stop??=now;
    const f=Math.min(1,(now-m.stop)/720);
    scale=1-f*f*(3-2*f);
    if (!scale && m.closed) return;
    if (!scale) for (const row of m.channels) row.fill(0);
  }
  m.scale=scale;
  m.closed=!scale;
  const g=canvas.getContext('2d');
  g.setTransform(d,0,0,d,0,0);
  g.clearRect(0,0,w,h);
  // Circles do not overlap. Group the subpaths by ink so even a wide
  // display needs at most four fills. Keep one path per colour per frame.
  const paths=typeof Path2D==='function' ? [] : null;
  const radius=(h-4)/6;
  for (let i=0;i<count;i++) {
    const base=Math.round(m.channels[0][i]*radius*scale);
    const voice=Math.round(m.channels[1][i]*radius*scale);
    const doubles=Math.round(m.channels[2][i]*radius*scale);
    const n=Math.max(base,voice,doubles);
    for (let j=-n;j<=n;j++) {
      const r=Math.abs(j);
      // When peaks coincide, keep the blue edge above and green below.
      const blue=base && (j===-base || (r<=base && (r>voice || !voice || r===n)));
      const green=doubles && (j===doubles || (r<=doubles && !blue && (r>voice || !voice || r===n)));
      const ink=!n ? 0 : green ? 3 : blue ? 2 : 1;
      const x=2+i*4, y=h/2+j*3, size=n ? 1.17 : .76;
      if (paths) {
        const path=paths[ink] ??= new Path2D();
        path.moveTo(x+size,y);
        path.arc(x,y,size,0,Math.PI*2);
      } else {
        g.fillStyle=mixInks[ink];
        g.beginPath();
        g.arc(x,y,size,0,Math.PI*2);
        g.fill();
      }
    }
  }
  if (paths) paths.forEach((path,ink)=>{
    g.fillStyle=mixInks[ink];
    g.fill(path);
  });
}
