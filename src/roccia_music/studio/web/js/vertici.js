// Vertex coordinates are signed, normalised and independent of playback,
// screen size and FFT frames. Only plain [Hz,dB,Q] filters reach the engine.
import { bands } from './frequenze.js';
import { clamp } from './vista-geo.js';

// Sensitivity by register. The last number controls the width of the bells.
// Soften boosts on sibilants and on the low end of unpitched percussion.
const profiles = {
  voice:  [.47,.82,.86,.54,1.9],
  bass:   [.82,.96,.72,.48,2.1],
  kick:   [.86,.78,.96,.56,2.4],
  snare:  [.52,.97,.88,.74,2.2],
  clap:   [.42,.85,.89,.73,2.0],
  shaker: [.35,.58,.82,.86,2.5],
  cymbal: [.34,.54,.73,.77,2.1],
  hat:    [.33,.52,.79,.84,2.6],
  perc:   [.67,.95,.93,.79,2.3],
  melody: [.72,.88,.91,.86,1.85],
  fx:     [.67,.84,.91,.92,1.75],
  sample: [.77,.88,.89,.81,2],
};
const round = x => Math.round(x*1000)/1000;
const neutral = Object.freeze({ x:0, y:0 });
const same = (a,b) => a.x===b.x && a.y===b.y;
const valid = n => Number.isFinite(n) && Math.abs(n)<=1;
export function vertexHz(j,x=0) {
  const b = bands[Math.floor(j/6)];
  return Math.round(b.min*(b.max/b.min)**((j%6+.5+.43*x)/6));
}

// A purely horizontal stroke also works at unity gain. Crossfade between
// the two shoulders of this point instead of moving a silent EQ filter.
export function bells(j, {x,y,width}, family) {
  if (!x && !y) return [];
  const i = Math.floor(j/6), preset = profiles[family] || profiles.sample;
  const weight = preset[i], hz = vertexHz(j,x);
  const brush=valid(width) ? 1-.49*clamp(width,0,1) : 1;
  const q = round(preset[4] * [1,1.1,1.23,1.28][i]*brush);
  const level = y * (y < 0 ? 9 : 6) * weight;
  if (!x) return [[hz,round(level),q]];
  const ratio = 2 ** (.47 / q);
  const tilt = x * 4 * weight;
  return [[Math.round(hz/ratio),round(level*.61-tilt),q],
          [Math.round(hz*ratio),round(level*.61+tilt),q]].filter(b => b[1]);
}

// An external edit to the stored filter stack wins. Never strip existing
// filters just because they happen to have a similar frequency or Q.
function readState(record,arr) {
  const saved = arr.meta?.roccia_vertices?.[record.id];
  const eq = record.track.eq || [];
  const empty = { base:eq, points:{} };
  if (!saved || saved.ref!==record.track.ref || !saved.points || !Array.isArray(saved.filters)) return empty;
  for (const [k,v] of Object.entries(saved.points)) {
    if (!/^(?:[0-9]|1[0-9]|2[0-3])$/.test(k) || !valid(v?.x) || !valid(v?.y)) return empty;
  }
  const n = eq.length-saved.filters.length;
  if (n<0 || !saved.filters.length || JSON.stringify(eq.slice(n))!==JSON.stringify(saved.filters)) return empty;
  return {base:eq.slice(0,n),points:saved.points};
}
export function createVertices(records,arr) {
  const states = records.map(r => readState(r,arr));
  const initial = Array.from({length:24},(_,j) => {
    const p = states[0]?.points[j] || neutral;
    return states.every(s=>same(s.points[j]||neutral,p)) ? p : neutral;
  });
  const now = initial.slice();
  const dirty = new Set();
  function set(j,p) {
    if (same(now[j],p)) return false;
    now[j] = p;
    if (same(initial[j],p)) dirty.delete(j);
    else dirty.add(j);
    return true;
  }
  function patch(r,wide) {
    const {base,points} = states[r.index];
    const next = {...points};
    for (const j of dirty) {
      // Relative edits preserve differences between instruments in a mix.
      const orig = points[j] || neutral;
      const axis = k => round(clamp(orig[k]+now[j][k]-initial[j][k],-1,1));
      const x = axis('x'), y = axis('y');
      if (x || y) next[j] = valid(now[j].width) ? {x,y,width:now[j].width} : {x,y};
      else delete next[j];
    }
    const filters = Object.entries(next).flatMap(([k,p])=>bells(+k,p,r.family));
    return { eq:wide(base).concat(filters),
      state:filters.length ? {ref:r.track.ref,points:next,filters} : null };
  }
  return { now, dirty, set, patch, reset() { for (const j of dirty) set(j,initial[j]); } };
}
