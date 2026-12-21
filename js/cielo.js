/* One position per sound. Colour denotes family, never a separate layout. */
import { toScreen } from "./costellazione-geo.js";
const inks = {
  synth:'#86bfff', drums:'#ff975f', perc:'#ffdd78', bass:'#d69aff',
  vocal:'#ff829f', choir:'#fface4', world:'#66dcbe', keys:'#a3ecff',
  fx:'#b8ee7f', woodwinds:'#68d3ec', strings:'#ffbd83', brass:'#f5e592',
  guitar:'#ffa293', ambience:'#aaacff', foley:'#d4d7b6', ir:'#fcf1d4',
};
function hash(s) {
  let n=2166136261;
  for (let i=0;i<s.length;i++) n=Math.imul(n^s.charCodeAt(i),16777619);
  return n>>>0;
}
export function ink(category) {
  return inks[category] || 'hsl('+hash(category || 'altro')%360+' 78% 74%)';
}
function spread(x) {
  let n = Math.round(Math.max(0,Math.min(1,x??.5))*1023);
  n=(n|n<<8)&0x00ff00ff;
  n=(n|n<<4)&0x0f0f0f0f;
  n=(n|n<<2)&0x33333333;
  return (n|n<<1)&0x55555555;
}
const morton = p => spread(p.x) | (spread(p.y)<<1);

export function skyMap(sounds, area) {
  const points = new Map(), n = sounds.length;
  const w = area.x1 - area.x0, h = area.y1 - area.y0;
  if (n <= 32 && new Set(sounds.map(morton)).size === n) {
    for (const s of sounds) points.set(s.ref, {...toScreen(s,area), color:ink(s.category), r:3, alpha:.9});
    return {points, area};
  }
  // Match a single sunflower lattice to the distribution of brightness and
  // duration. Equal measurements (common in synth banks) still get unique slots.
  const slots = [];
  for (let i=0; i<n; i++) {
    const radius = ((i+.5)/n)**.62;
    const t = i * Math.PI * (3-Math.sqrt(5));
    // Bend a single continuous disc into folds. The jitter is deterministic:
    // a search or a visit to another track cannot shuffle the constellation.
    const u = radius*Math.cos(t), v = radius*Math.sin(t);
    const crest = (.5+.5*Math.cos(8*v+4*u+2*Math.sin(5*u)-2.5*radius))**4;
    const x = .5+.472*u + .019*Math.sin(v*6+u*3) + .002*Math.sin(i*31);
    const fold = .74+.10*Math.sin(7*u+1)+.09*Math.cos(10*u-3*v);
    const y = .5+.48*(v*fold+.16*Math.sin(5*u+v)+.10*u+.035*Math.cos(10*u+2*v))
      + .004*Math.cos(i*13);
    slots.push({x,y,crest,order:morton({x,y})});
  }
  slots.sort((a,b)=>a.order-b.order);
  const size = Math.max(.68,Math.min(3, Math.sqrt(w*h*.72/n)*.234));
  const rows = sounds.map(s=>({s,order:morton(s),seed:hash(s.ref)}));
  rows.sort((a,b)=>a.order-b.order || a.seed-b.seed || a.s.ref.localeCompare(b.s.ref));
  rows.forEach(({s,seed},i)=>{
    const p=slots[i], a=seed/4294967296;
    const light=.40*a+.44*p.crest+.16*(s.star?1:a);
    points.set(s.ref,{...toScreen(p,area),color:ink(s.category),
      r:size*(.5+light*.83),alpha:.41+.59*light});
  });
  return {points, area};
}

