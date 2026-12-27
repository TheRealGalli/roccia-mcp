// Stereo-linked peak detector on the sum, before bus FX. The native
// renderer uses the same frame and gain ramp in engine/buses.py.
export const busParams = {
  threshold_db:['Soglia dB',-80,0,.1,-18], ratio:['Rapporto',1,20,.1,2],
  attack_ms:['Attacco ms',.5,500,.5,20], release_ms:['Rilascio ms',1,1000,1,120],
};

export function busSettings(cfg) {
  return Object.fromEntries(Object.entries(busParams).map(([k,[,lo,hi,,value]])=>
    [k,Number.isFinite(cfg[k]) ? Math.min(hi,Math.max(lo,cfg[k])) : value]));
}

// This class is also the processor's self-contained worklet source.
export class SumDetector {
  constructor(sr, cfg) {
    this.frame = Math.max(1,Math.round(sr*.0005));
    this.ms = this.frame*1000/sr;
    this.pos = this.peak = 0;
    this.gain = this.target = 1;
    this.set(cfg);
  }
  set(p) {
    this.attack = 1-Math.exp(-this.ms/p.attack_ms);
    this.release = 1-Math.exp(-this.ms/p.release_ms);
    this.threshold = 10**(p.threshold_db/20);
    this.slope = 1/p.ratio-1;
  }
  run(left,right,outL,outR) {
    for(let i=0;i<outL.length;i++) {
      const l=left?.[i] ?? 0, r=right?.[i] ?? l;
      this.peak = Math.max(this.peak,Math.abs(l),Math.abs(r));
      const g = this.gain+(this.target-this.gain)*++this.pos/this.frame;
      outL[i]=l*g;
      outR[i]=r*g;
      if (this.pos===this.frame) {
        this.gain = this.target;
        const desired = Math.max(1,this.peak/this.threshold)**this.slope;
        this.target += (desired-this.gain)*(desired<this.gain ? this.attack : this.release);
        this.peak = this.pos = 0;
      }
    }
  }
}

const loaded = new WeakMap();
function prepare(ctx) {
  if (!loaded.has(ctx)) loaded.set(ctx,(async()=>{
    if (!ctx.audioWorklet || typeof AudioWorkletNode==='undefined') return false;
    const source = `${SumDetector.toString()}
      registerProcessor('roccia-sum',class extends AudioWorkletProcessor {
        constructor(options) {
          super();
          this.detector=new SumDetector(sampleRate,options.processorOptions);
          this.port.onmessage=e=>{ if(e.data) this.detector.set(e.data); else this.detector=null; };
        }
        process(inputs,outputs) {
          if (!this.detector) return false;
          this.detector.run(inputs[0][0],inputs[0][1],outputs[0][0],outputs[0][1]);
          return true;
        }
      });`;
    const url=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
    try { await ctx.audioWorklet.addModule(url); return true; }
    finally { URL.revokeObjectURL(url); }
  })().catch(()=>false));
  return loaded.get(ctx);
}

// One persistent input per bus. Stem playback is downstream of this graph.
export function createBus(ctx,master,warn) {
  const input=ctx.createGain();
  input.connect(master);
  let processor=null, trim=null, settings=null, pending=null;
  function bypass() {
    if (!processor) return;
    if (processor.port) {
      processor.port.postMessage(null);
      processor.port.close();
      processor.onprocessorerror=null;
    }
    input.disconnect(processor);
    processor.disconnect();
    trim?.disconnect();
    processor=trim=null;
    input.connect(master);
  }
  function configure() {
    if (processor.port) processor.port.postMessage(settings);
    else {
      const p=settings;
      processor.knee.value=0;
      processor.threshold.value=p.threshold_db;
      processor.ratio.value=p.ratio;
      processor.attack.value=p.attack_ms/1000;
      processor.release.value=p.release_ms/1000;
      // Approximate Web Audio's implicit makeup in the fallback only.
      trim.gain.value=10**(.6*p.threshold_db*(1-1/p.ratio)/20);
    }
  }
  function install(useWorklet) {
    if (!settings) return;
    if (useWorklet) {
      try {
        processor=new AudioWorkletNode(ctx,'roccia-sum',{outputChannelCount:[2],processorOptions:settings});
        processor.onprocessorerror=()=>{bypass(); install(false);};
        processor.connect(master);
      } catch { processor=null; }
    }
    if (!processor) {
      processor=ctx.createDynamicsCompressor();
      trim=ctx.createGain();
      processor.connect(trim);
      trim.connect(master);
      configure();
      warn();
    }
    input.disconnect(master);
    input.connect(processor);
  }
  function update(cfg) {
    settings=cfg && cfg.ratio!==1 ? busSettings(cfg) : null;
    if (!settings) return bypass();
    if (processor) return configure();
    pending ??= prepare(ctx).then(ready=>{pending=null; install(ready);});
    return pending;
  }
  return {input,update,get loading(){return settings && pending;}};
}
