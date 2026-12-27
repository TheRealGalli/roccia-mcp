import { columns } from './idea-testo.js';

const DX = 5;
const DY = 4;
const RED = '#FF626B';
const REST = '#3A3631';

function fit(canvas) {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  const d = Math.min(2, window.devicePixelRatio || 1);
  if (!w || !h) return null;
  if (canvas.width !== Math.round(w * d) || canvas.height !== Math.round(h * d)) {
    canvas.width = Math.round(w * d);
    canvas.height = Math.round(h * d);
  }
  const g = canvas.getContext('2d');
  g.setTransform(d, 0, 0, d, 0, 0);
  g.clearRect(0, 0, w, h);
  return { g, w, h };
}

export function drawVoice(canvas, { peaks, head = 0, hop, span, at = null }) {
  const box = fit(canvas);
  if (!box) return;
  const { g, w, h } = box;
  const count = Math.floor(w / DX);
  const left = (w - (count - 1) * DX) / 2;
  const middle = h / 2;
  const top = Math.floor((middle - 6) / DY);
  const levels = peaks ? columns(peaks, head, hop, span, count) : new Float32Array(count);
  const x = (seconds) => left + seconds / span * count * DX - DX / 2;
  const paths = new Map();
  const dot = (ink, alpha, cx, cy, r) => {
    const key = `${ink}/${alpha}`;
    let path = paths.get(key);
    if (!path) paths.set(key, path = { ink, alpha, d: new Path2D() });
    path.d.moveTo(cx + r, cy);
    path.d.arc(cx, cy, r, 0, Math.PI * 2);
  };
  const written = Math.ceil(head * hop / span * count);
  for (let i = 0; i < count; i++) {
    const cx = left + i * DX;
    const n = Math.round(Math.sqrt(levels[i]) * top);
    if (!n) { dot(i < written ? '#8F887F' : REST, 1, cx, middle, .8); continue; }
    for (let j = -n; j <= n; j++) dot(RED, .95, cx, middle + j * DY, 1.17);
  }
  for (const { ink, alpha, d } of paths.values()) { g.globalAlpha = alpha; g.fillStyle = ink; g.fill(d); }
  g.globalAlpha = 1;
  if (at != null) {
    g.fillStyle = '#FFF3C4';
    g.fillRect(Math.round(x(at)), 0, 1, h);
  }
}

/** A ring of dots around the red button: more dots, more voice. */
export function drawLevel(canvas, level) {
  const box = fit(canvas);
  if (!box) return;
  const { g, w, h } = box;
  const total = 40;
  const lit = Math.round(Math.min(1, level) * total / 2);
  for (let i = 0; i < total; i++) {
    const a = Math.PI / 2 + (i + .5) / total * Math.PI * 2;
    const from = Math.min(i, total - 1 - i);
    const on = from < lit;
    g.fillStyle = on ? (level > .97 ? '#FFF3C4' : '#FF626B') : REST;
    g.beginPath();
    g.arc(w / 2 + Math.cos(a) * (w / 2 - 4), h / 2 + Math.sin(a) * (h / 2 - 4), on ? 2 : 1.3, 0, Math.PI * 2);
    g.fill();
  }
}
