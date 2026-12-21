// One transport for all six 8-bar arrangements. Only decode on user interaction.
export const duration = 20;
export function createPlayer(notify) {
  let ctx, analyser, bins, embedded, current, epoch, pending, sequence = 0, offset = 0, wanted = false;
  const buffers = new Map();
  async function audioBytes(file) {
    // The standalone portal has a strict connect-src 'none', even for data URLs.
    embedded ??= JSON.parse(document.getElementById('demo-audio')?.textContent || 'null');
    if (embedded) {
      const encoded=embedded[file].split(',')[1];
      const raw=atob(encoded), bytes=new Uint8Array(raw.length);
      for (let i=0;i<raw.length;i++) bytes[i]=raw.charCodeAt(i);
      return bytes.buffer;
    }
    const response=await fetch('demo/' + file);
    if (!response.ok) throw Error(file);
    return response.arrayBuffer();
  }
  function load(index) {
    if (!buffers.has(index)) {
      const file = 'cenere-' + (index + 1) + '.mp3';
      buffers.set(index, audioBytes(file).then(bytes => ctx.decodeAudioData(bytes)).catch(error => {
        buffers.delete(index);
        throw error;
      }));
    }
    return buffers.get(index);
  }
  function position() {
    return epoch == null ? offset : (ctx.currentTime - epoch) % duration;
  }
  function fade(out, seconds) {
    if (!out) return;
    const now = ctx.currentTime;
    const gain = out.level.gain;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(gain.value, now);
    gain.linearRampToValueAtTime(0, now + seconds);
    out.track.stop(now + seconds + .01);
  }
  function pause(error = false) {
    ++sequence;
    clearTimeout(pending);
    offset = position();
    epoch = null;
    wanted = false;
    fade(current,.055);
    current = null;
    notify(error ? 'error' : 'paused');
  }
  async function play(index, scrolling = false) {
    if (scrolling && !wanted) return;
    const id = ++sequence;
    clearTimeout(pending);
    wanted = true;
    if (scrolling) {
      fade(current,.065);
      current = null;
      notify('gap');
      pending = setTimeout(() => play(index), 305);
      return;
    }
    notify('loading');
    try {
      if (!ctx) {
        ctx = new AudioContext();
        analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        bins = new Float32Array(analyser.fftSize);
        analyser.connect(ctx.destination);
      }
      const [,buffer] = await Promise.all([ctx.resume(),load(index)]);
      if (sequence !== id) return;
      const track = ctx.createBufferSource(), level = ctx.createGain(), now = ctx.currentTime;
      epoch ??= now - offset;
      track.buffer = buffer;
      track.loop = true;
      track.loopEnd = duration;
      track.connect(level).connect(analyser);
      level.gain.setValueAtTime(0,now);
      level.gain.linearRampToValueAtTime(1,now+.06);
      track.start(now,(now - epoch) % duration);
      fade(current,.06);
      current = {track,level};
      notify('playing');
      // Warm just the neighbour ahead, including on mobile connections.
      if (index < 5 && !globalThis.navigator?.connection?.saveData) load(index+1).catch(()=>{});
    } catch {
      if (id === sequence) pause(true);
    }
  }
  return {
    play, pause, position,
    get active() { return wanted; },
    energy() {
      if (!current) return 0;
      analyser.getFloatTimeDomainData(bins);
      let sum = 0;
      for (let i=0; i<bins.length; i++) sum += bins[i]*bins[i];
      return Math.min(1, 4 * Math.sqrt(sum/bins.length));
    },
    close() { pause(); ctx?.close(); buffers.clear(); }
  };
}
