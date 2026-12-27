// Offline only. Like fx/vocal.py, guide a voiced run by moving whole cycles
// (PSOLA). No playback-rate changes, no synthetic excitation, no native host.
export const keys = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
const scales = {major:[0,2,4,5,7,9,11], minor:[0,2,3,5,7,8,10], chromatic:keys.map((_,i)=>i)};
export function tuneKey(name) {
  const match = /^([a-g])([#♯b♭]?)\s*(major|maj|maggiore|minor|min|minore|m)?$/i.exec(String(name || '').trim());
  if (!match) return {key:'C',scale:'chromatic'};
  const [,letter,sign,mode]=match;
  const pc=keys.indexOf(letter.toUpperCase())+(sign ? /[#♯]/.test(sign) ? 1 : -1 : 0);
  return {key:keys[(pc+12)%12],scale:!mode ? 'chromatic' : mode!=='M' && /^m(in.*)?$/i.test(mode) ? 'minor' : 'major'};
}

// The first strong peak of normalized autocorrelation gives a period.
// Subsample interpolation avoids rounding every pitch to an integer lag.
function detect(block, rate, scores) {
  let mean=0, energy=0;
  for (const x of block) mean+=x;
  mean/=block.length;
  for (let i=0;i<block.length;i++) {
    block[i]-=mean;
    energy+=block[i]**2;
  }
  if (energy<block.length*1e-7) return 0;
  const minLag=Math.floor(rate/900);
  let left=energy, right=energy;
  for (let lag=1;lag<scores.length;lag++) {
    left-=block[block.length-lag]**2;
    right-=block[lag-1]**2;
    if (lag<minLag-1) continue;
    let dot=0;
    for (let i=lag;i<block.length;i++) dot+=block[i-lag]*block[i];
    scores[lag]=2*dot/(left+right);
    if (lag<=minLag) continue;
    const a=scores[lag-2], b=scores[lag-1], c=scores[lag];
    if (b>=.82 && b>a && b>=c) return rate/(lag-1+.5*(a-c)/(a-2*b+c));
  }
  return 0;
}

const pause=()=>new Promise(resolve=>setTimeout(resolve,0));

// Frames every 10 ms. Analyse the stronger side of each frame so stereo
// polarity differences cannot cancel a voice. Both sides use the same marks.
export async function voiceRuns(pcm, rate, signal) {
  if (!(rate>=8000 && rate<=192000) || !pcm.length || pcm.length>2 ||
      pcm.some(ch=>ch.length!==pcm[0].length)) throw new Error('Serve una voce mono o stereo.');
  const stride=Math.max(1,Math.floor(rate/10000));
  const hz=rate/stride, width=Math.round(.04*hz), hop=Math.round(rate*.01);
  const block=new Float32Array(width), scores=new Float64Array(Math.ceil(hz/65)+2);
  const runs=[];
  let run=null;
  for (let at=0;at+width*stride<=pcm[0].length;at+=hop) {
    if (at%(hop*100)===0) {
      await pause();
      signal?.throwIfAborted();
    }
    let ch=pcm[0];
    if (pcm[1]) {
      let diff=0;
      for (let j=at;j<at+width*stride;j+=stride) diff+=pcm[1][j]**2-pcm[0][j]**2;
      if (diff>0) ch=pcm[1];
    }
    // Average before decimation. Work at full rate for the actual edit.
    for (let j=0,k=at;j<width;j++) {
      let sum=0;
      for (let d=0;d<stride;d++) sum+=ch[k++];
      block[j]=sum/stride;
    }
    const freq=detect(block,hz,scores);
    if (!freq) { run=null; continue; }
    if (!run || Math.abs(Math.log2(freq/run.hz.at(-1)))>.45) {
      run={start:at+Math.round(width*stride/2),hop,hz:[]};
      runs.push(run);
    }
    run.hz.push(freq);
  }
  return runs.filter(r=>r.hz.length>=6);
}

function shifts(hz, notes, {amount,naturalness,retune_ms}) {
  const midi=hz.map(v=>69+12*Math.log2(v/440));
  const speed=retune_ms ? 1-Math.exp(-10/retune_ms) : 1;
  let previous=0;
  return midi.map((pitch,i)=>{
    // At higher naturalness, tune the centre of the note and let vibrato
    // survive. Do not average across a switch to another scale degree.
    const centre=[midi[i-1]??pitch,pitch,midi[i+1]??pitch].sort((a,b)=>a-b)[1];
    const target=notes.reduce((a,b)=>Math.abs(a-centre)<=Math.abs(b-centre) ? a : b);
    let sum=0,n=0;
    for (let j=Math.max(0,i-8);j<=Math.min(i+8,midi.length-1);j++) {
      if (Math.abs(midi[j]-target)<.65) { sum+=midi[j]; n++; }
    }
    const aim=pitch+(n ? sum/n-pitch : 0)*naturalness;
    const shift=Math.max(-1,Math.min(1,target-aim))*amount;
    return previous=i ? previous+speed*(shift-previous) : shift;
  });
}

// Interpolate time at each complete cycle of the integrated frequency.
function marks(hz,hop,rate) {
  const result=[0];
  let phase=0;
  for (let i=1;i<hz.length;i++) {
    const cycles=(hz[i-1]+hz[i])*.5*hop/rate;
    while (result.length<phase+cycles) result.push(Math.round((i-1+(result.length-phase)/cycles)*hop));
    phase+=cycles;
  }
  return result;
}

function retune(pcm,out,rate,{start,hop,hz},delta) {
  const src=marks(hz,hop,rate), dst=marks(hz.map((v,i)=>v*2**(delta[i]/12)),hop,rate);
  const length=(hz.length-1)*hop, weight=new Float32Array(length);
  for (const ch of out) ch.fill(0,start,start+length);
  let idx=0;
  for (const d of dst) {
    while (idx+1<src.length && d-src[idx]>src[idx+1]-d) idx++;
    const s=src[idx], radius=Math.round(rate/hz[Math.round(s/hop)]);
    const end=Math.min(radius,length-s,length-d);
    for (let k=Math.max(-radius,-s,-d);k<end;k++) {
      const win=.5+.5*Math.cos(Math.PI*k/radius);
      weight[d+k]+=win;
      for (let c=0;c<out.length;c++) out[c][start+d+k]+=pcm[c][start+s+k]*win;
    }
  }
  for (let i=0;i<length;i++) {
    const wet=Math.min(1,i/(.012*rate),(length-1-i)/(.012*rate))*Math.min(1,weight[i]*4);
    for (let c=0;c<out.length;c++) {
      out[c][start+i]=out[c][start+i]*wet/Math.max(1e-9,weight[i])+(1-wet)*pcm[c][start+i];
    }
  }
  return length/rate;
}

export async function tuneVoice(pcm,rate,options={},signal,profile=null) {
  const cfg={key:'C',scale:'chromatic',amount:.65,naturalness:.6,retune_ms:60,...options};
  const {key,scale,amount,naturalness,retune_ms}=cfg;
  if (!keys.includes(key) || !Object.hasOwn(scales,scale) ||
      ![amount,naturalness,retune_ms].every(Number.isFinite) || amount<0 || amount>1 ||
      naturalness<0 || naturalness>1 || retune_ms<0 || retune_ms>500) throw new Error('Parametri di intonazione non validi.');
  const notes=Array.from({length:128},(_,i)=>i).filter(i=>scales[scale].includes((i-keys.indexOf(key)+12)%12));
  const runs=profile || await voiceRuns(pcm,rate,signal);
  const channels=pcm.map(ch=>ch.slice());
  let seconds=0,last=0;
  for (const run of runs) {
    if (run.start-last>rate*3) { await pause(); last=run.start; }
    signal?.throwIfAborted();
    const delta=shifts(run.hz,notes,cfg);
    if (delta.some(v=>Math.abs(v)>=.01)) seconds+=retune(pcm,channels,rate,run,delta);
  }
  return {channels,seconds,runs};
}
