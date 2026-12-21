// Orthographic projection of one faceted surface. Time runs along x. Each
// track owns a contiguous strip, sharing both its seams with its neighbours.
import { peakTrace } from './profilo.js';
import { clamp } from './scolpisci-geo.js';
import { TOKENS as T } from './store.js';

const steps = 18;
const tones = ['#efbc84', '#f0d7b4', '#eee7d7', '#b5cfe3', '#91bde5'];
const edge = '#fff2d6';

// A fixed count of sections in perceptual time. Keep indices in sample time
// alongside the coordinates so picking the surface doesn't change the edit.
const profiles = new WeakMap();

// Invert the nonlinear time axis, including points between two mesh columns.
export function sampleTime(rings, u) {
  let lo = 0, hi = rings.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rings[mid].u < u) lo = mid + 1;
    else hi = mid;
  }
  if (!lo) return 0;
  if (lo === rings.length) return 1;
  const left = rings[lo-1].u;
  return (lo - .5 + (u - left) / (rings[lo].u - left)) / rings.length;
}

export function sections(rings) {
  if (profiles.has(rings)) return profiles.get(rings);
  const out = [];
  for (let k = 0; k <= steps; k++) {
    const u = k / steps;
    let peak = 0, mean = 0, weight = 0, light = 0, flux = 0;
    let chosen = false;
    for (let j = 0; j < rings.length; j++) {
      const r = rings[j];
      const w = Math.max(0, 1 - Math.abs(r.u - u) * steps);
      if (!w) continue;
      if (r.chosen && w > .4) chosen = true;
      const h = r.radius || 0;
      peak = Math.max(peak, h * Math.sqrt(w));
      mean += w * h;
      light += w * (r.light ?? clamp((r.zcr || 0) * 4, 0, 1));
      flux += w * (r.flux || 0);
      weight += w;
    }
    const den = weight || 1;
    const t = sampleTime(rings, u);
    out.push({ u, t, chosen, h: .38 * peak + .62 * mean / den, light: light / den, flux: flux / den });
  }
  profiles.set(rings, out);
  return out;
}

function sectionHeight(sample, v, level, lift) {
  const { t, h, light } = sample;
  const tail = v.coda ?? 1;
  if (!h || t > tail) return 0;
  const fade = tail >= 1 ? 1 : clamp((tail - t) * steps, 0, 1);
  const volume = clamp(2 ** ((v.gain_db || 0) / 22), .14, 1.65);
  const attack = 1 - (v.attacco || 0) * .8 * Math.max(0, 1 - t * (v.lenS ?? 1) / .05);
  const filter = 1 - (1 - (v.luce ?? 1)) * (.18 + .52 * light);
  return h * fade * volume * filter * attack * (1 + .21 * level) * lift;
}

