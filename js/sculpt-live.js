// Stereo insert rack between a strip's balance merger and its mute fader.
// The two room returns are shared by all strips and fed AFTER mute and solo.
const lin = db => 10 ** (db/20);
const limit = (v, min, max, fallback) => Number.isFinite(v) ? Math.min(max,Math.max(min,v)) : fallback;

export function createSculptLive(ctx, master, later) {
  const returns = new Map();
  const audibleSends = new Set();
  const values = new WeakMap();
  let curve;

  function move(p, value, fresh = false, exponential = false) {
    if (values.get(p) === value) return;
    values.set(p,value);
    if (fresh || !p.setTargetAtTime) p.value = value;
    else if (exponential && p.exponentialRampToValueAtTime && p.cancelAndHoldAtTime) {
      // The input and output ramps of tanh are reciprocal at every sample.
      p.cancelAndHoldAtTime(ctx.currentTime);
      p.exponentialRampToValueAtTime(value,ctx.currentTime+.018);
    } else p.setTargetAtTime(value,ctx.currentTime,.009);
  }

  function room(index) {
    if (returns.has(index)) return returns.get(index);
    const conv = ctx.createConvolver();
    const length = Math.round(ctx.sampleRate * (index ? 2.8 : .48));
    const ir = ctx.createBuffer(2,length,ctx.sampleRate);
    for (let c=0;c<2;c++) {
      const data = ir.getChannelData(c);
      let seed = 59+c*71+index*151;
      const decay = Math.exp(-7/length);
      let level = 1;
      for (let j=0;j<length;j++) {
        seed = (seed*1664525+1013904223)>>>0;
        level *= decay;
        data[j] = (seed/2147483648-1)*level*Math.min(1,j/(ctx.sampleRate*.008));
      }
    }
    conv.normalize = true;
    conv.buffer = ir;
    const gain = ctx.createGain();
    conv.connect(gain);
    gain.connect(master);
    const bus = { conv, gain, users:0 };
    returns.set(index,bus);
    return bus;
  }

  function gate(n, enabled) {
    if (!n.sculptSend) return;
    if (enabled && !n.sculptSend.timer) audibleSends.add(n);
    else audibleSends.delete(n);
    for (const bus of returns.values()) move(bus.gain.gain,audibleSends.size ? 1 : 0);
  }

  function disposeSend(n) {
    const s = n.sculptSend;
    if (!s) return;
    clearTimeout(s.timer);
    gate(n,false);
    n.out.disconnect(s.hp);
    s.hp.disconnect();
    s.lp.disconnect();
    for (const [i,node] of s.sends.entries()) {
      node.disconnect();
      const b = returns.get(i);
      if (!--b.users) {
        b.conv.disconnect();
        b.gain.disconnect();
        returns.delete(i);
      }
    }
    n.sculptSend = null;
  }

  function send(n, p, immediate) {
    let s = n.sculptSend;
    const wet = limit(p?.wet,0,1,p ? .1 : 0);
    if (!wet) {
      if (!s || s.timer) return;
      gate(n,false);
      for (const node of s.sends) move(node.gain,0);
      s.timer = later(()=>disposeSend(n),110);
      return;
    }
    const fresh = !s;
    if (!s) {
      const hp = ctx.createBiquadFilter(), lp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      lp.type = 'lowpass';
      hp.Q.value = lp.Q.value = -3;
      n.out.connect(hp);
      hp.connect(lp);
      const sends = [0,1].map(i=>{
        const node = ctx.createGain();
        node.gain.value = 0;
        const b = room(i);
        b.users++;
        lp.connect(node);
        node.connect(b.conv);
        return node;
      });
      s = n.sculptSend = {hp,lp,sends};
    }
    clearTimeout(s.timer);
    s.timer = null;
    const mix = limit(p.room,0,1,.45)*Math.PI/2;
    const damping = limit(p.damping,0,1,.55);
    move(s.hp.frequency,limit(p.hp,20,5000,240),fresh);
    move(s.lp.frequency,Math.min(ctx.sampleRate*.49,18000*10**(-1.25*damping)),fresh);
    for (const [i,node] of s.sends.entries()) {
      move(node.gain, wet*(i ? Math.sin(mix) : Math.cos(mix)),fresh && immediate);
    }
  }

  function configure(stage,p,fresh) {
    const [a,,b] = stage.nodes;
    if (stage.effect==='saturate') {
      // Same small-signal slope as the engine: tanh(drive*x)/drive.
      // No automatic gain lift on quiet sources.
      const drive = limit(p.drive,1,12,1.3);
      move(a.gain,drive/12,fresh,true);
      move(b.gain,1/drive,fresh,true);
    } else if (stage.effect==='compressor') {
      const threshold=limit(p.threshold_db,-80,0,-18), ratio=limit(p.ratio,1,20,3);
      // Web Audio adds automatic makeup gain even to quiet inputs. Cancel
      // it before the next stage so reordering into saturation stays safe.
      // Set all three parameters together. Independent exponential ramps
      // would create a level spike on large threshold changes.
      move(a.threshold,threshold,true);
      move(a.ratio,ratio,true);
      move(stage.nodes[1].gain,lin(.6*threshold*(1-1/ratio)),true);
      move(a.attack,limit(p.attack_ms,.1,500,12)/1000,fresh);
      move(a.release,limit(p.release_ms,1,1000,90)/1000,fresh);
      if (fresh) a.knee.value = 0;
    } else move(a.gain,lin(limit(p.db,-80,24,0)),fresh);
  }

  function stage({effect,params}) {
    let nodes;
    if (effect==='saturate') {
      const shape = ctx.createWaveShaper();
      curve ??= Float32Array.from({length:4097},(_,i)=>Math.tanh(12*(i/2048-1)));
      shape.curve = curve;
      nodes = [ctx.createGain(),shape,ctx.createGain()];
    } else nodes = effect==='compressor' ? [ctx.createDynamicsCompressor(),ctx.createGain()] : [ctx.createGain()];
    const part = {effect,nodes};
    configure(part,params,true);
    return part;
  }

  function remove(n, branch) {
    clearTimeout(branch.timer);
    n.merge.disconnect(branch.nodes[0]);
    for (const node of branch.nodes) node.disconnect();
    n.racks.delete(branch);
  }

  function insert(n,steps,immediate) {
    const key = steps.map(s=>s.effect).join('/');
    if (n.rack?.key===key) {
      n.rack.parts.forEach((s,i)=>configure(s,steps[i].params,false));
      return;
    }
    if (!key && !n.rack) return;
    if (!n.rack) {
      n.merge.disconnect(n.out);
      n.racks = new Set();
      if (!immediate) {
        const dry = ctx.createGain();
        n.merge.connect(dry);
        dry.connect(n.out);
        n.rack = {nodes:[dry],fade:dry};
        n.racks.add(n.rack);
      }
    }
    const old = n.rack;
    if (old) {
      if (immediate) remove(n,old);
      else {
        move(old.fade.gain,0);
        old.timer = later(()=>remove(n,old),110);
      }
    }
    const parts = steps.map(stage);
    const fade = ctx.createGain();
    fade.gain.value = immediate ? 1 : 0;
    const nodes = [...parts.flatMap(s=>s.nodes),fade];
    let last = n.merge;
    for (const node of nodes) {
      last.connect(node);
      last = node;
    }
    fade.connect(n.out);
    move(fade.gain,1);
    n.rack = {nodes,parts,key,fade};
    n.racks.add(n.rack);
    if (!key) {
      const dry = n.rack;
      dry.timer = later(()=>{
        if (n.rack!==dry) return;
        remove(n,dry);
        n.rack = null;
        n.merge.connect(n.out);
      },120);
    }
  }

  function clear(n) {
    clearTimeout(n.sculptIdle);
    n.sculptIdle = null;
    disposeSend(n);
    if (n.rack) {
      for (const branch of n.racks) remove(n,branch);
      n.rack = null;
      n.merge.connect(n.out);
    }
  }

  function update(n, steps, audible) {
    const active = Array.isArray(steps) ? steps.filter(liveStage).map(s=>s.params ? s : {...s,params:{}}) : [];
    const immediate = !n.voices.size;
    const chain = active.filter(s=>s.effect==='compressor' || s.effect==='gain' || (s.effect==='saturate' && (s.params.drive ?? 1.3)>1));
    insert(n,chain,immediate);
    send(n,active.find(s=>s.effect==='reverb')?.params,immediate);
    gate(n,audible);
  }
  return {update, clear, gate};
}

