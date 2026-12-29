import { t as ui } from './lingua.js';
// Four broad, overlapping bell filters. The face under a finger has the
// same frequency limits on the drawing, in the preview and in the project.
import { drawThread, drawVolume, spectrumColors } from './volume-3d.js';
import { clamp } from './vista-geo.js';
import { TOKENS as T } from './store.js';

export const bands = [
  { label:ui('Bassi', 'Bass'), min:30, hz:85, max:200, color:spectrumColors[0] },
  { label:ui('Corpo', 'Body'), min:200, hz:450, max:1000, color:spectrumColors[1] },
  { label:ui('Presenza', 'Presence'), min:1000, hz:2200, max:4000, color:spectrumColors[2] },
  { label:ui('Aria', 'Air'), min:4000, hz:8500, max:16000, color:spectrumColors[3] },
];
const Q = .73;

// A common setting may be resumed after Tab. An existing EQ that differs
// across tracks stays independent, even when it uses the same frequencies.
function slot(eq, band) {
  return (eq || []).findLastIndex(([hz,,q]) => hz >= band.min && hz < band.max && q === Q);
}
export function settings(tracks) {
  return bands.map(b => {
    const first = tracks[0]?.eq;
    const value = first?.[slot(first,b)];
    const common = value && tracks.every(t => {
      const current = t.eq?.[slot(t.eq,b)];
      return current && current[0] === value[0] && current[1] === value[1];
    });
    return common ? { hz:value[0], db:value[1], common:true } : { hz:b.hz, db:0 };
  });
}
export function changed(a,b) {
  return a.db !== b.db || (a.db !== 0 && a.hz !== b.hz);
}
export function changeEQ(eq, start, now) {
  const next = [...(eq || [])];
  for (let i=0; i<bands.length; i++) {
    if (!changed(start[i], now[i])) continue;
    const idx = start[i].common ? slot(next,bands[i]) : -1;
    const { hz, db } = now[i];
    if (idx >= 0) next.splice(idx,1);
    if (db) next.push([hz,db,Q]);
  }
  return next;
}

const move = (v, dead) => Math.sign(v) * Math.max(0, Math.abs(v)-dead);
export function bandStroke(base, i, dx, dy, width, fine = false) {
  const b = bands[i], scale = fine ? .25 : 1;
  const u = move(dx,8) * scale / Math.max(90,width / 4);
  const hz = clamp(Math.round(base.hz * (b.max / b.min) ** u),b.min,b.max-1);
  const db = clamp(Math.round(10 * (base.db + move(dy,4) * scale / 11)) / 10,
    Math.min(-12,base.db),Math.max(9,base.db));
  return Math.abs(dx)<=8 && Math.abs(dy)<=4 ? base : { hz, db };
}

// Stereo FFT of the actual master output, including render mode. Accumulate
// power instead of averaging decibels. Split bins by their centre frequency.
export function spectrumBands({left,right,binHz}, details) {
  details?.fill(0);
  const energy = [0,0,0,0];
  let band = 0;
  for (let i=1; i<left.length; i++) {
    const hz = i*binHz;
    if (hz < bands[0].min || hz > bands[3].max) continue;
    while (band < 3 && hz >= bands[band].max) band++;
    const db = Math.max(left[i],right[i]);
    if (Number.isFinite(db) && db > -96) {
      const power = (10 ** (left[i]/10) + 10 ** (right[i]/10)) * .5;
      energy[band] += power;
      if (details) {
        const { min,max } = bands[band];
        const part = clamp(Math.floor(5*Math.log(hz/min)/Math.log(max/min)),0,4);
        details[band*5+part] += power;
      }
    }
  }
  // A local concentration of energy raises its own facet, even when
  // two sounds have the same total energy in the broad band.
  if (details) for (let j=0;j<20;j++) {
    const total = energy[Math.floor(j/5)];
    details[j] = total > 1e-10 ? Math.sqrt(details[j]/total) - .4 : 0;
  }
  // A common reference across the selected tracks. A -40 dB shoulder
  // has about one tenth the radius of the strongest band.
  const ref = Math.max(.0025,...energy);
  return energy.map(e => (e/ref)**.25 * Math.min(1,(ref/.05)**.15));
}

