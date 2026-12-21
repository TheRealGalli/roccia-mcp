// One pass over the source, before faders. Keep filter memory across input
// blocks, never between channels. Energies add even for opposite stereo phases.
export function voiceSpectrum(peaks, rate, hop) {
  const bands = new Float32Array(peaks.length * 3);
  const a = 1 - Math.exp(-2*Math.PI*250/rate);
  const b = 1 - Math.exp(-2*Math.PI*3500/rate);
  const low = [], wide = [];
  const data = {peaks,bands,hop,head:0};
  data.add = (ch, samples, first, end, k) => {
    let l=low[ch] || 0, w=wide[ch] || 0, p=peaks[k], lo=0, mid=0, hi=0;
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
    peaks[k]=Math.min(1,p);
    bands[k*3]+=lo;
    bands[k*3+1]+=mid;
    bands[k*3+2]+=hi;
    data.head=k+1;
  };
  return data;
}

export function voiceInk(bands,k,peak) {
  if (peak>=.99999) return '#FF454F';
  const i=k*3;
  const band=!bands ? 1 : bands[i]>bands[i+1] && bands[i]>bands[i+2] ? 0 : bands[i+2]>bands[i+1] ? 2 : 1;
  return (peak>.78 ? ['#a4d6ff','#a2f6ff','#baffda'] : ['#62adff','#54d9e3','#69efaa'])[band];
}

// About a second of source peaks trailing the playhead. Keep two voices
// visually independent, even when both takes happen to be in phase.
export function monitorVoice(canvas, streams) {
  if (!canvas?.clientWidth || !canvas.clientHeight) return;
  const w=canvas.clientWidth,h=canvas.clientHeight,d=Math.min(2,window.devicePixelRatio || 1);
  if (canvas.width!==Math.round(w*d)) canvas.width=Math.round(w*d);
  if (canvas.height!==Math.round(h*d)) canvas.height=Math.round(h*d);
  const g=canvas.getContext('2d');
  g.setTransform(d,0,0,d,0,0);
  g.clearRect(0,0,w,h);
  const count=Math.floor(w/4), height=h/Math.max(1,streams.length);
  for (let r=0;r<Math.max(1,streams.length);r++) {
    const s=streams[r], cy=height*(r+.5);
    const step=s ? 1.2/(count*s.data.hop) : 1;
    for (let i=0;i<count;i++) {
      let peak=0,k=0;
      if (s) {
        const last=Math.min(s.head,Math.ceil(s.head-i*step));
        for (let j=Math.max(0,Math.floor(s.head-(i+1)*step));j<last;j++) {
          if (s.data.peaks[j]>peak) { peak=s.data.peaks[j]; k=j; }
        }
      }
      const n=Math.round(Math.sqrt(peak)*(height-4)/6);
      g.fillStyle=peak ? voiceInk(s.data.bands,k,peak) : '#22414d';
      for (let j=-n;j<=n;j++) {
        g.beginPath();
        g.arc(w-3-i*4,cy+j*3,peak ? 1.18 : .74,0,Math.PI*2);
        g.fill();
      }
    }
  }
}
