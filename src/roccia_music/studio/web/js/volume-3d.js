// Orthographic time/frequency axis. Only the particles rotate in depth.
// The front and back of a ring meet on the same editable silhouette.
const tau = 2 * Math.PI;
const count = 40;
const sine = Array.from({length:count}, (_,i) => Math.sin(tau*i/count));
const cosine = Array.from({length:count}, (_,i) => Math.cos(tau*i/count));
const calm = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const mix = (a,b,f) => a+(b-a)*f;
const unit = x => Math.max(0,Math.min(1,x));

export const spectrumColors = ['#ff9a54','#ffd197','#cbe9ff','#68baff'];
const glints = ['#ffcc91','#fff0d4','#f2faff','#a8d9ff'];
const opacityByLight = [.19,.4,.76,.98,1];

// A single stroke, including the small beads. No hidden second surface
// or moving phase while the transport is stopped.
export function drawThread(G, nodes, focus=-1, colors=spectrumColors) {
  for (let j=1;j<nodes.length;j++) {
    const {x,y,band} = nodes[j-1], b=nodes[j];
    const color=colors[band];
    const hot=focus===band;
    G.line(x,y,b.x,b.y,color,hot ? 1 : .72,hot ? 2 : 1.2);
    const n=Math.max(1,Math.round((b.x-x)/6));
    for (let k=0;k<n;k++) G.hit?.(mix(x,b.x,k/n),mix(y,b.y,k/n),1,color,hot ? 2.2 : 1.55);
  }
}

// Each station comes from the sound. detail() samples higher resolution PCM
// or FFT between editable anchors. material() maps screen space to a track.
export function drawVolume(ctx, nodes, {seconds=0, detail, material, interactive=false}) {
  const width=nodes.at(-1).x-nodes[0].x;
  if (!(width>0)) return;
  const phase=calm ? 0 : seconds*.68;
  // Thin only the interior particles during a drag. Retain the full FFT,
  // silhouette and handles, even on high-DPI screens with a large mix.
  const spacing=Math.max(5.8,width/(interactive ? 144 : 184));
  const size=width<500 ? .73 : width<800 ? .88 : 1;
  // Bucket by light and pigment. Back faces first, specular glints last.
  const paths=Array.from({length:5},()=>new Map());
  function bead(x,y,r,light,color,opacity) {
    const batch=paths[light], key=color+opacity;
    let path=batch.get(key);
    if (!path) {
      path={color,opacity,dots:[]};
      batch.set(key,path);
    }
    path.dots.push(x,y,r);
  }
  for (let i=0;i<nodes.length-1;i++) {
    const a=nodes[i], b=nodes[i+1];
    const n=Math.max(1,Math.round((b.x-a.x)/spacing));
    for (let k=0;k<n;k++) {
      const t=(k+.5)/n;
      const x=mix(a.x,b.x,t), u=(x-nodes[0].x)/width;
      const top=mix(a.top,b.top,t), bottom=mix(a.bottom,b.bottom,t);
      const radius=(bottom-top)*.5;
      if (radius<.45) continue;
      const d=detail(i,t);
      const twist=u*6.8+phase+d.twist;
      const sn=Math.sin(twist), cs=Math.cos(twist);
      const aspect=.74+.13*d.energy;
      // Normalise the rotated ellipse to its actual vertical extent.
      const scale=1/Math.hypot(cs,aspect*sn);
      const stride=radius<8 ? 10 : radius<20 ? 5 : interactive || radius<54 || width<540 ? 2 : 1;
      const depth=Math.min(radius*.28,width*.043);
      for (let j=0;j<count;j+=stride) {
        const ry=(sine[j]*cs+cosine[j]*sn*aspect)*scale;
        const rz=cosine[j]*cs*aspect-sine[j]*sn;
        // Project tangentially. Re-evaluate the cross section at the
        // projected x so a particle never pokes through another control.
        const px=x+rz*depth;
        let h=i;
        while (h>0 && nodes[h].x>px) h--;
        while (h<nodes.length-2 && nodes[h+1].x<px) h++;
        const l=nodes[h], r=nodes[h+1];
        const f=(px-l.x)/(r.x-l.x);
        if (f<0 || f>1) continue;
        const lo=mix(l.top,r.top,f), hi=mix(l.bottom,r.bottom,f);
        if (hi-lo<.9) continue;
        const surface=ry<0 ? d.upper : d.lower;
        const v=unit(.5+.5*ry*(.96+.04*rz)*surface);
        const y=mix(lo,hi,v);
        const band=material(h,f,y);
        const light=unit(.5+.41*rz-.24*ry+.16*(d.energy-.5));
        const tier=d.hot ? 4 : Math.floor(3.999*light);
        const tone=band.index;
        const color=d.hot || band.accent ? '#ff7432' : band.pending ? '#9a9893'
          : tier===3 ? (band.glint || glints[tone]) : (band.color || spectrumColors[tone]);
        const alpha=opacityByLight[tier]*band.alpha;
        const dot=size*(.81+1.14*light+.28*d.energy+(d.hot ? .58 : 0));
        bead(px,y,dot,tier,color,alpha);
      }
    }
  }
  ctx.save();
  for (const batch of paths) for (const {color,opacity,dots} of batch.values()) {
    ctx.beginPath();
    for (let j=0;j<dots.length;j+=3) {
      const x=dots[j],y=dots[j+1],r=dots[j+2];
      ctx.moveTo(x+r,y);
      ctx.arc(x,y,r,0,tau);
    }
    ctx.fillStyle=color;
    ctx.globalAlpha=opacity;
    ctx.fill();
  }
  ctx.restore();
}