// All seams are generated once. A common x coordinate per section lets
// neighbouring strips interpolate to exactly the same boundary at every x.
export function solidMesh(L, layers) {
  const n = layers.length;
  if (!n) return [];
  const cuts = n === 1 ? 8 : n === 2 ? 4 : n <= 4 ? 3 : n <= 7 ? 2 : 1;
  const rows = n * cuts;
  const width = L.x1 - L.x0;
  const cols = layers.map(f => sections(f.rings));
  const lifts = layers.map(({rings,values}) => {
    const clean = peakTrace(rings), wet = peakTrace(rings,values.sporco);
    return clean?.peak && wet !== clean ? wet.lift : 1;
  });
  let pan = 0, pitch = 0, tail = 0, space = 0, duration = 0;
  for (const { values: v } of layers) {
    duration += Math.log1p(Math.min(15, v.lenS || 1));
    pan += v.pan || 0;
    pitch += v.altezza || 0;
    tail += Math.max(0, (v.coda ?? 1) - 1);
    space += v.spazio || 0;
  }
  const span = width * (.81 + .045 * duration / n + .075 * tail / n);
  const cx = L.cx + width * .063 * pan / n;
  const cy = L.cy - L.hh * pitch / (n * 42);
  // Keep the upper and lower extrema of the same instant vertically aligned.
  const skew = 0;
  const result = [];
  const heights = new Float32Array(n);
  for (let j = 0; j <= steps; j++) {
    const u = j / steps;
    let sum = 0, light = 0, flux = 0, grit = 0;
    for (let k = 0; k < n; k++) {
      const s = cols[k][j];
      const { values: v, level = 0 } = layers[k];
      const h = sectionHeight(s, v, level, lifts[k]);
      heights[k] = h;
      sum += h;
      light += h * s.light * (v.luce ?? 1);
      flux += h * s.flux;
      grit += h * (v.sporco || 0);
    }
    const den = sum || 1;
    light /= den;
    flux /= den;
    grit /= den;
    const power = sum / n * (n === 1 ? .97 : 1.26) * (1 + space / n * .15);
    const radius = L.hh * (power < .81 ? power : .81 + .31 * Math.tanh((power - .81) / .31));
    const center = cy;
    const ridge = .18 + .56 * light;
    const points = [];
    let cumulative = 0;
    for (let i = 0; i <= rows; i++) {
      const owner = Math.min(n - 1, Math.floor(i / cuts));
      const b = sum ? clamp(cumulative / sum, 0, 1) : i / rows;
      // Rounded cross sections for dark sounds. Higher spectral centroids
      // sharpen the folds. Spectral change displaces the shared ridge.
      const round = Math.sqrt(Math.max(0, 4 * b * (1 - b)));
      const bevel = b < ridge ? b / ridge : (1 - b) / (1 - ridge);
      const sharp = clamp(.12 + .72 * light + .25 * grit, 0, 1);
      const z = ((1 - sharp) * round + sharp * bevel) * (1 + .26 * flux);

      const local = cols[owner][j];
      const hue = local.light * (layers[owner].values.luce ?? 1);
      const facet = 1 - Math.abs(2 * (i % cuts) / cuts - 1);
      const depth = z * radius + facet * radius * heights[owner] / den * (.18 + .44 * hue);
      const y = center + radius * (2 * b - 1);
      const x = cx + span * (.84 * u - .42) - skew * (y - cy);
      points.push({ x, y, z: depth, b, owner, hue, t: cols[owner][j].t, chosen: cols[owner][j].chosen });
      cumulative += heights[owner] / cuts;
    }
    result.push({ points, u, radius, center, light, flux, cuts, skew, layers });
  }
  // The end planes converge to a tip at each boundary of the recording.
  // Time stays pinned to the first / last frame across each cap.
  function cap(col, x) {
    return { ...col, radius: 0, points: col.points.map(p => ({ ...p, x, y: cy, z: 0 })) };
  }
  result.unshift(cap(result[0], cx - span / 2));
  result.push(cap(result.at(-1), cx + span / 2));
  return result;
}

// Undo the shear for hit testing. Interpolate the very same edges we draw.
// A zero-width strip must never steal a gesture from its neighbour.
export function pickSurface(mesh, p, margin = 12) {
  if (!p || !mesh?.length) return null;
  let best = margin * margin;
  let near = null;
  for (let j = 1; j < mesh.length; j++) {
    const l = mesh[j-1], r = mesh[j];
    if (r.radius + l.radius < .05) continue;
    const axis = q => q.x + q.y * l.skew;
    const x0 = axis(l.points[0]), x1 = axis(r.points[0]);
    const x = axis(p);
    if (x < x0 - 2*margin || x > x1 + 2*margin) continue;
    const f = clamp((x-x0)/(x1-x0 || 1),0,1);
    const dx = x - (x0 + f * (x1-x0));
    for (let i = 0; i < r.points.length-1; i++) {
      const a = l.points[i], b = r.points[i], c = r.points[i+1], d = l.points[i+1];
      const top = a.y + f * (b.y-a.y), bottom = d.y + f * (c.y-d.y);
      if (bottom-top < .001) continue;
      const dy = p.y - clamp(p.y, top, bottom);
      const dist = (dx - l.skew * dy)**2 + dy**2;
      if (dist <= best) {
        best = dist;
        near = { owner: a.owner, j, i, f, time: sampleTime(l.layers[a.owner].rings, l.u + f * (r.u-l.u)) };
        if (dist < 1e-8) return near;
      }
    }
  }
  return near;
}

