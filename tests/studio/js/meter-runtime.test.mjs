import test from 'node:test';
import assert from 'node:assert/strict';
import {monitorMix} from '../../../src/roccia_music/studio/web/js/spettro-voce.js';
import {createAudio} from '../../../src/roccia_music/studio/web/js/audio.js';

test('meter batches identical coloured dots, including release and a mid-release restart', t=>{
  globalThis.window={devicePixelRatio:2};
  t.after(()=>{delete globalThis.window; delete globalThis.Path2D;});
  class Path {
    dots=[];
    moveTo(x,y){ this.start=[x,y]; }
    arc(x,y,r){
      assert.deepEqual(this.start,[x+r,y]);
      this.dots.push([x,y,r]);
    }
  }
  function draw(batch){
    globalThis.Path2D=batch ? Path : undefined;
    let dots=[], fills=0;
    const ctx={
      setTransform(){}, clearRect(){dots=[];}, beginPath(){},
      arc(x,y,r){dots.push([x,y,r,this.fillStyle]);},
      fill(path){
        fills++;
        if (path) for (const pt of path.dots) dots.push([...pt,this.fillStyle]);
      },
    };
    const canvas={clientWidth:420,clientHeight:44,getContext:()=>ctx};
    return [[1,.4,.7],[1,1,1],[0,0,.8],null,null,[.3,.5,1],null,null].map((peaks,i)=>{
      fills=0;
      monitorMix(canvas,!!peaks,()=>peaks,null,[0,20,40,60,420,460,500,1300][i]);
      if (batch) assert.ok(fills<=4);
      else assert.equal(fills,dots.length);
      return dots.sort();
    });
  }
  assert.deepEqual(draw(true),draw(false));
});

test('one stereo analyser pair per populated channel group with no extra nodes on later frames', async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  let meters=0, rewires=0;
  const param=()=>({setTargetAtTime(){},setValueAtTime(){},linearRampToValueAtTime(){},cancelScheduledValues(){}});
  const node=()=>({gain:param(),playbackRate:param(),connect(){rewires++;},disconnect(){rewires++;},stop(){}});
  class Context {
    currentTime=0;
    state='running';
    sampleRate=16;
    createGain=node;
    createChannelSplitter=node;
    createChannelMerger=node;
    createAnalyser(){
      const n=meters++;
      return {...node(),frequencyBinCount:2048,getFloatFrequencyData(b){b.fill(n);},getFloatTimeDomainData(b){b.fill(n%2 ? -.6 : .1);}};
    }
    createBiquadFilter=()=>({...node(),Q:{},frequency:param()});
    createConvolver=node;
    createBuffer=()=>({getChannelData:()=>new Float32Array(42)});
    createDynamicsCompressor=()=>({...node(),threshold:{},knee:{},ratio:{},attack:{},release:{}});
    async decodeAudioData(ref){
      return {ref,duration:2,sampleRate:16,numberOfChannels:1,getChannelData:()=>new Float32Array(32).fill(1)};
    }
  }
  globalThis.window={AudioContext:Context};
  const api={readSound:async ref=>ref};
  const state={liveOnly:true,project:{p:'p',versioni:[{nome:'v1'}]}};
  const audio=createAudio({state,services:{api},set:patch=>Object.assign(state,patch),emit(){},on(){}});
  t.after(()=>{audio.update(null);delete globalThis.window;});
  const tracks=['one','two'].map(id=>({id,kind:'stem',ref:'stem.wav',loops:[{bar:0,toBar:1}]}));
  const model={project:'p',version:'v1',barS:2,bars:1,stepS:.125,tracks};
  await audio.load(model);
  const start=meters;
  for(let i=0;i<5;i++) assert.deepEqual(audio.mixPeaks(),[Math.fround(.6),0,0]);
  assert.equal(meters-start,2);
  audio.releaseMixTaps();
  audio.releaseMixTaps();
  assert.deepEqual(audio.mixPeaks(),[Math.fround(.6),0,0]);
  assert.equal(meters-start,4);
  const lanes = tracks.concat(['voce','voce-2'].map(id=>({...tracks[0],id,bus:'voce'})));
  audio.update({...model,tracks:lanes});
  audio.mixPeaks();
  const baseline=rewires;
  const channels=new Set();
  for (const ids of [['one','two'],['voce'],['voce-2'],['one','two']]) {
    channels.add(audio.spectrum(ids).left[0]);
    audio.releaseSpectrum();
    audio.mixPeaks();
  }
  assert.equal(channels.size,3);
  assert.equal(rewires,baseline);
});