// A broad shoulder in the lows, narrow facets at the bright end. Shared
// cross sections form a single closed silhouette. Front and back follow
// different slopes so changing one band folds its two neighbours.
const ridges = [
  [.69,.93,1,.97,.76],
  [.55,.85,1,.8,.58],
  [.54,.68,1,.73,.45],
  [.33,.68,1,.49,.59],
];
export function relief(L, levels, edits, pan = 0, gain = 0, detail = null, postEQ = false) {
  const width = L.x1-L.x0;
  const left = L.x0 + width*(.04+pan*.035), span=width*.92;
  const cols = [];
  const height = levels.map((level,i) => {
    const scale = postEQ ? 1 : 2 ** ((edits[i].db + gain*.6) / 18);
    return clamp(level*scale,.014,1.14);
  });
  const point = (x,y) => ({x:left+span*x,y:L.cy+y*L.hh});
  const facet=(index,region)=>{
    if (!detail) return height[region]*ridges[region][index%5];
    const shape=Math.sqrt(Math.max(0,.4+detail[index]));
    const near=Math.max(index%5 ? .4+detail[index-1] : 0,index%5<4 ? .4+detail[index+1] : 0);
    return height[region]*(.13+.80*shape+.12*near);
  };
  for (let j=0; j<=24; j++) {
    const i = Math.min(3,Math.floor(j/6)), local = j - i*6;
    const cut = j===0 || j===24;
    const bridge = local===0 && !cut;
    const k=i*5+local-1;
    // A continuous spectrum should cross registers without four forced valleys.
    const energy = cut ? 0 : bridge ? (facet(k,i-1)+facet(k+1,i))*.5 : facet(k,i);
    // Leave room to lift even the loudest crest. A smooth shoulder retains
    // level differences where a hard upper bound made points stall.
    const radius = energy<=.62 ? energy : .62+.28*Math.tanh((energy-.62)/.28);
    const b = bands[i], {hz} = edits[i];
    const shift = postEQ ? 0 : Math.log(hz/b.hz)/Math.log(b.max/b.min);
    const x = (j + shift * Math.sin(local*Math.PI/6)*1.25) / 24;
    const tilt = Math.sin(j * Math.PI / 3);
    const neck = radius * (.15 + .15*tilt);
    const top = point(x,-radius);
    const back = point(x,radius*(-.55 + tilt*.16));
    const spine = point(x,neck);
    const base = point(x,radius*(.52-.12*tilt+.035*i));
    const bottom = point(x,radius*(.84-.1*tilt-.04*i));
    cols.push([top,back,spine,base,bottom]);
  }
  return {cols, left, span, L};
}

// Only the 24 crest dots have controls. The 25th column closes the mesh.
export function pickVertex(mesh, p, slop = 12) {
  if (!mesh || !p || slop < 0) return -1;
  let found = -1, best = slop * slop;
  for (let j=0; j<24; j++) {
    const {x,y} = mesh.cols[j][0];
    const distance = (x-p.x)**2 + (y-p.y)**2;
    if (distance < best || (found < 0 && distance === best)) {
      found = j;
      best = distance;
    }
  }
  return found;
}

// In CSS pixels on the undeformed frame. Each dot owns less than half
// the gap to either neighbour, including when a band is compressed.
export function vertexLimits({cols,span,L}, j) {
  const {x,y} = cols[j][0];
  const dx = .43 * span / 24, dy = .45 * L.hh;
  return {
    minDx: -Math.min(dx, j ? .44 * (x-cols[j-1][0].x) : x-L.x0),
    maxDx: Math.min(dx, .44 * (cols[j+1][0].x-x)),
    minDy: -dy,
    maxDy: Math.min(dy, Math.max(0, y-L.cy+1.14*L.hh)),
  };
}

// A signed unit of travel always uses the available space on that side.
// Preserve the full resolution of the EQ when neighbouring peaks converge.
export function vertexOffset(mesh,j,{x,y}) {
  if (!x && !y) return null;
  const {minDx,maxDx,minDy,maxDy}=vertexLimits(mesh,j);
  return {dx:x*(x<0?-minDx:maxDx),dy:y*(y<0?-minDy:maxDy)};
}

