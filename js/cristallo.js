// Shared surface for a group of instruments or the entire arrangement.
import { automationAt } from './audio.js';
import { surface } from './nuvola.js';
import { clamp, envelopeColumns, envelopeRef, hzToNorm, REVERB_MAX } from './scolpisci-geo.js';
import { profileOf, bandBalance, bandPowers } from './profilo.js';
import { solidMesh, drawSolid, pickSurface } from './solido.js';

// Grey is the arrangement envelope while waiting for the decoded waveform.
// Frequency bands are not a timeline. Never repurpose them as one.
function initialRings(values) {
  const cols = envelopeColumns(values, 32);
  return surface(cols, envelopeRef(cols));
}

export function displayValues(v, seconds, semis = 0) {
  return {
    gain_db: v.gain_db, pan: v.pan, altezza: semis, lenS: seconds,
    coda: v.max_s == null ? 1 : Math.min(1, v.max_s / seconds),
    luce: v.lp === 'curva' ? 1 : hzToNorm(v.lp),
    spazio: typeof v.reverb === 'number' ? clamp(v.reverb / REVERB_MAX, 0, 1) : 0,
    sporco: 0, attacco: 0,
  };
}

// Animate the same controls the sampler is applying. Explicit gestures
// override the filter/send while a pan or volume curve remains additive.
export function followCurves(values, curves, bar, live = {}, movement = null) {
  function project(curve) {
    const { type, points } = curve;
    const value = automationAt(points, bar, type);
    if (value == null) return;
    if (type === 'pan') values.pan = clamp(values.pan + value, -1, 1);
    if (type === 'volume') values.gain_db += value;
    if (type === 'lp' && !('lp' in live)) values.luce = hzToNorm(value);
    if (type === 'reverb' && !('reverb' in live)) values.spazio = clamp(value / REVERB_MAX, 0, 1);
  }
  for (const curve of curves || []) if (curve.type !== movement?.type) project(curve);
  if (movement) project(movement);
  return values;
}

export function createCrystal(store, records, wake = () => {}, editWave = false) {
  const { audio, api } = store.services;
  const project = store.state.project?.p;
  let closed = false, focus, lastCheck = -Infinity;
  // A render has no isolated channels. Use the actual stereo output for
  // the pulse, with the arrangement determining which facets light up.
  let response = 0;
  const calm = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let mesh, hover;
  const facets = records.map(r => {
    const { base } = r;
    const info = api?.soundInfo?.(base.ref);
    const f = { r, level: 0, rings: initialRings(r.grid?.vel), loaded: false };
    r.seconds = info?.duration_s || 1;
    f.accept = buf => {
      if (!buf || closed || f.loaded) return;
      r.buffer = buf;
      f.rings = profileOf(buf);
      f.original = f.rings;
      r.balance = bandBalance(buf);
      r.powers = bandPowers(buf);
      r.seconds = buf.duration || r.seconds;
      f.loaded = true;
      wake();
    };
    f.accept(audio?.sampleCached?.(base.ref, project));
    return f;
  });
  // Two reads at most. Only analyse the short samples in this song. A model
  // switch retires this queue and never attaches late results to a new song.
  let index = 0;
  async function load() {
    while (!closed && index < facets.length) {
      const f = facets[index++];
      const r = f.r;
      if (f.loaded || !r.base.ref || !audio?.sample || (!editWave && (r.base.kind === 'stem' || r.seconds > 15))) continue;
      try { f.accept(await audio.sample(r.base.ref, project)); }
      catch { /* a missing file still has its measured/pattern outline */ }
    }
  }
  load();
  load();

  function refresh(time) {
    if (time - lastCheck <= 500) return;
    lastCheck = time;
    for (const f of facets) {
      if (!f.loaded) f.accept(audio?.sampleCached?.(f.r.base.ref, project));
    }
  }

  function pick(p, radius = 12) {
    // Never switch instruments under a stationary cursor on each downbeat.
    if (hover && p && p.x === hover.x && p.y === hover.y) return hover.id;
    const hit = pickSurface(mesh, p, radius);
    return hit ? facets[hit.owner].r.id : null;
  }

  function paint(G, L, time, now, pointer, drag, getValues, rowId, inspect=false) {
    const { playing, mute, solo, model } = store.state;
    const step = Math.floor(now / model.stepS);
    const stereo = playing && store.state.mode === 'render' ? audio?.meter?.() : null;
    const peak = stereo ? clamp(Math.max(stereo.l, stereo.r), 0, 1) : 0;
    response = Math.max(peak, response * .81);
    const check = time - lastCheck > 500;
    if (check) refresh(time);
    for (const f of facets) {
      const { track, grid, base, id } = f.r;
      if (check && !f.loaded && base.kind === 'stem') {
        const env = audio?.envelope?.(id);
        if (env?.length && env !== f.env) {
          f.env = env;
          f.rings = initialRings(env);
        }
      }
      f.values = getValues(f.r);
      if (f.original) f.rings=f.r.previewRings || f.original;
      const muted = track.mute || mute?.includes(track.id) || (solo?.length && !solo.includes(track.id));
      const level = !playing || muted ? 0 : audio?.activity?.(id) ??
        (grid?.vel[step] || 0) * (stereo ? .25 + .75 * response : 1);
      f.muted = muted;
      f.level = calm || muted ? 0 : Math.max(level, playing ? f.level * .78 : 0);
    }
    mesh = solidMesh(L, facets);
    if (!drag) {
      focus = rowId || pick(pointer);
      hover = !rowId && pointer && focus ? { x: pointer.x, y: pointer.y, id: focus } : null;
    } else hover = null;
    const selected = focus ? facets.findIndex(f => f.r.id === focus) : -1;
    drawSolid(G, mesh, facets, selected < 0 ? null : selected, null, null, {flat:!playing && !inspect,seconds:now});
    return focus;
  }
  return { paint, pick, refresh, get mesh() { return mesh; }, get provisional() { return facets.some(f => !f.loaded); }, close() { closed = true; } };
}
