import test from 'node:test';
import assert from 'node:assert/strict';
import {handheld,localEditor} from '../../../src/roccia_music/studio/web/js/entry.js';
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

test('first gesture unlocks without downloading; entering starts exactly one voice',async t=>{
  const {player,fetched,starts,states}=setup(t);
  let resumes=0;
  globalThis.AudioContext.prototype.resume=function(){resumes++;this.state='running';};
  await player.unlock();
  assert.equal(resumes,1);
  assert.deepEqual(fetched,[]);
  assert.equal(player.active,false);
  await player.enter(2);
  await player.enter(2);
  assert.equal(resumes,1);
  assert.deepEqual(fetched,['demo/supercastle-3.mp3']);
  assert.equal(starts.length,2);
  assert.equal(states.at(-1),'playing');
});

test('blocked autoplay never fetches, unlock uses latest slide, pause survives scrolling',async t=>{
  const {player,fetched,starts,states}=setup(t);
  let allowed=false;
  globalThis.AudioContext.prototype.resume=function(){
    if(!allowed) return Promise.reject(new DOMException('Gesture required','NotAllowedError'));
    this.state='running';
  };
  await player.enter(0);
  assert.equal(player.blocked,true);
  assert.equal(player.active,false);
  assert.equal(states.at(-1),'blocked');
  await player.enter(3);
  assert.deepEqual(fetched,[]);
  allowed=true;
  await player.unlock();
  assert.equal(player.index,3);
  assert.equal(starts.length,2);
  player.pause();
  await player.enter(1);
  player.leave();
  await player.enter(1);
  await player.unlock();
  assert.equal(states.at(-1),'paused');
  assert.equal(starts.length,2);
  await player.play(1);
  assert.equal(player.index,1);
});

test('a permanently suspended autoplay can be retried with a tap',async t=>{
  const {player,fetched,states}=setup(t);
  globalThis.AudioContext.prototype.resume=()=>new Promise(()=>{});
  await player.enter(1);
  assert.equal(states.at(-1),'blocked');
  assert.deepEqual(fetched,[]);
  globalThis.AudioContext.prototype.resume=function(){this.state='running';};
  await player.play(1);
  assert.equal(player.blocked,false);
  assert.equal(player.index,1);
});

test('leaving during a pending load cannot start audio in the background',async t=>{
  let finish,request;
  const waiting=new Promise(resolve=>request=resolve);
  const bytes=new Promise(resolve=>finish=resolve);
  const {player,starts,states}=setup(t);
  globalThis.fetch=async()=>{request();return {ok:true,arrayBuffer:()=>bytes};};
  const loading=player.enter(0);
  await waiting;
  player.leave();
  finish('demo/supercastle-1.mp3');
  await loading;
  assert.equal(starts.length,0);
  assert.equal(states.at(-1),'paused');
  await player.enter(0);
  assert.equal(player.index,0);
});

test('exit fades, freezes after the fade and re-enters at the same musical instant',async t=>{
  const {player,clock,starts,levels}=setup(t);
  await player.enter(0);
  clock.time+=3;
  const before=player.position();
  player.leave();
  assert.deepEqual(levels[0].at(-1),[0,clock.time+.18]);
  clock.time+=4;
  assert.ok(Math.abs(player.position()-before-.18)<1e-6);
  await player.enter(1);
  const incoming=starts.at(-2).track.buffer.getChannelData()[0];
  assert.ok(Math.abs(incoming+(before+.18)/duration)<.0001);
  clock.time+=3;
  const again=player.position();
  player.leave();
  clock.time+=.06;
  await player.enter(2);
  assert.ok(Math.abs(player.position()-again-.06-.028)<1e-6);
});

test('tap during a pending autoplay unlocks instead of toggling to pause',async t=>{
  const {player,starts}=setup(t);
  let resolve;
  globalThis.AudioContext.prototype.resume=function(){
    this.state='suspended';
    return new Promise(r=>resolve=r);
  };
  const automatic=player.enter(0);
  assert.equal(player.active,false);
  globalThis.AudioContext.prototype.resume=function(){this.state='running';};
  await player.play(0);
  resolve();
  await automatic;
  assert.equal(player.active,true);
  assert.equal(starts.length,2);
});

test('Narrow local Mac and Windows windows remain editable without replacing the public mobile site',()=>{
  const laptop={platform:'Win32',maxTouchPoints:10,userAgent:'Windows NT 10.0'};
  const mac={platform:'MacIntel',userAgent:'Macintosh',maxTouchPoints:0};
  assert.ok(localEditor({protocol:'file:'},laptop,false));
  assert.ok(localEditor({hostname:'127.0.0.1'},mac,false));
  assert.ok(!localEditor({protocol:'file:'},{...mac,maxTouchPoints:5},false));
  assert.ok(!localEditor({hostname:'localhost'},laptop,true));
  assert.ok(!localEditor({hostname:'rocciamcp.com'},mac,false));
});
