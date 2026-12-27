// The voice drawn with the dots of Tela: columns from left to right, one colour per kind once it has been understood.
import { KINDS, columns } from './idea-testo.js';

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

/** `sweep` 0..1 is the listening light, `at` the playhead in seconds. */
export function drawVoice(canvas, { peaks, head = 0, hop, span, segments, notes, bar, at = null, sweep = null, live = false }) {
  const box = fit(canvas);
  if (!box) return;
  const { g, w, h } = box;
  const count = Math.floor(w / DX);
  const left = (w - (count - 1) * DX) / 2;
  const foot = segments ? 22 : 0;
  const middle = (h - foot) / 2;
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
  const kinds = new Array(count).fill(null);
  for (const s of segments || []) {
    const from = Math.max(0, Math.floor(s.start_s / span * count));
    const to = Math.min(count, Math.ceil(s.end_s / span * count));
    for (let i = from; i < to; i++) kinds[i] = s.kind;
  }
  const written = Math.ceil(head * hop / span * count);
  for (let i = 0; i < count; i++) {
    const cx = left + i * DX;
    const n = Math.round(Math.sqrt(levels[i]) * top);
    if (!n) { dot(i < written ? '#8F887F' : REST, 1, cx, middle, .8); continue; }
    let ink = segments ? KINDS[kinds[i]]?.ink || '#8F887F' : RED;
    // The sung notes are drawn on top, so the voice behind them steps back.
    let alpha = segments ? (kinds[i] ? (kinds[i] === 'melody' && notes?.length ? .38 : .9) : .3) : .95;
    if (sweep != null) {
      const near = Math.abs(i / count - sweep);
      alpha = near < .05 ? 1 : .42;
      if (near < .05) ink = '#FFF3C4';
    }
    for (let j = -n; j <= n; j++) dot(ink, alpha, cx, middle + j * DY, 1.17);
  }
  for (const { ink, alpha, d } of paths.values()) { g.globalAlpha = alpha; g.fillStyle = ink; g.fill(d); }
  g.globalAlpha = 1;
  if (notes?.length) {
    const low = Math.min(...notes.map((n) => n.midi));
    const range = Math.max(7, Math.max(...notes.map((n) => n.midi)) - low);
    g.fillStyle = '#BFE2FB';
    for (const n of notes) {
      const y = middle + top * DY * .8 - (n.midi - low) / range * top * DY * 1.6;
      const from = x(n.from);
      g.fillRect(from, y - 1.5, Math.max(3, x(n.to) - from - 2), 3);
    }
  }
  if (bar?.length > 0 && bar.length / span * w > 9) {
    g.fillStyle = '#8F887F';
    for (let t = bar.first; t < head * hop; t += bar.length) if (t >= 0) g.fillRect(Math.round(x(t)), h - foot - 5, 1, 5);
  }
  if (segments) {
    g.font = `11px ${getComputedStyle(canvas).getPropertyValue('--mono') || 'monospace'}`;
    g.textBaseline = 'alphabetic';
    let edge = -Infinity;
    for (const s of segments) {
      const kind = KINDS[s.kind] || KINDS.unclear;
      const from = x(s.start_s);
      g.fillStyle = kind.ink;
      g.fillRect(from, h - foot + 1, Math.max(2, x(s.end_s) - from - 3), 1);
      const text = kind.label.toUpperCase();
      if (from >= edge && from + g.measureText(text).width < w) {
        g.fillText(text, from, h - 5);
        edge = from + g.measureText(text).width + 10;
      }
    }
  }
  if (at != null) {
    g.fillStyle = '#FFF3C4';
    g.fillRect(Math.round(x(at)), 0, live ? 1 : 1.5, h - foot);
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
