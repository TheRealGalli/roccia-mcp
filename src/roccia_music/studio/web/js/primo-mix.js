// Measurements only. The live path never keeps another copy of the recording.
// One narrow band-pass estimates the 500–700 Hz share, separately per channel.
export function firstMeter(size, rate, hop) {
  const count=new Uint32Array(size), power=new Float64Array(size), body=new Float64Array(size);
  const base=new Float64Array(size), basePeaks=new Float32Array(size), reads=new Uint16Array(size);
  const w=2*Math.PI*590/rate, alpha=Math.sin(w)/6;
  const b=alpha/(1+alpha), a1=2*Math.cos(w)/(1+alpha), a2=(1-alpha)/(1+alpha);
  const u=[0,0], v=[0,0];
  return {
    add(ch,x,start,end,k) {
      let p=0,m=0,y1=u[ch],y2=v[ch];
      for (let i=start;i<end;i++) {
        const s=x[i], y=b*s+y1;
        y1=a1*y+y2;
        y2=-b*s-a2*y;
        p+=s*s;
        m+=y*y;
      }
      u[ch]=y1; v[ch]=y2;
      power[k]+=p;
      body[k]+=m;
      count[k]+=end-start;
    },
    backing(seconds,energy,max=0) {
      const k=Math.floor(seconds/hop);
      if (k>=0 && k<size && Number.isFinite(energy) && energy>=0) {
        base[k]+=energy;
        basePeaks[k]=Math.max(max,basePeaks[k]);
        reads[k]++;
      }
    },
    finish(spectrum,gainDb=0,seconds=size*hop) {
      const windows=[],levels=[];
      let peak=0;
      for (let i=0;i<size && i*hop<seconds;i++) {
        if (!count[i]) continue;
        peak=Math.max(peak,spectrum.peaks[i]);
        levels.push(db(power[i]/count[i]));
        if (power[i]/count[i]<1e-6) continue;
        windows.push({peak:spectrum.peaks[i],basePeak:basePeaks[i],p:power[i]/count[i],low:spectrum.bands[i*3]/count[i],
          high:spectrum.bands[i*3+2]/count[i],mid:body[i]/count[i],base:base[i]/(reads[i]||1)});
      }
      const report=firstMix(windows,peak,hop,gainDb);
      if (!report.settings) return report;
      // Look for repeated decays and stable low-level room sound. Never use
      // placement gaps or digital silence as evidence of background noise.
      const loud=db(windows[Math.floor(.9*windows.length)].p);
      const quiet=levels.filter(d=>d>-90 && d<loud-14).sort((a,b)=>a-b);
      const floor=quiet[Math.floor(quiet.length*.2)];
      report.noise_floor_dbfs=quiet.filter(d=>Math.abs(d-floor)<3).length*hop>=.3 ? round(floor) : null;
      report.tail_events=0;
      const span=Math.max(4,Math.round(.25/hop));
      for (let i=1;i+span<levels.length;i++) {
        if (levels[i-1]<loud-12 || levels[i]>=loud-12) continue;
        let falling=0;
        for (let k=i;k<i+span;k++) if (levels[k]>levels[k+1]) falling++;
        if (falling>=.65*span && levels[i]-levels[i+span]>=6 && levels[i+span]>(floor??-90)+3) {
          report.tail_events++;
          i+=span;
        }
      }
      return report;
    },
  };
}

const db=p=>Math.max(-96,10*Math.log10(p || 1e-12));
const round=x=>Math.round(x*10)/10;
const half=x=>Math.round(x*2)/2;
const clamp=(x,lo,hi)=>Math.min(hi,Math.max(lo,x));

