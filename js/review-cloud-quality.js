// Filter one already projected depth buffer. No project, file or camera access.
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
let scratch, temp, z;

self.onmessage = ({ data }) => {
  finish(data);
  self.postMessage(data.pixels, [data.pixels.buffer]);
};

// Resting pass. Work only on measured coverage. Do not triangulate holes,
// transfer colour between parts, change an ID or touch the camera transform.
function finish({ w, h, ids, depths, pixels, parts, scale, radius }) {
  if (temp?.length !== ids.length) {
    scratch = new Uint8ClampedArray(pixels.length);
    temp = new Float32Array(ids.length);
    z = new Float32Array(ids.length);
  }
  for (let i = 0; i < ids.length; i++) z[i] = ids[i] < 0 ? -Infinity : depths[ids[i]];
  const pitch = clamp(Math.round(radius * .42), 1, 4);
  const reach = 7 * pitch / scale;
  const extent = pitch + 2;

  // Smooth the depth and colour of overlapping samples on the same layer.
  // Stop at discontinuities, including the boundary of the selected part.
  function pass(src, dst, depth, filtered, lines, length, stride, step) {
    for (let line = 0; line < lines; line++) {
      for (let k = 0, j = line * stride; k < length; k++, j += step) {
        if (ids[j] < 0) continue;
        const p = j * 4, d = depth[j], part = parts[ids[j]];
        let r = src[p] * 5, g = src[p + 1] * 5, b = src[p + 2] * 5, sum = d * 5, total = 5;
        for (let direction = -1; direction <= 1; direction += 2) {
          for (let i = 1; i <= extent; i++) {
            const delta = i * direction, n = j + delta * step;
            if (k + delta < 0 || k + delta >= length || ids[n] < 0 ||
                parts[ids[n]] !== part || Math.abs(d - depth[n]) > reach) break;
            const weight = 5 * (extent + 1 - i) / (extent + 1);
            r += weight * src[n * 4];
            g += weight * src[n * 4 + 1];
            b += weight * src[n * 4 + 2];
            sum += weight * depth[n];
            total += weight;
          }
        }
        dst[p] = r / total;
        dst[p + 1] = g / total;
        dst[p + 2] = b / total;
        filtered[j] = sum / total;
      }
    }
  }
  pass(pixels, scratch, z, temp, h, w, w, 1);
  pass(scratch, pixels, temp, z, w, h, 1, w);

  // Approximate contact shadows from neighbouring depth in camera space.
  // Opposite samples cancel the slope of a flat plane. Nearby crevices
  // darken, distant unrelated silhouettes do not.
  const step = pitch * 3, far = step * 3;
  const unit = scale / step;
  function occlusion(a, b) {
    // At a step, one neighbour can be just past the ridge.
    const delta = Math.max(a, b) + Math.max(-1, Math.min(0, a, b)) * .7;
    return delta > .15 && delta < 7 ? Math.min(1, delta - .15, (7 - delta) * .36) : 0;
  }
  function slope(a, b) {
    return (Math.abs(a) < 3 && Math.abs(b) < 3) ? (a - b) * .5 / (1 + (a + b) ** 2) : 0;
  }
  for (let y = 0, j = 0; y < h; y++) {
    for (let x = 0; x < w; x++, j++) {
      if (ids[j] < 0) continue;
      const d = z[j], hasNormal = parts[ids[j]] & 1;
      const l = x >= step ? (z[j - step] - d) * unit : -Infinity;
      const r = x + step < w ? (z[j + step] - d) * unit : -Infinity;
      const u = y >= step ? (z[j - step * w] - d) * unit : -Infinity;
      const v = y + step < h ? (z[j + step * w] - d) * unit : -Infinity;
      let shadow = occlusion(l, r) + occlusion(u, v);
      if (x >= far && y >= far && x + far < w && y + far < h) {
        const a = far * (w + 1), b = far * (w - 1);
        shadow += occlusion((z[j - a] - d) * unit / 4, (z[j + a] - d) * unit / 4)
          + occlusion((z[j - b] - d) * unit / 4, (z[j + b] - d) * unit / 4);
      }
      let gain = 1, spec = 0;
      // Original surface normals take precedence. For unlit clouds only,
      // infer a local slope where both neighbours support the estimate.
      if (!hasNormal) {
        const dx = slope(l, r);
        const dy = slope(v, u);
        const facing = 1 / Math.sqrt(1 + dx * dx + dy * dy);
        const key = Math.max(0, (.68 - .5 * dx + .54 * dy) * facing);
        gain = .72 + .46 * key;
        const light = Math.max(0, (.916 - .27 * dx + .296 * dy) * facing);
        const peak = light ** 8;
        spec = 21 * peak * peak * peak;
      }
      const shade = 1 - .08 * shadow, p = j * 4;
      for (let c = p; c < p + 3; c++) pixels[c] = (pixels[c] * gain + spec) * shade;
    }
  }
}