export const home = Object.freeze({z:1,x:0,y:0});
export function navigate(area, cam, from, to, factor=1, dense=false) {
  const z = Math.min(16,Math.max(1,cam.z*factor));
  if (z===1) return home;
  const offset = k => Math.max(area[k+'1']*(1-z), Math.min(area[k+'0']*(1-z),
    to[k]-(from[k]-cam[k])*z/cam.z));
  let x = offset('x'), y = offset('y');
  // Rectangular bounds alone let a deep zoom disappear into an empty corner.
  // Limit the centre to the outer ellipse, leaving every dot reachable.
  if (Array.isArray(dense) && dense.length) {
    // At deep zoom the viewport must still intersect a searchable star,
    // even for a sparse filter or an irregular edge of the nebula.
    let best=Infinity, dx=0, dy=0;
    for (const p of dense) {
      const px=p.x*z+x, py=p.y*z+y;
      const sx=Math.max(area.x0,Math.min(area.x1,px))-px;
      const sy=Math.max(area.y0,Math.min(area.y1,py))-py;
      const d=sx*sx+sy*sy;
      if (d<best) { best=d; dx=sx; dy=sy; }
      if (!d) break;
    }
    x+=dx; y+=dy;
  } else if (dense) {
    const cx=(area.x0+area.x1)/2, cy=(area.y0+area.y1)/2;
    const dx=x+(z-1)*cx, dy=y+(z-1)*cy;
    const distance=Math.hypot(dx/(area.x1-cx),dy/(area.y1-cy))/z;
    if (distance>.65) {
      x-=dx*(1-.65/distance);
      y-=dy*(1-.65/distance);
    }
  }
  return x===cam.x && y===cam.y && z===cam.z ? cam : {x,y,z};
}
export function project(p,cam) {
  return {x:p.x*cam.z+cam.x, y:p.y*cam.z+cam.y};
}
export function unproject(p,cam) {
  return {x:(p.x-cam.x)/cam.z, y:(p.y-cam.y)/cam.z};
}
export function inside(p,a) {
  return p.x>=a.x0 && p.x<=a.x1 && p.y>=a.y0 && p.y<=a.y1;
}

// A bounded, cached bitmap for the overview. During a selection only the
// small area around the chosen star is redrawn. Hit tests use those pixels.
function star(ctx,p,x,y,r,alpha,glow) {
  ctx.fillStyle=p.color;
  if (glow) {
    ctx.globalAlpha=.085;
    ctx.beginPath();ctx.arc(x,y,r*2.35,0,Math.PI*2);ctx.fill();
  }
  ctx.globalAlpha=alpha;
  ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();
  if (p.alpha>.91) {
    ctx.fillStyle='#fff';ctx.globalAlpha=.83;
    ctx.beginPath();ctx.arc(x,y,r*.54,0,Math.PI*2);ctx.fill();
  }
}

// Translate narrow, pixel-aligned slices of the cached sky. The displacement
// is in screen pixels and the same offsets are used by overlays and picking.
export function waveY(sky,x) {
  return sky?.wave?.[Math.floor(x*sky.scale/sky.stride)] || 0;
}

function drift(ctx,sky,now,pointer,anchor,still) {
  const {raster,scale}=sky;
  if (still) {
    sky.wave=null;
    ctx.drawImage(raster,0,0,raster.width/scale,raster.height/scale);
    return;
  }
  const stride=sky.stride=Math.max(1,Math.round(16*scale));
  const n=Math.ceil(raster.width/stride);
  if (sky.wave?.length!==n) sky.wave=new Float32Array(n);
  for (let i=0;i<n;i++) {
    const sx=i*stride,w=Math.min(stride,raster.width-sx);
    const x=(sx+w/2)/scale;
    const distance=Math.min(pointer==null?Infinity:Math.abs(pointer-x)-28,
      anchor==null?Infinity:Math.abs(anchor-x)-104);
    const k=Math.max(0,Math.min(1,distance/110));
    const dy=sky.wave[i]=1.85*k*k*(3-2*k)*Math.sin(x*.009-now*.00155);
    ctx.drawImage(raster,sx,0,w,raster.height,sx/scale,dy,w/scale,raster.height/scale);
  }
}

