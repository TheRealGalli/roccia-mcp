// Family defaults mirror engine/vocal_produce.py. Shorter spaces for close
// delivery, longer returns for sustained lines. Do not generate a harmony or
// retune the singer without a musical decision.
const styles=[
  // name, genre, hp, ratio, attack, release, presence, air, room, wet, delay beats, wet
  ['ritmico',/reggaet[oó]n|dembow|afro|amapiano/,80,2.8,12,85,1.4,1.3,.36,.055,.75,.065],
  ['scuro',/trap|drill|orchestral-hip/,74,3.4,9,80,1.1,.3,.36,.05,.75,.04],
  ['vicino',/rap|boom.bap|g.funk|lofi|hip.hop/,72,3.2,10,78,1.5,.5,.23,.035,.5,0],
  ['intimo',/soul|city.pop|ballad|intimate|acoustic|r&b/,65,1.8,24,155,.6,.8,.58,.085,.75,0],
  ['tagliato',/baile|phonk|garage/,90,3,8,65,1.5,.7,.25,.035,.5,.055],
  ['club',/house|hardstyle|hardtekk|techno/,95,3.3,10,70,1.2,1.5,.4,.06,.75,.075],
  ['breaks',/jungle|dnb|neurofunk/,85,3,12,65,1.4,1,.3,.04,1,.05],
  ['rock',/industrial|rock|punk/,75,3.5,17,100,1.6,.6,.32,.055,.5,.025],
  ['ampio',/synthwave|film|game|ambient/,70,2,22,145,.8,1.2,.68,.105,.75,.045],
  ['pop',/.*/,75,2.4,16,105,1.1,1.1,.42,.075,.5,.04],
];
const limit=(v,min,max)=>Math.min(max,Math.max(min,v));
const round=v=>Math.round(v*10)/10;
const lin=db=>10**(db/20);
const db=x=>20*Math.log10(Math.max(1e-6,x));
export const musicBus=name=>/^(music|musica|synth|keys|strings|pad|guitar|lead)$/i.test(name);

export function vocalPlan(report,model) {
  if (!report.settings) return report;
  const [family,,hp,ratio,attack_ms,release_ms,presence,air,room,wet,beats,mix]=
    styles.find(([,re])=>re.test(String(model.genre || '').toLowerCase()));
  const bpm=limit(model.bpm || 120,35,300);
  const old=report.settings, eq=old.eq.filter(([hz])=>hz!==2800);
  const {voice_db:level,high_pct:high,range_db:range,clipped,noise_floor_dbfs:floor}=report;
  const noisy=floor!=null && floor>-62 && floor+report.track_db>level-34;
  const tails=report.tail_events>=2;
  const dark=high<9 && !clipped;
  if (dark) eq.push([3200,round(presence*(noisy ? .5 : 1)),.85]);
  if (dark && !noisy && high<6) eq.push([10800,air,.7]);
  const r=round(limit(ratio+(range>11 ? .4 : range<5 ? -.6 : 0),1.6,4));
  const threshold_db=round(limit(level+2,-38,-10));
  const compressor={threshold_db,ratio:r,attack_ms,release_ms,knee_db:5,
    compensation_db:round(.6*threshold_db*(1-1/r)+(clipped?0:1))};
  const gate=round(limit(Math.max(level-24,(floor??-90)+report.track_db+6),-72,Math.min(-32,level-12)));
  const leveler={target_db:round(limit(level,-48,-6)),max_gain_db:clipped?0:noisy?1.5:range>8?3:2,
    floor_db:gate,smooth_ms:160};
  const deess={hz:high>12?4900:5500,threshold_db:round(limit(level-(high>8?11:9),-54,-21)),
    max_db:high>12?6:high>4?4:2.5,release_ms:65};
  const drive=clipped?1:round(limit(1.05+range*.055,1.1,1.9));
  const master=model.arr?.master || {};
  const ceiling_db=Math.min(-1,master.ceiling_db??-1);
  const settings={...old,family,hp_hz:Math.max(hp,old.hp_hz),eq,compressor,leveler,deess,drive,
    gate:{threshold_db:gate,depth_db:noisy?10:tails?7:4},
    room:{room,wet:tails?0:noisy?wet*.5:wet,decay_s:round(.42+room*1.7),predelay_ms:Math.round(3000/bpm)},
    delay:{beats,seconds:beats*60/bpm,feedback:.22,mix:tails||noisy?0:mix},
    duck_db:report.base_db==null ? 0 : family==='intimo'?1:1.8,
    master:{lufs:master.lufs??-14,ceiling_db,hp_hz:25,
      glue:{threshold_db:-14,ratio:1.5,attack_ms:25,release_ms:130,...master.glue}}};
  return {...report,settings};
}

