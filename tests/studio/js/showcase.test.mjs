import test from 'node:test';
import assert from 'node:assert/strict';
import {handheld} from '../../../src/roccia_music/studio/web/js/entry.js';
import {createPlayer,duration} from '../../../scripts/showcase/loops.js';

test('iPad with desktop UA stays in the showcase, a regular Mac can edit',()=>{
  const mac={platform:'MacIntel',userAgent:'Mozilla/5.0 (Macintosh)'};
  const fine=()=>({matches:false});
  assert.equal(handheld({...mac,maxTouchPoints:5},fine),true);
  assert.equal(handheld({...mac,maxTouchPoints:0},fine),false);
  assert.equal(handheld({userAgent:'Android'},fine),true);
  assert.equal(handheld({},()=>({matches:true})),true);
});

function setup(t, files={}, embedded=null) {
  const starts=[],states=[],fetched=[],levels=[];
  const sampleRate=1000, length=Math.round(duration*sampleRate);
  const old={AudioContext:globalThis.AudioContext,document:globalThis.document,fetch:globalThis.fetch};
  const clock={time:14};
  function buffer(n) {
    const data=new Float32Array(n);
    return {getChannelData:()=>data,numberOfChannels:1,length:n,sampleRate};
  }
  globalThis.AudioContext=class {
    get currentTime(){return clock.time;}
    get sampleRate(){return 48000;}
    resume(){}
    close(){}
    createBuffer(_channels,n){return buffer(n);}
    createGain(){
      const ramps=[];
      levels.push(ramps);
      return {connect(){},disconnect(){},gain:{setValueAtTime(){},linearRampToValueAtTime(...args){ramps.push(args);},cancelScheduledValues(){}}};
    }
    createAnalyser(){return {connect(){},frequencyBinCount:512,
      getFloatTimeDomainData(x){x.fill(.125);},
      getFloatFrequencyData(x){x.fill(-Infinity); x[2]=-18; x[90]=-50;}
    };}
    createBufferSource(){return {stop(t){this.at=t;},connect(x){return x;},disconnect(){},start(at,offset){starts.push({track:this,at,offset});}};}
    decodeAudioData(bytes){
      const song=buffer(length);
      // A test ramp with a different sign in each pair of versions.
      const id=typeof bytes==='string'?Number(bytes.at(-5)):new Uint8Array(bytes)[0];
      song.getChannelData().forEach((_,i,a)=>{a[i]=(id%2?1:-1)*i/length;});
      return song;
    }
  };
  globalThis.document={getElementById(){return embedded && {textContent:JSON.stringify(embedded)};}};
  globalThis.fetch=async file=>{
    fetched.push(file);
    return {ok:true,arrayBuffer:()=>files[file]??file};
  };
  const player=createPlayer(state=>states.push(state));
  t.after(()=>{player.close();Object.assign(globalThis,old);});
  return {player,clock,starts,states,fetched,levels};
}

test('96 bars of Supercastle, phase-locked switches, seek and suspension',async t=>{
  const {player,clock,starts,states,levels}=setup(t);
  assert.ok(Math.abs(duration-96*240/136)<1/32000);
  player.seek(105.882);
  assert.equal(player.active,false);
  await player.play(0);
  assert.equal(starts.length,2);
  clock.time+=2.5;
  await player.play(1);
  assert.equal(player.index,1);
  assert.ok(Math.abs(starts[2].track.buffer.getChannelData()[0]+108.382/duration)<.0001);
  assert.ok(Math.abs(starts[0].track.at-levels[3][0][1]-.005)<1e-6);
  assert.equal(states.at(-1),'playing');
  const at=player.position();
  player.pause();
  clock.time+=20;
  await player.play(3,true);
  assert.equal(player.position(),at);
  assert.equal(player.index,-1);
  assert.deepEqual(player.bands(),[0,0,0]);
  await player.play(2);
  assert.equal(player.position(),at);
  player.seek(31);
  assert.equal(player.position(),31);
  assert.equal(player.energy(),.5);
  const [low,mid,high]=player.bands();
  assert.ok(low>high && high>mid && mid===0);
});

test('one uninterrupted window across bar 96, next window scheduled ahead',async t=>{
  const {player,clock,starts}=setup(t);
  player.seek(duration-1);
  await player.play(0);
  const first=starts[0].track.buffer.getChannelData();
  assert.ok(first[999]>.99 && first[1000]===0);
  starts[0].track.onended();
  assert.equal(starts[2].at,starts[0].at+10);
  assert.ok(Math.abs(starts[2].track.buffer.getChannelData()[0]-9/duration)<.0001);
  clock.time=starts[0].at+1.5;
  assert.ok(Math.abs(player.position()-.5)<.0001);
});

test('latest swipe wins even when an older file finishes loading late',async t=>{
  let unlock;
  const delayed=new Promise(r=>unlock=r);
  const {player,starts}=setup(t,{'demo/supercastle-4.mp3':delayed});
  await player.play(0);
  const loading=player.play(3,true);
  await player.play(2,true);
  unlock('demo/supercastle-4.mp3');
  await loading;
  assert.equal(player.index,2);
  assert.equal(starts.length,4);
  const pending=player.play(1,true);
  player.pause();
  await pending;
  assert.equal(player.active,false);
  assert.equal(starts.length,4);
});

test('standalone transport works under connect-src none',async t=>{
  const {player,fetched}=setup(t,{}, {'supercastle-1.mp3':'data:audio/mpeg;base64,SUQz'});
  await player.play(0);
  assert.equal(player.index,0);
  assert.deepEqual(fetched,[]);
  await player.play(1);
  assert.equal(player.active,false);
  assert.deepEqual(fetched,[]);
});