// Scope is part of an insert's identity. A bounded insert must never
// become a full-track edit just because the browser recognises its name.
export function liveStage(step) {
  return !!step && !step.bypass && (step.mix ?? 1)===1 && !step.bars &&
    ['gain','compressor','saturate','reverb'].includes(step.effect);
}

function power(buffer) {
  let total=0, peak=0;
  for (let c=0;c<buffer.numberOfChannels;c++) {
    const data=buffer.getChannelData(c);
    for (let i=0;i<data.length;i++) {
      total+=data[i]*data[i];
      peak=Math.max(peak,Math.abs(data[i]));
    }
  }
  return {total,peak};
}

// Both passes have the same window and tail. The audition trim remains
// downstream of the dynamics and belongs only to B, never to the score.
export function compareRackBuffers(a,b) {
  if (!a || !b || a.length!==b.length || a.numberOfChannels!==b.numberOfChannels) return null;
  const before=power(a), after=power(b);
  if (!(before.peak>1e-6 && after.peak>1e-6)) return null;
  const delta_db=10*Math.log10(after.total/before.total);
  const peak_db=20*Math.log10(after.peak);
  const trim_db=Math.min(12,Math.max(-12,-delta_db),Math.max(0,-1-peak_db));
  return Number.isFinite(delta_db) ? {trim_db,peak_db,delta_db} : null;
}