// Schedule the input to each delay, so stopping the transport prevents
// new words entering a send while already captured words finish ringing.
// Shared delays bound memory independently of the number of phrases.
export function phraseAutomation(cfg,trim,makeTap) {
  const lanes=new Map(), beat=60/(cfg.bpm || 120);
  const add=(param,base,event)=>{
    if (!lanes.has(param)) lanes.set(param,{base,events:[]});
    lanes.get(param).events.push(event);
  };
  const taps=new Map();
  for (const e of cfg.edits || []) {
    const [a,b]=e.seconds || e.beats?.map(v=>v*beat) || [];
    if (!Number.isFinite(a) || !Number.isFinite(b) || b<=a) continue;
    const edge=limit((e.edge_ms??4)/1000,.001,(b-a)/2);
    if (e.op==='gain' && Number.isFinite(e.db)) {
      add(trim,1,{a,b,edge,value:lin(limit(e.db,-96,12))});
    } else if (e.op==='throw') {
      const match=/^(\d+)\/(\d+)([dt]?)$/.exec(e.grid || '1/8d');
      if (!match) continue;
      const step=beat*4*match[1]/match[2]*(match[3]==='d'?1.5:match[3]==='t'?2/3:1);
      if (!(step>=.005)) continue;
      for (let k=1;k<=Math.min(16,e.repeats??3) && k*step<=4;k++) {
        const pan=limit(e.pan??.6,-1,1)*(k%2?1:-1);
        const key=[step,k,pan].join('/');
        if (!taps.has(key)) {
          if (taps.size>=16) break;
          taps.set(key,makeTap(step*k,pan,Math.max(1200,6000*.8**(k-1))));
        }
        const value=lin(limit(e.level_db??-9,-96,0))*limit(e.feedback??.45,0,.95)**(k-1);
        add(taps.get(key),0,{a,b,edge,value});
      }
    }
  }
  for (const lane of lanes.values()) lane.events.sort((a,b)=>a.a-b.a);
  return {
    schedule({c0,s0,s1}) {
      for (const [param,{base,events}] of lanes) {
        for (const {a,b,edge,value} of events) {
          if (a>=s1) break;
          if (b<=s0) continue;
          const from=Math.max(a,s0),to=Math.min(b,s1);
          const level=t=>base+(value-base)*Math.min(1,(t-a)/edge,(b-t)/edge);
          param.setValueAtTime(level(from),c0+(from-s0));
          for (const t of [a+edge,b-edge,to]) if (t>from && t<=to)
            param.linearRampToValueAtTime(level(t),c0+(t-s0));
        }
      }
    },
    cancel(at) {
      for (const [param,{base}] of lanes) {
        param.cancelScheduledValues(at);
        param.setValueAtTime(base,at);
      }
    },
  };
}