function firstMix(windows,peak,hop,gain) {
  const peak_dbfs=round(db(peak*peak)), clipped=peak>=.999;
  const report={peak_dbfs,clipped,track_db:gain,active_s:0,paired_s:0};
  windows.sort((a,b)=>a.p-b.p);
  const loud=windows[Math.floor(windows.length*.9)]?.p || 0;
  const active=windows.filter(w=>w.p>=loud*.016);
  report.active_s=round(active.length*hop);
  if (db(loud)<-48 || active.length*hop<.25) return {...report,reason:'weak'};
  const paired=active.filter(w=>w.base>=1e-6);
  const sum=(rows,key)=>rows.reduce((s,w)=>s+w[key],0);
  const energy=sum(active,'p');
  const low=sum(active,'low')/energy, mid=sum(active,'mid')/energy, high=sum(active,'high')/energy;
  const spread=db(loud)-db(active[Math.floor(active.length*.25)].p);
  const together=paired.length*hop>=.2;
  const frames=together ? paired : active;
  const voice=db(sum(frames,'p')/frames.length)+gain;
  const backing=together ? db(sum(frames,'base')/frames.length) : null;
  Object.assign(report,{voice_db:round(voice),base_db:together ? round(backing) : null,
    paired_s:round(paired.length*hop),range_db:round(spread),
    low_pct:round(100*low),body_590_pct:round(100*mid),high_pct:round(100*high)});
  // Never amplify clipped inputs. Leave space by lowering the backing first.
  const eq=[];
  if (mid>.21) eq.push([590,mid>.38 ? -3 : -1.5,2]);
  if (high<.035 && !clipped) eq.push([2800,1.5,.85]);
  if (high>.19) eq.push([6200,-1.5,1.1]);
  const hp_hz=low>.65 ? 85 : 65;
  const ratio=spread>10 ? 2.5 : 1.8;
  const threshold_db=round(clamp(voice+3,-36,-10));
  // Offset native automatic make-up gain, retaining a little for loud syllables.
  const compensation_db=round(.6*threshold_db*(1-1/ratio)+1);
  const compressor={threshold_db,ratio,attack_ms:9,release_ms:110,knee_db:5,compensation_db};
  const diff=together ? backing-2-voice : 0;
  const up=clipped ? 0 : clamp(-2-peak_dbfs-gain,0,9);
  const voice_trim_db=half(clamp(diff,-9,up));
  const base_trim_db=together ? half(clamp(voice_trim_db-diff,-18,0)) : 0;
  // Short-window peak sums are conservative. The preview limiter still
  // catches transients and effects which the dry backing meter cannot see.
  const vocalGain=10**((gain+voice_trim_db)/20), beatGain=10**(base_trim_db/20);
  let sumPeak=peak*vocalGain;
  for (const w of paired) sumPeak=Math.max(sumPeak,w.peak*vocalGain+w.basePeak*beatGain);
  report.peak_sum_db=round(db(sumPeak*sumPeak));
  const master_trim_db=half(clamp(-2-report.peak_sum_db,-4,0));
  return {...report,settings:{hp_hz,eq,compressor,base_trim_db,voice_trim_db,master_trim_db}};
}

// Measure the instrumental before headphone trim. This side tap never feeds speakers.
export function backingTap(ctx, outputs) {
  const split=ctx.createChannelSplitter(2);
  const meters=[0,1].map(i=>{
    const a=ctx.createAnalyser();
    a.fftSize=2**clamp(Math.round(Math.log2(ctx.sampleRate*.032)),8,13);
    split.connect(a,i);
    return a;
  });
  const samples=new Float32Array(meters[0].fftSize);
  for (const out of outputs) out.connect(split);
  return {
    read(meter,time) {
      let power=0,peak=0;
      for (const a of meters) {
        a.getFloatTimeDomainData(samples);
        for (let i=0;i<samples.length;i++) {const x=samples[i];power+=x*x;peak=Math.max(peak,Math.abs(x));}
      }
      meter.backing(time-.5*samples.length/ctx.sampleRate,power/(2*samples.length),peak);
    },
    close() {
      for (const out of outputs) { try {out.disconnect(split);} catch { /* removed */ } }
      split.disconnect();
    },
  };
}

// For takes made before Auto, reuse the existing offline instrumental and
// the same meter. Read only the audible source ranges, including trimmed starts.
export async function measureExisting(voice,backing,from,signal,spectrumFor) {
  const hop=.05, rate=voice.buffer.sampleRate;
  const count=Math.ceil(backing.duration/hop);
  const spectrum=spectrumFor(new Float32Array(count),rate,hop);
  const meter=firstMeter(count,rate,hop);
  for (let k=0;k<count;k++) {
    if (k%160===0) {
      await new Promise(resolve=>setTimeout(resolve,0));
      signal.throwIfAborted();
    }
    const a=from+k*hop,b=a+hop;
    for (const clip of voice.clips) {
      const start=Math.max(a,clip.start),end=Math.min(b,clip.end);
      if (end<=start || !clip.gain) continue;
      const i=Math.round((clip.offset+start-clip.start)*rate);
      const j=Math.min(voice.buffer.length,Math.round((clip.offset+end-clip.start)*rate));
      for (let ch=0;ch<Math.min(2,voice.buffer.numberOfChannels);ch++) {
        const samples=voice.buffer.getChannelData(ch);
        const x=clip.gain===1 ? samples.subarray(i,j) : samples.subarray(i,j).map(s=>s*clip.gain);
        spectrum.add(ch,x,0,x.length,k);
        meter.add(ch,x,0,x.length,k);
      }
    }
    const start=Math.round(k*hop*backing.sampleRate);
    const end=Math.min(backing.length,Math.round((k+1)*hop*backing.sampleRate));
    for (let ch=0;ch<backing.numberOfChannels;ch++) {
      const samples=backing.getChannelData(ch);
      let energy=0,peak=0;
      for (let i=start;i<end;i++) {const x=samples[i];energy+=x*x;peak=Math.max(peak,Math.abs(x));}
      meter.backing((k+.5)*hop,energy/Math.max(1,end-start),peak);
    }
  }
  return meter.finish(spectrum,voice.db || 0);
}