// Render through the same actual live graph, including both shared
// rooms and the compressor's lookahead. No speakers and no audio writes.
export async function rackLevel(original,steps,buffer,{gain_db=0}={}) {
  const Offline=globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (!Offline || !buffer?.length || !Number.isFinite(buffer.sampleRate)) return null;
  const stages=[...original,...steps].filter(s=>!s.bypass && s.mix!==0);
  if (!stages.every(liveStage)) return null;
  const sr=buffer.sampleRate;
  let start=buffer.length;
  for (let c=0;c<buffer.numberOfChannels;c++) {
    const data=buffer.getChannelData(c);
    for (let i=0;i<start;i++) if (Math.abs(data[i])>.0001) {start=i; break;}
  }
  if (start===buffer.length) return null;
  start=Math.max(0,start-Math.ceil(.01*sr));
  const n=Math.min(buffer.length-start,Math.ceil(4*sr));
  const tail=stages.some(s=>s.effect==='reverb') ? 2.85 : .05;
  const frames=n+Math.ceil(tail*sr);
  const render=chain=>{
    const ctx=new Offline(2,frames,sr);
    const input=ctx.createBuffer(Math.min(2,buffer.numberOfChannels),n,sr);
    for(let c=0;c<input.numberOfChannels;c++) input.copyToChannel(buffer.getChannelData(c).subarray(start,start+n),c);
    const source=ctx.createBufferSource(), merge=ctx.createGain(), out=ctx.createGain();
    source.buffer=input;
    merge.gain.value=lin(limit(gain_db,-100,60,0));
    source.connect(merge);
    merge.connect(out);
    out.connect(ctx.destination);
    createSculptLive(ctx,ctx.destination).update({merge,out,voices:new Set()},chain,true);
    source.start();
    return ctx.startRendering();
  };
  try {
    const a=await render(original), b=await render(steps);
    const levels=compareRackBuffers(a,b);
    return levels && {...levels,seconds:n/sr,start_s:start/sr,tail_s:tail};
  } catch {
    // A project is still editable when offline rendering is unavailable.
    return null;
  }
}