// A single sample has eight visible longitudinal strips. The height of the
// outer strips changes with timbre, so narrow the grip to the actual edge.
// Keep the middle usable on thin tails and small touch screens.
export function surfaceGesture(mesh, hit, p, local, touch = false) {
  if (!hit || mesh[0].layers.length !== 1) return null;
  const { j, i, f } = hit;
  const a = mesh[j-1].points, b = mesh[j].points;
  const y = k => a[k].y + f * (b[k].y-a[k].y);
  const last = a.length - 1;
  const upper = y(0), lower = y(last), height = lower-upper;
  const side = i === 0 ? 1 : i === last-1 ? -1 : 0;
  const edgeDistance = side === 1 ? p.y-upper : lower-p.y;
  if (local && side && edgeDistance <= Math.min(height * .18, touch ? 22 : 13)) {
    return { tool:'punto', side };
  }
  if (height < (touch ? 92 : 56)) return null;
  const fraction = (p.y-upper)/height;
  if (fraction < .28) return { tool:'luce' };
  if (fraction > .72) return { tool:'spazio' };
  return null;
}

// Retain the picked segment for the entire gesture, even if a note makes
// the mesh pulse or the pointer goes outside. This is purely visual.
export function drawSurfaceGrip(G, mesh, hit, tool) {
  if (!hit || !mesh?.[hit.j]) return;
  const {j, i, f} = hit;
  const n = mesh[j].points.length - 1;
  const k = tool === 'punto' && i === n-1 ? n : i;
  const color = tool === 'luce' ? T.blu : tool === 'punto' ? T.arancio : T.crema;
  const a = mesh[j-1].points[k], b = mesh[j].points[k];
  G.line(a.x,a.y,b.x,b.y,color,.95,2);
  const x = a.x + f * (b.x-a.x), y = a.y + f * (b.y-a.y);
  G.ring(x,y,8,color,.95);
  G.glyph(x,y,'●',color,12,1);
}

// Dots follow the same projected strips as hit testing. Draw each strip
// in one path, avoiding a glyph texture lookup and a draw call per dot.
export function dotStrip(ctx,a,b,c,d,color,alpha,energy=0) {
  const count = clamp(Math.ceil(Math.abs(b.x-a.x)/4.3),2,40);
  const rows = clamp(Math.round((c.y-b.y+d.y-a.y)/11),1,12);
  ctx.beginPath();
  for (let k=0;k<count;k++) {
    const t=k/count;
    const x=a.x+(b.x-a.x)*t, y=a.y+(b.y-a.y)*t;
    const dx=d.x+(c.x-d.x)*t-x, dy=d.y+(c.y-d.y)*t-y;
    for (let m=0;m<rows;m++) {
      const f=m/rows;
      const r=(m===0?1.12:.72)+.42*energy;
      const px=x+dx*f, py=y+dy*f;
      ctx.moveTo(px+r,py);
      ctx.arc(px,py,r,0,Math.PI*2);
    }
  }
  ctx.fillStyle=color;
  ctx.globalAlpha=Math.min(1,alpha);
  ctx.fill();
}

