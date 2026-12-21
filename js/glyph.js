// Roccia Studio: the drawing surface (contract §6.2). One full-window 2D canvas; glyphs are cached sprites, so a
// frame of a few thousand lit points stays cheap. Frozen: change it only through the architect.

import { TOKENS } from './store.js';

export function glyphForVel(vel) {
  if (!(vel > 0)) return '';
  return vel >= 0.9 ? '●' : vel >= 0.6 ? '•' : '·';
}

const FONT_SIZE_STEP = 0.5; // sprite sizes are rounded to this, so the cache stays small

export function createGlyphs(canvas, { transparent = false } = {}) {
  const ctx = canvas.getContext('2d', { alpha: transparent });
  const sprites = new Map();
  let dpr = 1;

  const G = {
    canvas,
    ctx,
    w: 0,
    h: 0,
    get dpr() {
      return dpr;
    },

    resize() {
      dpr = Math.max(1, Math.min(transparent ? 1.5 : 3, (typeof window !== 'undefined' && window.devicePixelRatio) || 1));
      const r = canvas.getBoundingClientRect();
      G.w = Math.max(1, Math.round(r.width));
      G.h = Math.max(1, Math.round(r.height));
      const bw = Math.round(G.w * dpr);
      const bh = Math.round(G.h * dpr);
      if (canvas.width !== bw || canvas.height !== bh) {
        canvas.width = bw;
        canvas.height = bh;
        sprites.clear();
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    },

    clear(color = TOKENS.nero) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.fillStyle = color;
      if (transparent) ctx.clearRect(0, 0, canvas.width, canvas.height);
      else ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    },

    /** A single character centered on (x, y), from a cached sprite. */
    glyph(x, y, ch, color = TOKENS.testo, size = 14, alpha = 1) {
      if (!ch || alpha <= 0) return;
      const s = sprite(ch, color, size);
      ctx.globalAlpha = alpha;
      ctx.drawImage(s.img, x - s.cx, y - s.cy, s.w, s.h);
      ctx.globalAlpha = 1;
    },

    /** The sign: ● accent, • normal, · ghost. */
    hit(x, y, vel, color, size = 14, alpha = 1) {
      if (size < 4 && vel > 0) {
        ctx.fillStyle = color;
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(.45, Math.min(size*.78,1.8)*Math.sqrt(vel)), 0, Math.PI*2);
        ctx.fill();
        ctx.globalAlpha = 1;
        return;
      }
      const ch = glyphForVel(vel);
      if (ch) G.glyph(x, y, ch, color, size, alpha);
    },

    /** Text. opts: color, size, font ('mono'|'sans'|'title'), align, baseline, alpha, spacing (px), outline (bool). */
    text(x, y, str, opts = {}) {
      if (str == null || str === '') return 0;
      const {
        color = TOKENS.testo, size = 12, font = 'mono', align = 'left', baseline = 'middle',
        alpha = 1, spacing = 0, outline = false, weight = '',
      } = opts;
      ctx.globalAlpha = alpha;
      ctx.font = `${weight ? weight + ' ' : ''}${size}px ${TOKENS.font[font] || font}`;
      ctx.textAlign = align;
      ctx.textBaseline = baseline;
      if ('letterSpacing' in ctx) ctx.letterSpacing = `${spacing}px`;
      let w;
      if (outline) {
        ctx.strokeStyle = color;
        ctx.lineWidth = typeof outline === 'number' ? outline : 1;
        ctx.strokeText(String(str), x, y);
      } else {
        ctx.fillStyle = color;
        ctx.fillText(String(str), x, y);
      }
      w = ctx.measureText(String(str)).width;
      if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
      ctx.globalAlpha = 1;
      return w;
    },

    measure(str, size = 12, font = 'mono', spacing = 0) {
      ctx.font = `${size}px ${TOKENS.font[font] || font}`;
      if ('letterSpacing' in ctx) ctx.letterSpacing = `${spacing}px`;
      const w = ctx.measureText(String(str)).width;
      if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
      return w;
    },

    line(x1, y1, x2, y2, color = TOKENS.grigio3, alpha = 1, width = 1) {
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    },

    rect(x, y, w, h, color = TOKENS.grigio4, alpha = 1) {
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.fillRect(x, y, w, h);
      ctx.globalAlpha = 1;
    },

    ring(x, y, r, color = TOKENS.grigio3, alpha = 1, width = 1) {
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.arc(x, y, Math.max(0, r), 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    },
  };

  function sprite(ch, color, size) {
    const sz = Math.max(4, Math.round(size / FONT_SIZE_STEP) * FONT_SIZE_STEP);
    const key = `${ch}|${color}|${sz}`;
    let s = sprites.get(key);
    if (s) return s;
    const pad = Math.ceil(sz * 0.25);
    const w = Math.ceil(sz * 1.1) + pad * 2;
    const h = Math.ceil(sz * 1.3) + pad * 2;
    const c = document.createElement('canvas');
    c.width = Math.ceil(w * dpr);
    c.height = Math.ceil(h * dpr);
    const g = c.getContext('2d');
    g.scale(dpr, dpr);
    g.font = `${sz}px ${TOKENS.font.mono}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = color;
    g.fillText(ch, w / 2, h / 2);
    s = { img: c, w, h, cx: w / 2, cy: h / 2 };
    if (sprites.size > 4000) sprites.clear();
    sprites.set(key, s);
    return s;
  }

  if (!transparent && typeof document !== 'undefined' && document.fonts && document.fonts.addEventListener) {
    document.fonts.addEventListener('loadingdone', () => sprites.clear());
  }

  return G;
}

export default createGlyphs;
