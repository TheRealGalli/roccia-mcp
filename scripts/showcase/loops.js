// The four arrangements share a 96-bar clock. Neither UI frames nor decoder
// completion times advance it. The files are gapless stereo at 32 kHz.
const rate = 32000;
const frames = Math.round(96 * 240 / 136 * rate);
export const duration = frames / rate;
const span = 5, overlap = .008;
const wrap = seconds => (seconds % duration + duration) % duration;

// Keep four complete songs in ~83 MiB rather than ~248 MiB of float32 at
// 48 kHz. Only two short overlapping windows per voice need Web Audio buffers.
function pack(buffer) {
  const count = Math.round(duration * buffer.sampleRate);
  if (buffer.length < count - 2 || buffer.length > count + .13 * buffer.sampleRate)
    throw Error('Lunghezza audio non valida');
  const channels = [];
  for (let c=0; c<buffer.numberOfChannels; c++) {
    const input=buffer.getChannelData(c), pcm=new Int16Array(count);
    for(let i=0; i<Math.min(count,input.length); i++)
      pcm[i]=Math.round(Math.max(-1,Math.min(1,input[i]))*32767);
    channels.push(pcm);
  }
  return {channels, sampleRate:buffer.sampleRate};
}

function windowAt(ctx, {channels,sampleRate}, offset) {
  const size=Math.round((span+overlap)*sampleRate);
  const buffer=ctx.createBuffer(channels.length,size,sampleRate);
  const first=Math.round(offset*sampleRate) % channels[0].length;
  channels.forEach((pcm,c)=>{
    const dest=buffer.getChannelData(c);
    // A window can straddle the song boundary. No timer or new play at wrap.
    for(let i=0,j=first;i<size;i++) {
      dest[i]=pcm[j]/32767;
      if(++j===pcm.length) j=0;
    }
  });
  return buffer;
}

