import { t } from './lingua.js';

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const identity = () => [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const span = ([a, b]) => Math.hypot(a.x - b.x, a.y - b.y);

// Snapshot a complete batch before replacing the previous one. count may
// describe the original file when the reader sends a sampled preview.
function snapshot(data) {
  const points = data?.points;
  if (!Array.isArray(points) || !points.length) return null;
  const rows = new Array(points.length);
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) return null;
    const color = typeof p.color === 'string' && /^#[\da-f]{6}$/i.test(p.color) ? p.color : '#fff3c4';
    const rgb = parseInt(color.slice(1), 16);
    rows[i] = { x: p.x, y: p.y, z: p.z, part: p.part,
      nx: p.nx, ny: p.ny, nz: p.nz, metal: p.metal, light: p.light,
      r: rgb >> 16, g: (rgb >> 8) & 255, b: rgb & 255 };
  }
  return rows;
}

function bounds(rows) {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (const p of rows) {
    x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
    y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
    z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z);
  }
  const x = x0 / 2 + x1 / 2, y = y0 / 2 + y1 / 2, z = z0 / 2 + z1 / 2;
  let radius = 0;
  for (const p of rows) radius = Math.max(radius, Math.hypot(p.x - x, p.y - y, p.z - z));
  return { x, y, z, radius: radius || 1 };
}

// Rotate the camera basis about screen axes, including across both poles.
function rotate(a, b, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  for (let i = 0; i < 3; i++) {
    const old = a[i];
    a[i] = c * old + s * b[i];
    b[i] = c * b[i] - s * old;
  }
}

// Two separable, symmetric [1 2 1] passes. Leave alpha and object IDs
// untouched, and omit empty neighbours to avoid a dark fringe at outlines.
function soften(pixels, w, h) {
  function pass(lines, length, stride, step) {
    for (let line = 0; line < lines; line++) {
      let r = 0, g = 0, b = 0;
      for (let i = line * stride, k = 0; k < length; k++, i += step) {
        if (!pixels[i + 3]) continue;
        const next = i + step;
        const R = pixels[i], G = pixels[i + 1], B = pixels[i + 2];
        if (k && k < length - 1 && pixels[i - step + 3] && pixels[next + 3]) {
          pixels[i] = (r + 2 * R + pixels[next]) * .25;
          pixels[i + 1] = (g + 2 * G + pixels[next + 1]) * .25;
          pixels[i + 2] = (b + 2 * B + pixels[next + 2]) * .25;
        }
        r = R; g = G; b = B;
      }
    }
  }
  pass(h, w, w * 4, 4);
  pass(w, h, 4, w * 4);
}

