// One transport for all six 8-bar arrangements. Only decode on user interaction.
export const duration = 20;
// Pull a short piece of the outgoing groove backwards and release it.
// Resample only this grain, leaving both loop clocks untouched.
export function scratchGrain(input, output, start, direction) {
  const count=output.length, n=input.length;
  for (let i=0;i<count;i++) {
    const t=i/count;
    const pos=start+direction*count*(2.5*t*t-2.15*t);
    const x=(pos%n+n)%n, j=Math.floor(x);
    const sample=input[j]+(input[(j+1)%n]-input[j])*(x-j);
    output[i]=sample*Math.sin(Math.PI*t)**2;
  }
}

export function createPlayer(notify) {
  let ctx, analyser, bins, embedded, current, epoch, pending, sequence = 0, offset = 0, wanted = false;
  const buffers = new Map();
  let grain;
  function scratch(buffer, at, direction) {
    if (!buffer.getChannelData) return;
    const rate=buffer.sampleRate;
    const audio=ctx.createBuffer(1,Math.round(.22*rate),rate);
    scratchGrain(buffer.getChannelData(0),audio.getChannelData(0),at*rate,direction);
    const track=ctx.createBufferSource(), level=ctx.createGain(), filter=ctx.createBiquadFilter();
    track.buffer=audio;
    filter.type='bandpass';
    filter.frequency.value=1650;
    filter.Q.value=.55;
    level.gain.value=.29;
    track.connect(filter).connect(level).connect(analyser);
    grain={track,level};
    track.onended=()=>{if(grain?.track===track) grain=null;};
    track.start();
  }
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
    fade(grain,.02);
    grain=null;
    current = null;
    notify(error ? 'error' : 'paused');
  }
  async function play(index, scrolling = false) {
    if (scrolling && !wanted) return;
    const id = ++sequence;
    clearTimeout(pending);
    wanted = true;
    if (scrolling && current) {
      // Coalesce a fast fling into one destination without ever muting the old track.
      const wait=current.readyAt-ctx.currentTime;
      if (wait>0) {
        pending=setTimeout(()=>play(index,true),Math.ceil(wait*1000));
        return;
      }
    }
    if (!current) notify('loading');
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
      const blend=scrolling && current && current.index!==index;
      const seconds=blend ? .34 : .06;
      if (blend) scratch(current.track.buffer,position(),Math.sign(index-current.index));
      track.buffer = buffer;
      track.loop = true;
      track.loopEnd = duration;
      track.connect(level).connect(analyser);
      level.gain.setValueAtTime(0,now);
      level.gain.linearRampToValueAtTime(1,now+seconds);
      track.start(now,(now - epoch) % duration);
      fade(current,seconds);
      current = {track,level,index,readyAt:now+(blend ? .43 : .06)};
      notify('playing');
      if (!globalThis.navigator?.connection?.saveData) {
        for (const i of [index-1,index+1]) if(i>=0 && i<6) load(i).catch(()=>{});
      }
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