export function createPlayer(notify) {
  let ctx, decoder, analyser, bins, waveform, embedded, current, epoch, offset=0;
  let wanted=false, closed=false, sequence=0, decodeQueue=Promise.resolve();
  let inside=false, manualPause=false, blocked=false, requested=-1;
  let warmTimer, wake, coastEnd=0;
  const songs = new Map(), controller=new AbortController();

  async function audioBytes(file) {
    // The single-file build has connect-src 'none', even for data URLs.
    if (embedded===undefined)
      embedded=JSON.parse(document.getElementById('demo-audio')?.textContent || 'null');
    if (embedded) {
      const raw=atob(embedded[file].split(',')[1]), bytes=new Uint8Array(raw.length);
      for (let i=0;i<raw.length;i++) bytes[i]=raw.charCodeAt(i);
      return bytes.buffer;
    }
    const response=await fetch('demo/'+file,{signal:controller.signal});
    if(!response.ok) throw Error(file);
    return response.arrayBuffer();
  }

  function load(index) {
    if(!songs.has(index)) {
      const file='supercastle-'+(index+1)+'.mp3';
      const loading=audioBytes(file).then(bytes=>{
        // Decode one file at a time even if a gesture crosses several slides.
        const task=decodeQueue.then(async ()=>{
          if(closed || !wanted) throw Error('Playback cancelled');
          return pack(await decoder.decodeAudioData(bytes));
        });
        decodeQueue=task.catch(()=>{});
        return task;
      }).catch(error=>{songs.delete(index);throw error;});
      songs.set(index,loading);
    }
    return songs.get(index);
  }

  async function warm(id, index) {
    if(globalThis.navigator?.connection?.saveData) return;
    for(const i of [index+1,index-1,0,1,2,3]) {
      if(id!==sequence) return;
      if(i>=0 && i<4 && !songs.has(i)) await load(i).catch(()=>{});
    }
  }

  function position() {
    if(epoch!=null) return wrap(Math.max(0,ctx.currentTime-epoch)+offset);
    return coastEnd ? wrap(offset-Math.max(0,coastEnd-ctx.currentTime)) : offset;
  }

  function start(index, song, seek=false) {
    // Schedule both sides of a transition at precisely the same audio time.
    const when=ctx.currentTime+.028;
    const blend=seek ? .023 : current ? .105 : .055;
    if(epoch==null || seek) {
      // If the visitor immediately scrolls back during the exit fade,
      // line both voices up on the same samples instead of doubling a beat.
      if(coastEnd>when) offset=wrap(offset-(coastEnd-when));
      coastEnd=0;
      epoch=when;
    }
    const first=wrap(when-epoch+offset);
    const level=ctx.createGain(), sources=new Set();
    level.gain.setValueAtTime(0,when);
    level.gain.linearRampToValueAtTime(1,when+blend);
    level.connect(analyser);
    let stopped=false;
    function schedule(n) {
      const at=when+n*span;
      const track=ctx.createBufferSource(), edge=ctx.createGain();
      track.buffer=windowAt(ctx,song,wrap(first+n*span));
      track.connect(edge).connect(level);
      if (n) {
        edge.gain.setValueAtTime(0,at);
        edge.gain.linearRampToValueAtTime(1,at+overlap);
      }
      edge.gain.setValueAtTime(1,at+span);
      edge.gain.linearRampToValueAtTime(0,at+span+overlap);
      sources.add(track);
      track.onended=()=>{
        sources.delete(track);
        track.disconnect();edge.disconnect();
        if (!stopped && !closed) schedule(n+2);
        else if (!sources.size) level.disconnect();
      };
      // If the main thread slept for a whole window, skip stale audio.
      track.start(at, Math.max(0,ctx.currentTime-at));
    }
    function stop(at, seconds) {
      stopped=true;
      const gain=level.gain;
      const held=Math.max(0,Math.min(1,(at-when)/blend));
      gain.cancelScheduledValues(at);
      gain.setValueAtTime(held,at);
      gain.linearRampToValueAtTime(0,at+seconds);
      for(const src of sources) src.stop(at+seconds+.005);
    }
    schedule(0);schedule(1);
    current?.stop(when,blend);
    current={index,song,stop};
  }

  function halt(state, fade=.028) {
    ++sequence;
    clearTimeout(warmTimer);
    const coast=current && fade>.03 ? fade : 0;
    offset=wrap(position()+coast);
    coastEnd=coast ? ctx.currentTime+coast : 0;
    epoch=null;
    wanted=false;
    blocked=state==='blocked';
    current?.stop(ctx.currentTime,fade);
    current=null;
    notify(state);
  }

  function pause() {
    manualPause=true;
    halt('paused');
  }

  // Safari needs resume() inside the trusted input handler. Neither an
  // analyser nor a download is needed just to unlock the audio context.
  function activate(gesture) {
    if(!ctx) ctx=new AudioContext();
    if(ctx.state==='running') return Promise.resolve(true);
    if(wake && !gesture) return wake;
    // A denied autoplay can leave resume() pending indefinitely. Settle
    // promptly and let a later tap retry synchronously on the same context.
    let timer;
    const pending=Promise.resolve(ctx.resume())
      .then(()=>!ctx.state || ctx.state==='running',()=>false);
    const timeout=new Promise(resolve=>{
      timer=setTimeout(()=>resolve(ctx.state==='running'),gesture ? 900 : 330);
    });
    const attempt=Promise.race([pending,timeout]).finally(()=>{
      clearTimeout(timer);
      if(wake===attempt) wake=null;
    });
    wake=attempt;
    return attempt;
  }

  function unlock() {
    if(closed || manualPause) return;
    if(inside && (blocked || (wanted && ctx?.state!=='running')))
      return request(requested,true);
    if(ctx?.state==='running' || wanted) return;
    try { return activate(true); } catch { return false; }
  }

  function valid(index) {
    return Number.isInteger(index) && index>=0 && index<4;
  }

  async function request(index,gesture) {
    if(closed || !valid(index)) return;
    requested=index;
    const id=++sequence;
    clearTimeout(warmTimer);
    wanted=true;
    blocked=false;
    if(!current || current.index!==index) notify('loading');
    try {
      const ready=await activate(gesture);
      if(sequence!==id) return;
      if(!ready) return halt('blocked');
      if(!analyser) {
        decoder=globalThis.OfflineAudioContext ? new OfflineAudioContext(2,1,rate) : ctx;
        analyser=ctx.createAnalyser();
        analyser.fftSize=1024;
        analyser.smoothingTimeConstant=.48;
        bins=new Float32Array(analyser.frequencyBinCount);
        waveform=new Float32Array(analyser.fftSize);
        analyser.connect(ctx.destination);
      }
      const song=await load(index);
      if(sequence!==id) return;
      if(current?.index!==index) start(index,song);
      notify('playing');
      // Don't start another ~3 MB transfer if this was a quick pass by.
      warmTimer=setTimeout(()=>warm(id,index),450);
    } catch (error) {
      if(id===sequence) halt(error?.name==='NotAllowedError' ? 'blocked' : 'error');
    }
  }

  function play(index,scrolling=false) {
    if(scrolling) {
      if(!wanted) return;
    } else manualPause=false;
    return request(index,!scrolling);
  }

  function enter(index) {
    if(closed || !valid(index)) return;
    inside=true;
    if(wanted && requested===index) return;
    requested=index;
    if(manualPause || blocked) return;
    return request(index,false);
  }

  function leave() {
    if(closed || (!inside && !wanted)) return;
    inside=false;
    halt('paused',.18);
  }

  function band(from,to) {
    const scale=analyser.fftSize/ctx.sampleRate;
    let power=0;
    for(let i=Math.max(1,Math.ceil(from*scale));i<Math.min(bins.length,Math.ceil(to*scale));i++)
      power+=10**(bins[i]/10);
    return Math.sqrt(power);
  }
  return {
    play,pause,position,unlock,enter,leave,
    seek(seconds) {
      if(!Number.isFinite(seconds)) return;
      coastEnd=0;
      offset=wrap(Math.max(0,seconds));
      if(current) start(current.index,current.song,true);
    },
    get blocked(){return blocked;},
    // A tap while autoplay is still awaiting permission must unlock,
    // not toggle an inaudible transport into manual pause.
    get active(){return wanted && (!ctx?.state || ctx.state==='running');},
    get index(){return current?.index ?? -1;},
    energy() {
      if(!current) return 0;
      analyser.getFloatTimeDomainData(waveform);
      let sum=0;
      for(const v of waveform) sum+=v*v;
      return Math.min(1,4*Math.sqrt(sum/waveform.length));
    },
    bands() {
      if(!current) return [0,0,0];
      analyser.getFloatFrequencyData(bins);
      return [band(30,180)*6,band(180,2400)*9,band(2400,13000)*19].map(x=>Math.min(1,x));
    },
    close() {
      closed=true;pause();controller.abort();ctx?.close();
      songs.clear();embedded=null;
    }
  };
}