// Rectify each channel before summing. The two stereo sides share the same
// gain reduction even when they are out of phase. All control signals run on
// the audio thread, independently of repaint rate and transport look-ahead.
export function vocalRack(ctx,strip,graph,cfg,printed=false) {
  const edges=[], buses=[];
  const join=(a,b)=>{a.connect(b);edges.push([a,b]);return b;};
  const gain=value=>{const n=ctx.createGain(); n.gain.value=value;return n;};
  function filter(type,hz,level=0,q=-3) {
    const f=ctx.createBiquadFilter();
    f.type=type;
    f.frequency.value=Math.min(hz,ctx.sampleRate*.48);
    f.Q.value=q;
    f.gain.value=level;
    return f;
  }
  function shape(fn,size=4097) {
    const n=ctx.createWaveShaper();
    n.curve=Float32Array.from({length:size},(_,i)=>fn(i*2/(size-1)-1));
    return n;
  }
  function follow(source,target,hz,scale,map) {
    const pre=join(source,gain(scale));
    const rect=join(pre,shape(Math.abs,257));
    const envelope=join(rect,filter('lowpass',hz,0,-6));
    envelope.channelCount=1;
    envelope.channelCountMode='explicit';
    const control=shape(x=>map(db(Math.max(0,x)/scale)+2),16385);
    join(join(envelope,control),target);
  }
  // The vocal print already includes the inserts and timed returns.
  // Leave the beat ducking, safety ceiling and shared master live.
  const input=gain(1);
  const level=cfg.leveler, gate=cfg.gate;
  let head=input;
  if (!printed) {
    const hp=join(input,filter('highpass',cfg.hp_hz));
    const expansion=join(hp,gain(1));
    follow(hp,expansion.gain,18,8,d=>lin(-limit((gate.threshold_db-d)*.75,0,gate.depth_db))-1);
    const rider=join(expansion,gain(1));
    follow(hp,rider.gain,3,4,d=>lin(limit(level.target_db-d,-level.max_gain_db,level.max_gain_db)*
      limit((d-level.floor_db)/8,0,1))-1);
    head=rider;
    for (const [hz,g,q] of cfg.eq) head=join(head,filter('peaking',hz,g,q));
    const p=cfg.compressor;
    const comp=join(head,ctx.createDynamicsCompressor());
    comp.threshold.value=p.threshold_db; comp.ratio.value=p.ratio; comp.knee.value=p.knee_db;
    comp.attack.value=p.attack_ms/1000; comp.release.value=p.release_ms/1000;
    head=join(comp,gain(lin(p.compensation_db)));
    const de=cfg.deess;
    const highs=join(head,filter('highpass',de.hz));
    const shelf=join(head,filter('highshelf',de.hz));
    follow(highs,shelf.gain,42,8,d=>-limit((d-de.threshold_db)*.8,0,de.max_db));
    head=shelf;
    if (cfg.drive>1) {
      const pre=join(head,gain(.5));
      const shaper=join(pre,shape(x=>Math.tanh(2*x*cfg.drive)/cfg.drive));
      head=join(shaper,gain(1));
    }
  }
  const output=join(head,gain(1));

  // Short, separately disposable stereo returns. The low and high cuts keep
  // repeats out of the bass and de-essed consonants out of the room.
  const ret=gain(1);
  let automation;
  if (!printed && (cfg.room.wet || cfg.delay.mix || cfg.edits?.length)) {
    const send=join(join(strip.out,filter('highpass',220)),filter('lowpass',6000));
    if (cfg.room.wet) {
      const room=ctx.createConvolver();
      const length=Math.round(ctx.sampleRate*cfg.room.decay_s);
      const ir=ctx.createBuffer(2,length,ctx.sampleRate);
      for (let ch=0;ch<2;ch++) {
        const data=ir.getChannelData(ch);
        let seed=139+ch*317,amp=1;
        const decay=Math.exp(-7/length);
        for (let j=0;j<length;j++) {
          seed=(seed*1664525+1013904223)>>>0;
          amp*=decay;
          data[j]=(seed/2147483648-1)*amp*Math.min(1,j/(ctx.sampleRate*.006));
        }
      }
      room.normalize=true;
      room.buffer=ir;
      const predelay=join(send,ctx.createDelay(1));
      predelay.delayTime.value=cfg.room.predelay_ms/1000;
      join(join(join(predelay,room),gain(cfg.room.wet)),ret);
    }
    if (cfg.delay.mix) {
      const echo=join(send,ctx.createDelay(2));
      echo.delayTime.value=cfg.delay.seconds;
      join(join(echo,gain(cfg.delay.feedback)),echo);
      join(join(echo,gain(cfg.delay.mix)),ret);
    }
    if (cfg.edits?.length) automation=phraseAutomation(cfg,input.gain,(seconds,pan,hz)=>{
      const gate=join(send,gain(0));
      const delay=join(gate,ctx.createDelay(seconds+.01));
      delay.delayTime.value=seconds;
      const stereo=join(delay,ctx.createStereoPanner());
      stereo.pan.value=pan;
      join(join(stereo,filter('lowpass',hz)),ret);
      return gate.gain;
    });
    join(ret,graph.master);
  }
  // The selected lead only ducks melodic buses, never drums or the sub.
  if (cfg.duck_db) for (const [name,bus] of graph.buses) {
    if (!musicBus(name)) continue;
    const bell=filter('peaking',2000,0,.8);
    follow(strip.out,bell.gain,5,4,d=>-cfg.duck_db*limit((d-level.floor_db)/12,0,1));
    bus.disconnect(graph.master);
    buses.push(bus);
    join(join(bus,bell),graph.master);
  }
  const master=cfg.master, glue=master.glue;
  const clean=filter('highpass',master.hp_hz);
  const linked=join(clean,gain(1));
  follow(clean,linked.gain,5,1,d=>lin(-limit((d-glue.threshold_db)*(1-1/glue.ratio),0,3))-1);
  const ceiling=lin(master.ceiling_db);
  const guard=shape(x=>Math.abs(x)<=ceiling*.88 ? x : Math.sign(x)*ceiling*
    (.88+.12*Math.tanh((Math.abs(x)/ceiling-.88)/.12)));
  graph.master.disconnect(graph.limiter);
  join(graph.master,clean);
  join(join(linked,guard),graph.limiter);
  // Sample the vocal and its own returns before the shared master. The beat
  // must never light up a silent vocal. Reuse 1.2 seconds of peak history.
  const split=join(strip.out,ctx.createChannelSplitter(2));
  join(ret,split);
  const meters=[0,1].map(ch=>{
    const meter=ctx.createAnalyser();
    meter.fftSize=1024;
    split.connect(meter,ch);
    edges.push([split,meter]);
    return meter;
  });
  const samples=new Float32Array(1024);
  const data={peaks:new Float32Array(72),hop:1/60};
  let last=-1, position=null, active=true;
  return {input,output,returns:ret,...automation,
    trail(now) {
      const frame=Math.floor(ctx.currentTime/data.hop);
      const n=data.peaks.length;
      const delta=now-position;
      if (last<0 || delta<-.02 || delta>.15 || frame-last>8) data.peaks.fill(0);
      else if (frame>last) data.peaks.copyWithin(0,frame-last).fill(0,n-(frame-last));
      const start=n-(last<0 ? 1 : Math.max(1,Math.min(4,frame-last)));
      let peak=last===frame ? data.peaks[n-1] : 0;
      for (const meter of meters) {
        meter.getFloatTimeDomainData(samples);
        for (const x of samples) peak=Math.max(peak,Math.abs(x));
      }
      data.peaks.fill(peak,start);
      position=now;
      last=frame;
      return {data,head:n,slot:1};
    },
    audible(on) {
      if (active===on) return;
      active=on;
      last=-1;
      ret.gain.setTargetAtTime(on?1:0,ctx.currentTime,.008);
    },
    dispose() {
      // Only remove this rack's taps. The fader also feeds hand-made sends.
      for (const [a,b] of edges) a.disconnect(b);
      output.disconnect();
      for (const bus of buses) bus.connect(graph.master);
      graph.master.connect(graph.limiter);
    },
  };
}
