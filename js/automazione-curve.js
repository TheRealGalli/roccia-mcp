// Shared by the browser and the studio_automate bridge. Times are absolute bars.
export const lanes = {
  volume: { label: 'Volume', min: -80, max: 12, unit: 'dB', rest: 0 },
  pan: { label: 'Pan', min: -1, max: 1, unit: 'S/D', rest: 0 },
  lp: { label: 'Passa basso', min: 20, max: 22000, unit: 'Hz', rest: 20000, log: true },
  hp: { label: 'Passa alto', min: 20, max: 22000, unit: 'Hz', rest: 20, log: true },
  reverb: { label: 'Riverbero', min: 0, max: 1, unit: 'send', rest: 0 },
};

export function proportion(type, v) {
  const { min, max, log } = lanes[type];
  return log ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min);
}

export function valueAt(type, f) {
  const { min, max, log } = lanes[type];
  if (f <= 0) return min;
  if (f >= 1) return max;
  return log ? min * (max / min) ** f : min + (max - min) * f;
}

function sortedPoints(type, points, from = -Infinity, to = Infinity) {
  const { min, max } = lanes[type];
  if (!Array.isArray(points) || !points.length) throw new RangeError('Mancano i punti della curva.');
  const times = new Map();
  for (const p of points) {
    if (!Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite)
        || p[0] < from || p[0] > to || p[1] < min || p[1] > max)
      throw new RangeError('Punto fuori intervallo per ' + lanes[type].label + '.');
    times.set(p[0], p[1]);
  }
  return [...times].sort((a, b) => a[0] - b[0]);
}

// Match engine interpolation even if both neighbours are outside the edit.
function sample(type, pts, bar) {
  if (!pts.length) return lanes[type].rest;
  const i = pts.findIndex(p => p[0] >= bar);
  if (i === -1) return pts.at(-1)[1];
  const [b, y] = pts[i];
  if (i === 0 || b === bar) return y;
  const [a, x] = pts[i - 1];
  const f = (bar - a) / (b - a);
  return lanes[type].log ? x * (y / x) ** f : x + (y - x) * f;
}

export function cropCurve(type, points, [from, to]) {
  const pts = points?.length ? sortedPoints(type, points) : [];
  return [[from, sample(type, pts, from)], ...pts.filter(([b]) => b > from && b < to), [to, sample(type, pts, to)]];
}

export function spliceCurve(existing, curve, [from, to], totalBars, bpm = 120) {
  const type = curve?.type;
  if (!Object.hasOwn(lanes, type) || (existing && existing.type !== type)
    || ![from, to, totalBars, bpm].every(Number.isFinite)
    || !(0 <= from && from < to && to <= totalBars && bpm > 0))
    throw new RangeError('Controlla parametro, tempo e battute della curva.');
  const next = sortedPoints(type, curve.points, from, to);
  const lane = { ...existing, ...curve, points: next };
  if (!from && to === totalBars) return lane;
  const prev = existing ? sortedPoints(type, existing.points) : [];
  // Extending a legacy window would turn on the filter in the gap.
  if (existing?.v5_window && (from < prev[0][0] || to > prev.at(-1)[0]))
    throw new RangeError('La selezione supera la finestra del filtro V5. Scegli una zona interna o il brano intero.');
  const left = sample(type, prev, from), right = sample(type, prev, to);
  const join = Math.min(.004 * bpm / 240, (to - from) / 8);
  const a = from + (from > 0 && left !== next[0][1] ? join : 0);
  const b = to - (to < totalBars && right !== next.at(-1)[1] ? join : 0);
  // Keep the old slope right up to each cut. The 4 ms joins live *inside*
  // the selection. Preserve exact interior timing, even on repeated edits.
  lane.points = [
    ...prev.filter(([t]) => t < from),
    ...(a > from ? [[from, left]] : []),
    [a, next[0][1]],
    ...next.filter(([t]) => t > a && t < b),
    [b, next.at(-1)[1]],
    ...(b < to ? [[to, right]] : []),
    ...prev.filter(([t]) => t > to),
  ];
  return lane;
}

export function changeMovement(arr, id, curve, range = [curve.points[0][0], curve.points.at(-1)[0]]) {
  checkLocks(arr, [id], curve.type);
  const tracks = arr.tracks.map(t => {
    if (t.id !== id) return t;
    const automation = [...(t.automation || [])];
    const index = automation.findIndex(a => a.type === curve.type);
    const lane = spliceCurve(automation[index], curve, range, arr.bars, arr.bpm);
    if (index < 0) automation.push(lane);
    else automation[index] = lane;
    return { ...t, automation };
  });
  return { ...arr, tracks };
}

export function checkLocks(arr, ids, type) {
  const parameter = { volume:'gain', hp:'eq', lp:'eq' }[type];
  const locked = ids.filter(id => {
    const locks = arr.meta?.roccia_locks?.[id] || [];
    return locks.includes('automation') || (parameter && locks.includes(parameter));
  });
  if (locked.length) throw new RangeError('Automazioni protette · ' + locked.join(', '));
}

export function checkMovement(arr, ids, curve, range) {
  checkLocks(arr, ids, curve.type);
  for (const id of ids) {
    const t = arr.tracks.find(row => row.id === id);
    if (!t) throw new RangeError('Traccia non trovata · ' + id);
    const matches = t.automation?.filter(a => a.type === curve.type) || [];
    if (matches.length > 1) throw new RangeError('Ci sono più curve per questo parametro su ' + id + '.');
    spliceCurve(matches[0], curve, range, arr.bars, arr.bpm);
  }
}

// Track transport time, not pointer-event or requestAnimationFrame time. Drop
// redundant samples inside plateaus while retaining both ends of each hold.
export function beginTake([from, to], value, barS) {
  const points = [[from, value]];
  function sample(bar, v, finish = false) {
    const [last, prev] = points.at(-1);
    if (bar <= last || (!finish && (bar - last) * barS < .02)) return;
    if (v === prev && points.at(-2)?.[1] === v) points.pop();
    points.push([bar, v]);
  }
  return {
    points,
    tick(bar, v, pass) {
      if (!Number.isFinite(bar)) return false;
      const wrapped = pass > 1 || bar >= to || bar < points.at(-1)[0] - 1e-6;
      sample(wrapped ? to : bar, v, wrapped);
      return wrapped;
    },
  };
}

export function midiLearnable({ channel, controller, value }) {
  return Number.isInteger(channel) && channel >= 1 && channel <= 16 &&
    Number.isInteger(controller) && controller >= 0 && controller < 120 && controller !== 64 &&
    Number.isInteger(value) && value >= 0 && value <= 127;
}