export function cloud(canvas, data) {
  const ctx = canvas.getContext('2d');
  const view = canvas.ownerDocument.defaultView;
  const events = new AbortController();
  const pointers = new Map();
  // Keep the fast orbit buffer separate so settling never reallocates on every drag.
  const buffers = [];
  let visible = null, settling = null;
  const oldTouch = canvas.style.touchAction;
  const oldCursor = canvas.style.cursor;
  const attrs = ['tabindex', 'aria-label', 'aria-description'].map(k => [k, canvas.getAttribute(k)]);
  canvas.style.touchAction = 'none';
  canvas.style.cursor = 'grab';
  if (canvas.tabIndex < 0) canvas.tabIndex = 0;
  if (!canvas.hasAttribute('aria-label')) canvas.setAttribute('aria-label', t('Nuvola 3D', '3D point cloud'));
  canvas.setAttribute('aria-description', t(
    'Trascina o usa le frecce per ruotare. Rotella, due dita o + e − per lo zoom. F per inquadrare, Home per ripristinare.',
    'Drag or use arrows to orbit. Use the wheel, pinch or + and − to zoom. F fits the view, Home resets it.'
  ));

  let rows = [], frame = null, axes = identity(), zoom = 1, selected = null;
  let pending = null, dragged = false, startX, startY;
  const on = (el, type, fn, options) => el.addEventListener(type, fn, { ...options, signal: events.signal });
  function invalidate() {
    if (pending === null && !events.signal.aborted) pending = view.requestAnimationFrame(draw);
  }

  function moving() {
    clearTimeout(settling);
    settling = setTimeout(() => { settling = null; invalidate(); }, 115);
    invalidate();
  }

  function draw() {
    pending = null;
    const { width, height } = canvas.getBoundingClientRect();
    if (!frame || !width || !height) return;
    const quick = settling !== null;
    const budget = quick ? 260000 : 1800000;
    const ratio = Math.min(quick ? 1 : 2, view.devicePixelRatio || 1, Math.sqrt(budget / (width * height)));
    const w = Math.max(1, Math.floor(width * ratio)), h = Math.max(1, Math.floor(height * ratio));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const slot = quick ? 0 : 1;
    if (buffers[slot]?.w !== w || buffers[slot].h !== h) {
      buffers[slot] = { w, h, ids: new Int32Array(w * h), z: new Float32Array(w * h),
        image: ctx.createImageData(w, h) };
    }
    visible = buffers[slot];
    const { ids, z: zBuffer, image } = visible;
    ids.fill(-1);
    zBuffer.fill(-Infinity);
    const pixels = image.data;
    pixels.fill(0);

    const dim = Math.min(w, h);
    const scale = dim * .41 * zoom;
    const samples = quick ? Math.min(12000, rows.length) : rows.length;
    const radius = clamp(dim * (quick ? 1.23 : 1.36) / Math.sqrt(samples), 1.2, 7 * ratio) * Math.pow(zoom, .8);
    const [right, up, front] = axes;
    const highlight = selected != null && rows.some(p => p.part === selected);
    // Keep both ends of a progressive sample while moving. No changes to the
    // model, no mesh inference. A small screen-space disk covers each sample.
    for (let k = 0; k < samples; k++) {
      const i = samples === rows.length ? k : Math.round(k * (rows.length - 1) / (samples - 1));
      const p = rows[i];
      const x = (p.x - frame.x) / frame.radius;
      const y = (p.y - frame.y) / frame.radius;
      const z = (p.z - frame.z) / frame.radius;
      const depth = x * front[0] + y * front[1] + z * front[2];
      if (!(depth < 3.95)) continue;
      const mag = scale / (1 - depth / 4);
      const u = w / 2 + (x * right[0] + y * right[1] + z * right[2]) * mag - .5;
      const v = h / 2 - (x * up[0] + y * up[1] + z * up[2]) * mag - .5;
      const r = clamp(radius / (1 - depth / 4), 1, quick ? 6 : 12);
      if (u < -r || u >= w + r || v < -r || v >= h + r) continue;
      const muted = highlight && p.part !== selected;
      const near = clamp((depth + 1) / 2, 0, 1);
      let gain = .60 + .50 * near, spec = 0;
      // Studio key, broad fill and two highlights in camera space. The
      // direction stored on the part rotates with it, independently of zoom.
      if (p.nx != null) {
        const a = p.nx * right[0] + p.ny * right[1] + p.nz * right[2];
        const b = p.nx * up[0] + p.ny * up[1] + p.nz * up[2];
        const c = p.nx * front[0] + p.ny * front[1] + p.nz * front[2];
        const key = Math.max(0, -.49 * a + .68 * b + .54 * c);
        const side = Math.max(0, .87 * a + .26 * b + .42 * c);
        const reflect = Math.max(0, -.28 * a + .39 * b + .876 * c);
        const m = p.metal ?? 0;
        gain *= .47 + .66 * key + .48 * side + .18 * (p.light ?? 0);
        const peak = reflect ** 8;
        const rim = 1 - Math.min(1, Math.abs(c));
        spec = (20 + 110 * m) * peak * peak * peak + (9 + 75 * m) * side ** 12
          + m * (34 * rim * rim + 32 * Math.max(0, b));
      }
      const red = p.r * gain + spec, green = p.g * gain + spec, blue = p.b * gain + spec;
      const alpha = muted ? 42 : 255;
      // Taper depth at the rim to let neighbouring samples on the same
      // surface share a silhouette. Prioritize a selected part through others.
      const level = depth + (highlight && !muted ? 4 : 0);
      const slope = 1 / (mag * r);
      const firstX = Math.max(0, Math.ceil(u - r)), lastX = Math.min(w - 1, Math.floor(u + r));
      const lastY = Math.min(h - 1, Math.floor(v + r));
      for (let py = Math.max(0, Math.ceil(v - r)); py <= lastY; py++) {
        const dy = py - v;
        for (let px = firstX, j = py * w + firstX; px <= lastX; px++, j++) {
          const dx = px - u, d = dx * dx + dy * dy;
          if (d > r * r) continue;
          const score = level - d * slope;
          if (zBuffer[j] > score) continue;
          zBuffer[j] = score;
          ids[j] = i;
          const offset = j * 4;
          pixels[offset] = red;
          pixels[offset + 1] = green;
          pixels[offset + 2] = blue;
          pixels[offset + 3] = alpha;
        }
      }
    }
    if (!quick) soften(pixels, w, h);
    ctx.putImageData(image, 0, 0);
  }

  function pick(x, y, tolerance) {
    if (pending !== null) {
      view.cancelAnimationFrame(pending);
      draw();
    }
    if (!visible) return;
    // Resolve only actual visible pixels, never the centre of an occluded point.
    const { ids, w, h } = visible;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const sx = w / rect.width, sy = h / rect.height;
    const u = x * sx - .5, v = y * sy - .5;
    let hit = null, best = tolerance ** 2;
    for (let py = Math.max(0, Math.floor(v - tolerance * sy)); py <= Math.min(h - 1, v + tolerance * sy); py++) {
      for (let px = Math.max(0, Math.floor(u - tolerance * sx)); px <= Math.min(w - 1, u + tolerance * sx); px++) {
        const id = ids[py * w + px];
        if (id < 0) continue;
        const d = ((px - u) / sx) ** 2 + ((py - v) / sy) ** 2;
        if (d < best) { hit = rows[id]; best = d; }
      }
    }
    if (hit?.part != null) {
      canvas.dispatchEvent(new CustomEvent('part', { detail: hit.part }));
      canvas.dispatchEvent(new CustomEvent('sample', { detail: [hit.x, hit.y, hit.z] }));
    }
  }

  function orbit(dx, dy) {
    rotate(axes[0], axes[2], dx);
    rotate(axes[1], axes[2], -dy);
    moving();
  }
  function magnify(ratio) {
    zoom = clamp(zoom * ratio, .1, 24);
    moving();
  }
  function fit(reset) {
    if (reset) axes = identity();
    if (rows.length) frame = bounds(rows);
    zoom = 1;
    invalidate();
  }

  on(canvas, 'pointerdown', e => {
    if (e.button !== 0 || pointers.size >= 2) return;
    dragged = pointers.size > 0;
    startX = e.clientX; startY = e.clientY;
    pointers.set(e.pointerId, { x: startX, y: startY });
    canvas.setPointerCapture(e.pointerId);
    canvas.focus({ preventScroll: true });
    canvas.style.cursor = 'grabbing';
  });
  on(canvas, 'pointermove', e => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    if (!dragged && Math.hypot(e.clientX - startX, e.clientY - startY) < 4) return;
    dragged = true;
    const old = pointers.size === 2 ? span(pointers.values()) : 0;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (pointers.size === 2) {
      const next = span(pointers.values());
      if (old && next) magnify(next / old);
    } else {
      const speed = Math.PI / Math.max(1, Math.min(canvas.clientWidth, canvas.clientHeight));
      orbit(dx * speed, dy * speed);
    }
  });
  function release(e) {
    if (!pointers.delete(e.pointerId)) return;
    if (e.type !== 'pointerup') dragged = true;
    if (!pointers.size) canvas.style.cursor = 'grab';
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) on(canvas, type, release);
  on(canvas, 'click', e => {
    if (dragged || pointers.size) return;
    const rect = canvas.getBoundingClientRect();
    pick(e.clientX - rect.left, e.clientY - rect.top, e.pointerType === 'touch' ? 18 : 8);
  });
  on(canvas, 'dblclick', () => { if (!dragged) fit(false); });
  on(canvas, 'wheel', e => {
    e.preventDefault();
    const units = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? canvas.clientHeight : 1;
    magnify(Math.exp(clamp(-e.deltaY * units * .0015, -1, 1)));
  }, { passive: false });
  on(canvas, 'keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const step = Math.PI / (e.shiftKey ? 90 : 24);
    switch (e.key) {
      case 'ArrowLeft': orbit(-step, 0); break;
      case 'ArrowRight': orbit(step, 0); break;
      case 'ArrowUp': orbit(0, -step); break;
      case 'ArrowDown': orbit(0, step); break;
      case '+': case '=': magnify(1.2); break;
      case '-': magnify(1 / 1.2); break;
      case 'f': case 'F': fit(false); break;
      case 'Home': case '0': fit(true); break;
      case 'Enter': pick(canvas.clientWidth / 2, canvas.clientHeight / 2, 12); break;
      default: return;
    }
    e.preventDefault();
    e.stopPropagation();
  });
  const observer = view.ResizeObserver && new view.ResizeObserver(invalidate);
  observer?.observe(canvas);
  on(view, 'resize', invalidate);

  function setData(next) {
    if (events.signal.aborted) return;
    const batch = snapshot(next);
    if (!batch) return;
    rows = batch;
    frame ??= bounds(rows);
    invalidate();
  }
  setData(data);
  return {
    setData,
    angle(turn, tilt) {
      if (events.signal.aborted || !Number.isFinite(turn) || !Number.isFinite(tilt)) return;
      axes = identity();
      orbit((turn % 360) * Math.PI / 180, (tilt % 360) * Math.PI / 180);
    },
    focus(partIdOrNull) {
      if (events.signal.aborted) return;
      selected = partIdOrNull ?? null;
      invalidate();
    },
    destroy() {
      if (events.signal.aborted) return;
      events.abort();
      clearTimeout(settling);
      visible = null;
      buffers.length = 0;
      observer?.disconnect();
      if (pending !== null) view.cancelAnimationFrame(pending);
      for (const id of pointers.keys()) if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
      pointers.clear();
      rows = [];
      canvas.style.touchAction = oldTouch;
      canvas.style.cursor = oldCursor;
      for (const [k, value] of attrs) {
        if (value === null) canvas.removeAttribute(k);
        else canvas.setAttribute(k, value);
      }
    }
  };
}