// A fresh mesh per frame lets the FFT keep moving under the same edits.
export function deform(mesh, offsets) {
  const next = mesh.cols.map((col,j) => {
    const offset = j < 24 && offsets?.[j];
    if (!offset || (!offset.dx && !offset.dy)) return col;
    const {minDx,maxDx,minDy,maxDy} = vertexLimits(mesh,j);
    const top = col[0], bottom = col[4], height = bottom.y-top.y;
    const x = top.x + clamp(offset.dx || 0,minDx,maxDx);
    const y = top.y - clamp(offset.dy || 0,minDy,maxDy);
    if (y === top.y) return col.map(p => ({x, y:p.y}));
    // Keep the foot fixed until the crest cuts below it, then draw the
    // remaining folds as a narrow strip under the cut. The left tip
    // has zero height, so translate it as a single point in either direction.
    const foot = Math.max(bottom.y, y + height*.15);
    return col.map(p => ({x, y:height && p.y !== top.y ? foot - (foot-y)*((bottom.y-p.y)/height) : y}));
  });
  return {...mesh, cols:next};
}

// Macro view. At one frequency the two sides always change by the same
// amount, tapering into the neighbouring bins with the width of the touched peak.
export function mirrorRelief(mesh,points,widths=[]) {
  const {cy,hh}=mesh.L;
  const cols=mesh.cols.map((col,j)=>{
    if (j===24) return col;
    if (!j) return col.map(p=>({x:p.x,y:cy-points[0].y*hh*.42}));
    let amount=0;
    for (let i=Math.max(0,j-5);i<=Math.min(23,j+5);i++) {
      const p=points[i], distance=j-i-p.x*.75;
      const width=.94+.9*(widths[i] ?? .5);
      const envelope=Math.exp(-.5*(distance/width)**2);
      amount+=(p.y+p.x*distance*.29)*envelope;
    }
    const half=(col[4].y-col[0].y)/2;
    if (!(half>0)) return col;
    const travel=amount<0 ? half*.94 : (.34*hh+.42*half);
    const radius=clamp(half+Math.tanh(amount)*travel,hh*.014,hh*1.08);
    return col.map(p=>({x:p.x,y:cy+radius*((p.y-col[0].y)/half-1)}));
  });
  return {...mesh,cols};
}

export function pickBand(mesh,p,slop=10) {
  if (!mesh || !p) return -1;
  const {cols,left,span,L} = mesh;
  const i = clamp(Math.floor((p.x-left)*4/span),0,3);
  if (Math.abs(p.y - L.labels) < 20 && p.x >= left-slop && p.x <= left+span+slop) return i;
  if (p.x < cols[0][0].x-slop || p.x > left+span+slop) return -1;
  const j = p.x >= left+span ? 24 : Math.max(1,cols.findIndex(c=>c[0].x>=p.x));
  const a = cols[j-1], b = cols[j];
  const t = clamp((p.x-a[0].x)/(b[0].x-a[0].x),0,1);
  const y = k => a[k].y + t*(b[k].y-a[k].y);
  // A near-silent band still has a touch target on the centre line.
  const pad=Math.max(slop,22-(y(4)-y(0))/2);
  return p.y >= y(0)-pad && p.y <= y(4)+pad ? i : -1;
}

// Flatten after deformation, keeping the x of every edited filter. Only the
// handle under the finger departs from the thread for vertical feedback.
export function threadMesh(mesh, grab, lift=0) {
  const cols=mesh.cols.map((col,j) => {
    const y=mesh.L.cy-(j===grab ? lift : 0);
    return col.map(p=>({x:p.x,y}));
  });
  return {...mesh,cols,flat:true};
}

const green=['#44b386','#6ce0a7','#a4f6c3','#65e3ce'];
const doubleBands=bands.map((b,i)=>({...b,color:green[i]}));
function spectralVolume(ctx,cols,levels,fft,focus,seconds,doubles,interactive) {
  const nodes=cols.map(c=>({x:c[0].x,top:c[0].y,bottom:c[4].y}));
  const pigments=bands.map((_,index)=>({index,color:doubles && green[index],glint:doubles && '#caffea',alpha:focus<0 || index===focus ? 1 : .52}));
  drawVolume(ctx,nodes,{
    seconds,interactive,
    material: j=>pigments[Math.floor(j/6)],
    detail(j,t) {
      const i=Math.floor(j/6), band=bands[i];
      let energy=levels[i], stereo=0;
      if (fft) {
        const hz=band.min*(band.max/band.min)**((j%6+t)/6);
        const bin=Math.max(1,Math.round(hz/fft.binHz));
        const level=db=>Number.isFinite(db) ? clamp((db+96)/84,0,1) : 0;
        const l=level(fft.left[bin]), r=level(fft.right[bin]);
        energy=Math.max(l,r);
        stereo=r-l;
      }
      const radius=.88+.16*energy;
      return {energy,upper:radius,lower:radius,twist:.54*energy+.65*stereo};
    },
  });
}

