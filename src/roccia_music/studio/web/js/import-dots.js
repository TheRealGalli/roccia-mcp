// The same dots settle into the sample envelope. Stages only move the target,
// so even an import completed in a single event loop turn gets one full sweep.
const stages = { lettura: .12, analisi: .32, conversione: .66, salvataggio: .88, pronto: 1 };
const clamp = x => Math.max(0, Math.min(1, x));

export function importDots(canvas) {
  const ctx = canvas.getContext('2d');
  const quiet = window.matchMedia('(prefers-reduced-motion: reduce)');
  let w, h, peaks = [], stage, progress = 0, target = 0, frame = 0, last = 0;
  let destroyed = false;

  function draw() {
    if (!w || !h) return;
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    const cols = Math.max(2, Math.min(64, Math.floor(w / 4)));
    const rows = Math.max(1, Math.min(8, Math.floor((h - 6) / 8)));
    const mid = h / 2;
    for (let i = 0; i < cols; i++) {
      const u = i / (cols - 1);
      // Max pooling keeps a short attack visible on narrow screens.
      let peak = 0;
      for (let k = Math.floor(i * peaks.length / cols); k < (i + 1) * peaks.length / cols; k++) {
        peak = Math.max(peak, peaks[k] || 0);
      }
      const level = Math.round(rows * Math.sqrt(clamp(peak)));
      const t = clamp((progress - .54 * u) / .46);
      const mix = t * t * (3 - 2 * t);
      const shine = 4 * mix * (1 - mix);
      for (let j = -rows; j <= rows; j++) {
        const edge = Math.abs(j) === level;
        const visible = Math.abs(j) <= level;
        if (!visible && mix === 1) continue;
        // A golden-angle spiral gives every particle a stable place in the cloud.
        const n = (j + rows) * cols + i;
        const r = Math.sqrt((n + .5) / ((2 * rows + 1) * cols));
        const angle = n * 2.39996323 + progress * 2;
        const x = w / 2 + Math.cos(angle) * r * w * .31 * (1 - mix) + (u - .5) * (w - 6) * mix;
        const y = mid + (mid - 3) * (Math.sin(angle) * r * (1 - mix) + j / rows * mix);
        const depth = 1 - r * .8;
        ctx.fillStyle = stage === 'errore' ? '#ff6a1a' : t < .5 ? '#f3ede4' : edge ? '#70e8c2' : '#50cbb2';
        ctx.globalAlpha = (.12 + depth * .56) * (1 - mix) + (visible ? (edge ? 1 : .68) * mix : 0);
        ctx.beginPath();
        ctx.arc(x, y, .5 + depth * (1 - mix) + (edge ? 1 : .55) * mix + .48 * shine, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  function resize() {
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    w = canvas.clientWidth;
    h = canvas.clientHeight;
    if (!w || !h) return;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw();
  }
  function animate(now) {
    frame = 0;
    progress = quiet.matches ? target : Math.min(target, progress + Math.min(50, now - last) / 780);
    last = now;
    draw();
    if (progress < target) frame = requestAnimationFrame(animate);
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  return {
    set(next, data) {
      if (destroyed) return;
      stage = next;
      if (stage === 'lettura') { progress = 0; peaks = []; }
      if (data?.length) peaks = data;
      target = stages[stage] ?? 0;
      if (stage === 'errore' || quiet.matches) progress = target;
      if (!frame) {
        last = performance.now();
        draw();
        if (progress < target) frame = requestAnimationFrame(animate);
      }
    },
    destroy() {
      destroyed = true;
      observer.disconnect();
      cancelAnimationFrame(frame);
    },
  };
}
