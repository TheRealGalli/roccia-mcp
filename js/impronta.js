// Match the seven relative energy levels used by sounds/_measure.py and
// studio/library.py. Only the short descriptor goes in the library index.
const edges = [20,45,70,110,200,500,2000,20000];
const limit = 65536;

// In-place radix-2 FFT. At most two 256 KiB work arrays during an upload.
function transform(real, imag) {
  const n = real.length;
  for (let i=1,j=0; i<n; i++) {
    let bit = n >> 1;
    while (j & bit) { j ^= bit; bit >>= 1; }
    j ^= bit;
    if (i < j) {
      const t = real[i];
      real[i] = real[j];
      real[j] = t;
    }
  }
  for (let width=2; width<=n; width*=2) {
    const half = width >> 1;
    const c = Math.cos(-2*Math.PI/width), s = Math.sin(-2*Math.PI/width);
    for (let i=0; i<n; i+=width) {
      let x = 1, y = 0;
      for (let j=i; j<i+half; j++) {
        const k = j+half;
        const u = x*real[k] - y*imag[k], v = y*real[k] + x*imag[k];
        real[k] = real[j] - u;
        imag[k] = imag[j] - v;
        real[j] += u;
        imag[j] += v;
        const next = x*c - y*s;
        y = y*c + x*s;
        x = next;
      }
    }
  }
}

export function fingerprint(channels, sampleRate, onset, loudest, octave) {
  const [left,right] = channels;
  const length = Math.min(limit,left.length);
  if (length < 64) return {bands:null};
  // Skip silence in long recordings, retaining a little pre-roll.
  const start = Math.max(0, Math.min(left.length-length, onset-2048));
  let n = 64;
  while (n < length) n *= 2;
  const real = new Float32Array(n), imag = new Float32Array(n);
  let mono = 0, power = 0;
  for (let j=0; j<length; j++) {
    const i = start+j;
    real[j] = right ? .5*(left[i]+right[i]) : left[i];
    mono += real[j]**2;
    power += loudest[i]**2;
  }
  // Opposite stereo channels can cancel when folded down.
  const useChannel = mono < .01 * power;
  for (let j=0; j<length; j++) {
    const v = useChannel ? loudest[start+j] : real[j];
    real[j] = v * (.5-.5*Math.cos(2*Math.PI*j/(length-1)));
  }
  transform(real,imag);
  const energies = Array(7).fill(0);
  let total = 0, band = 0;
  for (let i=Math.ceil(edges[0]*n/sampleRate); i<=n/2; i++) {
    const power = real[i]**2 + imag[i]**2;
    total += power;
    while (band < energies.length && i*sampleRate >= edges[band+1]*n) band++;
    if (band < energies.length) energies[band] += power;
  }
  if (!(total > 0)) return {bands:null};
  const bands = energies.map(e => Math.max(-60, Math.round(100*Math.log10(e/total+1e-12))/10));
  if (octave == null) return {bands};
  // A file name alone must not shift a pure tone by an octave. Only
  // accept an alternative with a substantial component in the signal.
  const bin = 440 * 2 ** ((octave-69)/12) * n / sampleRate;
  const radius = Math.max(2,bin*.025);
  let energy = 0;
  for (let k=Math.max(0,Math.ceil(bin-radius)); k<=Math.min(n/2,bin+radius); k++) {
    energy += real[k]**2 + imag[k]**2;
  }
  return {bands, supportsOctave:energy >= .03*total};
}