export function paintSky(G,sky,active,cam=home,focus=null,reduce=false,pointer=null) {
  if (!sky || !G.ctx?.drawImage || typeof document==='undefined') return false;
  const scale=Math.min(G.dpr||1,2,Math.sqrt(6000000/(G.w*G.h)));
  const A=sky.area;
  if (!sky.raster || sky.active!==active || sky.scale!==scale || sky.cam!==cam) {
    const raster=sky.raster ||= document.createElement('canvas');
    const width=Math.ceil(G.w*scale),height=Math.ceil(G.h*scale);
    if (raster.width!==width || raster.height!==height) {
      raster.width=width;
      raster.height=height;
    }
    const ctx=raster.getContext('2d');
    ctx.setTransform(scale,0,0,scale,0,0);
    ctx.clearRect(0,0,G.w,G.h);
    const filtered=active.size<sky.points.size, magnify=Math.sqrt(cam.z);
    const visible=[], lights=[];
    for (const ref of active) {
      const p=sky.points.get(ref);
      if (!p) continue;
      const x=p.x*cam.z+cam.x, y=p.y*cam.z+cam.y;
      if (x<A.x0 || x>A.x1 || y<A.y0 || y>A.y1) continue;
      const r=magnify*(filtered?Math.max(2.4,p.r*1.35):p.r);
      const alpha=filtered?1:p.alpha, glow=filtered && active.size<250 || p.alpha>.84;
      const dot={p,x,y,r,alpha,glow};
      visible.push(dot);
      if (p.alpha>.82) lights.push(dot);
      star(ctx,p,x,y,r,alpha,glow);
    }
    Object.assign(sky,{active,scale,cam,visible,lights,halo:null,shifted:new Map()});
  }
  const ctx=G.ctx;
  const now=performance.now();
  const anchor=focus ? project(focus,cam).x : sky.halo?.x;
  drift(ctx,sky,now,pointer,anchor,reduce || cam.z>1 || active.size<=32);
  if (!ctx.save) return true;
  ctx.save();
  if (!reduce && active.size>32) for (const {x,y,p,r} of sky.lights) {
    const pulse=Math.sin(x*.009+y*.005-now*.0017);
    if (pulse<.52) continue;
    const k=(pulse-.52)*2;
    ctx.fillStyle=p.color; ctx.globalAlpha=.18*k;
    ctx.beginPath();ctx.arc(x,y+waveY(sky,x),r*(1.4+1.6*k),0,Math.PI*2);ctx.fill();
  }
  if (focus && focus!==sky.halo?.p) {
    const {x,y}=project(focus,cam);
    const near=sky.visible.filter(d=>(d.x-x)**2+(d.y-y)**2<135**2);
    sky.halo={p:focus,x,y,near,start:now};
  }
  sky.shifted.clear();
  const h=sky.halo;
  if (h) {
    if (!focus && !h.end) h.end=now;
    const strength=reduce ? Number(!!focus) :
      Math.min(1,((h.end||now)-h.start)/220)*Math.max(0,1-(now-(h.end||now))/190);
    if (strength<=0 && !focus) sky.halo=null;
    const radius=90, push=32*strength*strength*(3-2*strength);
    ctx.beginPath();ctx.arc(h.x,h.y,radius,0,Math.PI*2);ctx.clip();
    ctx.fillStyle='#000';ctx.globalAlpha=1;
    ctx.fillRect(h.x-radius,h.y-radius,2*radius,2*radius);
    for (const d of h.near) {
      const dx=d.x-h.x,dy=d.y-h.y,dist=Math.hypot(dx,dy);
      let {x,y}=d;
      if (dist>0 && dist<radius) {
        const step=push*(1-dist/radius)**2/dist;
        x=Math.max(A.x0,Math.min(A.x1,x+step*dx));
        y=Math.max(A.y0,Math.min(A.y1,y+step*dy));
        sky.shifted.set(d.p,{x,y});
      }
      star(ctx,d.p,x,y,d.r,d.alpha,d.glow);
    }
    if (focus) {
      ctx.strokeStyle=h.p.color;ctx.globalAlpha=.85;ctx.lineWidth=1.25;
      ctx.beginPath();ctx.arc(h.x,h.y,10+strength*3,0,Math.PI*2);ctx.stroke();
    }
  }
  ctx.restore();
  return true;
}
