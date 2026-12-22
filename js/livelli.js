// Stereo, post-fader, before the shared effects and master. Same K weighting
// as measure/filters.py. Four 100 ms blocks, no integrated loudness gate.
export class Momentary {
  constructor(rate, count) {
    this.size = Math.round(rate / 10);
    this.used = this.block = 0;
    this.count = count;
    this.energy = new Float64Array(count * 4);
    this.delay = new Float64Array(count * 8);
    const k = Math.tan(Math.PI * 1681.974450955533 / rate);
    const q = k / .7071752369554196, h = 10 ** (3.999843853973347 / 20), b = h ** .4996667741545416;
    const d = 1 + q + k*k;
    this.b0 = (h + b*q + k*k)/d;
    this.b1 = 2*(k*k - h)/d;
    this.b2 = (h - b*q + k*k)/d;
    this.a1 = 2*(k*k - 1)/d;
    this.a2 = (1 - q + k*k)/d;
    const r = Math.tan(Math.PI * 38.13547087602444 / rate), t = r / .5003270373238773;
    this.c1 = 2*(r*r - 1)/(1 + t + r*r);
    this.c2 = (1 - t + r*r)/(1 + t + r*r);
  }
  push(inputs, frames) {
    const {size, count, energy, delay, b0,b1,b2,a1,a2,c1,c2} = this;
    let result;
    for (let begin = 0; begin < frames;) {
      const end = Math.min(frames, begin + size - this.used);
      for (let i = 0; i < count; i++) {
        const input = inputs[i];
        let power = 0;
        for (let ch = 0; ch < 2; ch++) {
          const x = input[ch], j = 8*i + 4*ch;
          let u=delay[j], v=delay[j+1], w=delay[j+2], z=delay[j+3];
          if (!x && Math.max(Math.abs(u),Math.abs(v),Math.abs(w),Math.abs(z))<1e-15) continue;
          for (let n = begin; n < end; n++) {
            const sample = x ? x[n] : 0;
            const y = b0*sample + u;
            u = b1*sample - a1*y + v;
            v = b2*sample - a2*y;
            const out = y + w;
            w = -2*y - c1*out + z;
            z = y - c2*out;
            power += out*out;
          }
          delay[j]=u; delay[j+1]=v; delay[j+2]=w; delay[j+3]=z;
        }
        energy[this.block*count+i] += power;
      }
      this.used += end - begin;
      begin = end;
      if (this.used === size) {
        this.used = 0;
        this.block = (this.block + 1) % 4;
        result = new Float32Array(count);
        for (let i = 0; i < count; i++) {
          const sum = energy[i]+energy[count+i]+energy[2*count+i]+energy[3*count+i];
          result[i] = -.691 + 10*Math.log10(sum/(4*size));
          energy[this.block*count+i] = 0;
        }
      }
    }
    return result;
  }
}

// Use this module unchanged in the audio thread. Its own URL is same-origin
// on the portal and already embedded in the offline HTML import map.
if (typeof registerProcessor === 'function') {
  registerProcessor('roccia-lufs', class extends AudioWorkletProcessor {
    constructor(options) {
      super();
      const activate = active => {
        this.meter = active ? new Momentary(sampleRate, options.numberOfInputs) : null;
      };
      activate(options.processorOptions.active);
      this.port.onmessage = ({data}) => {
        if (data === 'stop') this.stopped = true;
        else activate(data);
      };
    }
    process(inputs) {
      if (this.stopped) return false;
      if (!this.meter) return true;
      let frames=128;
      for (let i=0;i<inputs.length;i++) {
        if (inputs[i].length) { frames=inputs[i][0].length; break; }
      }
      const values = this.meter.push(inputs, frames);
      if (values) this.port.postMessage(values);
      return true;
    }
  });
}

// One observer for the entire panel. No routing changes to the audible signal.
const modules = new WeakMap();
export function monitor(ctx, outputs, active = true) {
  if (!ctx?.audioWorklet || !outputs.length || !outputs.some(Boolean)) return null;
  if (!modules.has(ctx)) {
    const loading = Promise.resolve().then(() => ctx.audioWorklet.addModule(import.meta.url));
    modules.set(ctx, loading);
    // A transient load failure must not poison this AudioContext until reload.
    loading.catch(() => modules.delete(ctx));
  }
  let node, closed = false;
  let lastReport = ctx.currentTime;
  const tap = { values: null,
    // At 10 reports/s a whole second without a message is a stalled observer.
    // Use audio time so suspending the context doesn't trigger retries.
    get stale() { return closed || (active && ctx.currentTime - lastReport > 1); },
    setActive(enabled) {
      if (closed || active === enabled) return;
      active = enabled;
      lastReport = ctx.currentTime;
      tap.values = null;
      node?.port.postMessage(active);
    },
    close() {
      closed = true;
      if (!node) return;
      for (const out of outputs) {
        try { out?.disconnect(node); } catch { /* track already detached */ }
      }
      node.onprocessorerror = node.port.onmessage = null;
      node.port.postMessage('stop');
      node.disconnect();
      node = null;
    }
  };
  modules.get(ctx).then(() => {
    if (closed) return;
    node = new AudioWorkletNode(ctx, 'roccia-lufs', {
      processorOptions:{active}, numberOfInputs: outputs.length, numberOfOutputs:0, channelCountMode:'max',
    });
    node.port.onmessage = e => {
      if (!active) return;
      lastReport = ctx.currentTime;
      tap.values = e.data;
    };
    node.onprocessorerror = () => { tap.values = null; tap.close(); };
    outputs.forEach((out,i) => out?.connect(node,0,i));
    // This sink has no outputs. It can only read samples.
  }).catch(() => tap.close());
  return tap;
}

export const thresholds = [-54,-45,-39,-33,-27,-21,-15,-12,-9,-6];
export function reading(lufs) {
  if (lufs == null || Number.isNaN(lufs)) return '—';
  return lufs < -80 ? '−∞' : lufs.toFixed(1).replace('.',',').replace('-','−');
}
