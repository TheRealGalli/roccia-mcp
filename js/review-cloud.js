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
    rows[i] = { x: p.x, y: p.y, z: p.z, part: p.part, color, u: 0, v: 0, depth: 0, next: -1 };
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

export function cloud(canvas, data) {
  const ctx = canvas.getContext('2d');
  const view = canvas.ownerDocument.defaultView;
  const events = new AbortController();
  const pointers = new Map();
  const bins = new Int32Array(1024);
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

  function draw() {
    pending = null;
    const { width, height } = canvas.getBoundingClientRect();
    if (!frame || !width || !height) return;
    const ratio = Math.min(2, view.devicePixelRatio || 1);
    const w = Math.round(width * ratio), h = Math.round(height * ratio);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const dim = Math.min(width, height);
    const scale = dim * .41 * zoom;
    const size = clamp(dim / Math.sqrt(rows.length) * .68, 1.15, 4) * Math.sqrt(zoom);
    const [right, up, front] = axes;
    const highlight = selected != null && rows.some(p => p.part === selected);
    // Depth bins avoid sorting or allocating new point arrays on every drag.
    bins.fill(-1);
    for (let i = 0; i < rows.length; i++) {
      const p = rows[i];
      const x = (p.x - frame.x) / frame.radius;
      const y = (p.y - frame.y) / frame.radius;
      const z = (p.z - frame.z) / frame.radius;
      const depth = x * front[0] + y * front[1] + z * front[2];
      p.depth = depth;
      p.next = -1;
      if (!(depth < 3.95)) { p.u = p.v = NaN; continue; }
      const magnification = scale / (1 - depth / 4);
      p.u = width / 2 + (x * right[0] + y * right[1] + z * right[2]) * magnification;
      p.v = height / 2 - (x * up[0] + y * up[1] + z * up[2]) * magnification;
      if (p.u < -size || p.u > width + size || p.v < -size || p.v > height + size) continue;
      const bucket = Math.floor(clamp((depth + 1) / 2, 0, 1) * (bins.length - 1));
      p.next = bins[bucket];
      bins[bucket] = i;
    }
    for (const first of bins) {
      for (let i = first; i !== -1; i = rows[i].next) {
        const p = rows[i], near = clamp((p.depth + 1) / 2, 0, 1);
        const muted = highlight && p.part !== selected;
        const side = size * (.75 + .5 * near) * (highlight && !muted ? 1.3 : 1);
        ctx.globalAlpha = (.42 + .58 * near) * (muted ? .14 : 1);
        ctx.fillStyle = p.color;
        ctx.fillRect(p.u - side / 2, p.v - side / 2, side, side);
      }
    }
    ctx.globalAlpha = 1;
  }

  function pick(x, y, tolerance) {
    if (pending !== null) {
      view.cancelAnimationFrame(pending);
      draw();
    }
    let hit = null, best = tolerance ** 2;
    for (const p of rows) {
      // Subpixel ties after a half turn must favor the visible surface.
      const d = Math.round(((p.u - x) ** 2 + (p.v - y) ** 2) * 16) / 16;
      if (d < best || (d === best && (!hit || p.depth > hit.depth))) {
        hit = p;
        best = d;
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
    invalidate();
  }
  function magnify(ratio) {
    zoom = clamp(zoom * ratio, .1, 24);
    invalidate();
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