export function paintRelief(G, mesh, levels, edits, focus, selectedBalance, {active=-1, edited, origin, fft, precision=true, seconds=0, doubles=false, interactive=false} = {}) {
  const palette=doubles ? doubleBands : bands;
  const {cols,left,span,L} = mesh;
  const line = (a,b,color,alpha,w=1) => G.line(a.x,a.y,b.x,b.y,color,alpha,w);
  if (mesh.flat) {
    drawThread(G,cols.map((c,j)=>({...c[0],band:Math.floor(j/6)})),focus,doubles ? green : undefined);
  } else if (G.ctx?.arc) {
    spectralVolume(G.ctx,cols,levels,fft,focus,seconds,doubles,interactive);
    // Fine beads trace the editable ridge even above a very quiet bin.
    for (let j=0;j<24;j++) {
      const a=cols[j][0], b=cols[j+1][0], band=Math.floor(j/6);
      const n=Math.max(1,Math.round(Math.hypot(b.x-a.x,b.y-a.y)/5));
      for (let k=1;k<n;k++) {
        const f=k/n;
        G.hit?.(a.x+(b.x-a.x)*f,a.y+(b.y-a.y)*f,1,palette[band].color,focus===band ? 1.8 : 1.2,.82);
      }
    }
  } else {
    for (let j=0;j<24;j++) for (const k of [0,4]) {
      line(cols[j][k],cols[j+1][k],palette[Math.floor(j/6)].color,.5);
    }
  }
  for (let i=0;i<4;i++) {
    const {label,color} = palette[i];
    const hot = focus===i;
    const x = left+span*(i+.5)/4;
    const apex = cols[6*i+3][0];
    const selected = selectedBalance?.[i];
    if (selected) G.ring(apex.x,apex.y,4+Math.sqrt(selected)*15,color,.92,1.4);
    if (!precision && span<204) continue;
    G.text(x,L.labels,label.toUpperCase(),{size:span<340?8:11,spacing:span<445?0:1.55,
      color:hot?T.crema:color,align:'center'});
    const {db,hz} = edits[i];
    const value = db ? (db>0?'+':'')+db.toFixed(1)+' dB' : hz>=1000 ? +(hz/1000).toFixed(1)+' kHz' : hz+' Hz';
    if (span>240) G.text(x,L.labels+17,value,{size:span<380?8:10,align:'center',color:db||hot?T.crema:T.grigio2});
  }

  if (!mesh.flat && G.ctx?.arc) {
    for (let j=0;j<24;j++) {
      const {x,y}=cols[j][0];
      G.ring(x,y,j%6===3 ? 5.7 : 4,T.nero,.86,2.5);
    }
  }
  if (!precision) {
    for (let j=0;j<24;j++) {
      const {x,y}=cols[j][0];
      G.glyph(x,y,'●',palette[Math.floor(j/6)].color,j%6===3 ? 12 : 7,1);
    }
    return;
  }
  // Put the entire crest above the level indicators. Draw the
  // active handle last so it stays visible on closely spaced small screens.
  const moving = Number.isInteger(active) && active >= 0 && active < 24;
  if (moving && origin) {
    line(origin,cols[active][0],T.crema,.66,1);
    G.ring(origin.x,origin.y,4,T.crema,.75,1);
  }
  for (let j=0; j<24; j++) {
    if (j === active) continue;
    const {x,y} = cols[j][0], i = Math.floor(j/6);
    const marked = edited?.has(j), hot = i === focus;
    if (marked) G.ring(x,y,6,T.crema,.86,1);
    const diameter=span<420 ? (j%6===3 ? 12 : 8) : j%6===3 ? 15 : hot || marked ? 12 : 10;
    G.glyph(x,y,'●',marked || hot ? T.crema : palette[i].color,diameter,1);
  }
  if (moving) {
    const {x,y} = cols[active][0];
    G.ring(x,y,11,T.nero,.82,4);
    G.ring(x,y,11,palette[Math.floor(active/6)].color,1,1.8);
    G.glyph(x,y,'●',T.crema,16,1);
  }
}