// Draw signed PCM peaks inside the corresponding instrument. Reuse the
// sample's nonlinear time scale even when gain, colour or pan changes.
function drawPeaks(ctx,mesh,layer,index,focus) {
  const {rings,values}=layer;
  const trace=peakTrace(layer.source || rings,values.sporco);
  if (!trace?.peak || layer.muted) return;
  const start=index*mesh[0].cuts, end=start+mesh[0].cuts;
  const n=trace.positive.length, samples=n/rings.length;
  ctx.beginPath();
  for (let k=0;k<n;k++) {
    const time=(k+.5)/n;
    if (time>(values.coda ?? 1)) break;
    const bin=Math.floor(k/samples), delta=(k%samples+.5)/samples-.5;
    const here=rings[bin].u;
    const next=delta<0 ? rings[bin-1]?.u ?? 0 : rings[bin+1]?.u ?? 1;
    const u=here+Math.abs(delta)*(next-here);
    const j=Math.min(steps-1,Math.max(0,Math.floor(u*steps)));
    const a=mesh[j+1],b=mesh[j+2],t=clamp(u*steps-j,0,1);
    const top=a.points[start], bot=a.points[end];
    const y0=top.y+t*(b.points[start].y-top.y);
    const y1=bot.y+t*(b.points[end].y-bot.y);
    if (y1-y0<2) continue;
    const x0=top.x+t*(b.points[start].x-top.x);
    for (let side=0;side<2;side++) {
      const value=side ? trace.negative[k] : trace.positive[k];
      if (!value) continue;
      const y=y0+(y1-y0)*(.5-.425*value/trace.peak);
      const x=x0-a.skew*(y-y0);
      ctx.moveTo(x+1.18,y);
      ctx.arc(x,y,1.18,0,Math.PI*2);
    }
  }
  ctx.fillStyle=focus===index || values.sporco>.02 ? T.arancio : edge;
  ctx.globalAlpha=focus!=null && focus!==index ? .38 : .97;
  ctx.fill();
}

export function drawSolid(G, mesh, layers, focus, progress, pointer) {
  if (!mesh.length) return;
  const ctx = G.ctx;
  const n = layers.length, rows = mesh[0].points.length - 1;
  const edgeLine = (a,b,color,alpha,w) => G.line(a.x,a.y,b.x,b.y,color,alpha,w);
  ctx?.save();
  for (let j = 1; j < mesh.length; j++) {
    const l = mesh[j-1], r = mesh[j];
    if (l.radius + r.radius < .1) continue;
    for (let i = 0; i < rows; i++) {
      const a = l.points[i], b = r.points[i], c = r.points[i+1], d = l.points[i+1];
      if (d.y-a.y + c.y-b.y < .001) continue;
      const layer = layers[a.owner];
      const level = layer.level || 0;
      const hot = focus === a.owner;
      const accent = hot || a.chosen || (pointer?.j === j && pointer.i === i);
      const color = accent ? T.arancio : layer.loaded === false ? T.grigio2 : tones[Math.round(a.hue * 4)];
      const dim = layer.muted ? .28 : focus != null && !hot ? .56 : 1;
      if (ctx?.arc) {
        const depth = a.z/Math.max(1,l.radius);
        dotStrip(ctx,a,b,c,d,color,dim*(accent ? .98 : .42+.36*depth+.18*level),level);
      }
      const seam=i%r.cuts===0;
      if (seam || !ctx) edgeLine(a,b,hot ? T.arancio : edge,hot ? .56 : .17*dim,.72);
      if (i===rows-1) edgeLine(d,c,hot ? T.arancio : edge,.17*dim,.72);
    }
  }
  if (ctx?.arc) layers.forEach((layer,i)=>drawPeaks(ctx,mesh,layer,i,focus));
  for (let j = 0; j < mesh.length; j++) {
    const col = mesh[j];
    if (col.radius < .1) continue;
    const pts = col.points;
    const ends = !j || j === mesh.length-1 || mesh[j-1].radius < .1 || mesh[j+1].radius < .1;
    const head = progress != null && Math.abs(pts[0].t - progress) < .035;
    const rib = ends || head || ((j-1) % (n > 12 ? 4 : 2) === 0);
    for (let i = 0; i <= rows; i++) {
      const a = pts[i], hot = focus === a.owner;
      const chosen = a.chosen || (pointer?.j === j && pointer.i === i);
      const lit = hot || chosen || head;
      const rim = !i || i === rows;
      const color = lit ? T.arancio : T.crema;
      if (i && head) edgeLine(pts[i-1],a,color,.82,1.2);
      if (rim || lit || (rib && i % Math.max(1,Math.ceil(rows/8)) === 0)) {
        G.glyph(a.x,a.y,'●',color,lit ? 9 : rim ? 7 : 5,lit ? 1 : rim ? .96 : .74);
      }
    }
  }
  ctx?.restore();
}
