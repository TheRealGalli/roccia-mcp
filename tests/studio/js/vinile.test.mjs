import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom-stub.mjs';
import { drawVinyl, playRecord } from '../../../src/roccia_music/studio/web/js/vinile.js';

function pixels() {
  return {
    createImageData: (w,h)=>({data:new Uint8ClampedArray(w*h*4),width:w,height:h}),
    putImageData(image) { this.image=image; },
  };
}

test('the record is drawn in greys with transparent corners and a spindle hole',()=>{
  const ctx=pixels(), n=160;
  drawVinyl({width:n,height:n,getContext:()=>ctx});
  const {data}=ctx.image;
  const alpha=(x,y)=>data[(y*n+x)*4+3];
  assert.equal(alpha(0,0),0);
  assert.equal(alpha(n/2,n/2),0);
  const values=new Set();
  for (let i=0;i<data.length;i+=4) {
    if (!data[i+3]) continue;
    assert.equal(data[i],data[i+1]);
    assert.equal(data[i],data[i+2]);
    values.add(data[i]);
  }
  assert.ok(values.size>10);
  assert.equal(alpha(n/4,n/2),255);
});

async function openRecord(t) {
  const dom=installDom({width:200,height:200});
  t.after(()=>dom.stop());
  const dialog=new dom.El('dialog');
  document.querySelector=()=>null;
  document.createElement=()=>dialog;
  document.body.append=el=>document.body.appendChild(el);
  dialog.showModal=()=>{dialog.open=true;};
  dom.El.prototype.setAttribute=function(k,v){this[k]=v;};
  dom.El.prototype.getContext=pixels;
  globalThis.matchMedia=()=>({matches:true});
  globalThis.cancelAnimationFrame=clearTimeout;
  let media;
  globalThis.Audio=class {
    constructor(){media=this;this.paused=true;this.currentTime=0;this.duration=120;}
    async play(){this.paused=false;this.onplay();}
    pause(){this.paused=true;this.onpause();}
    removeAttribute(){}
    load(){}
  };
  const store={state:{project:{p:'demo'}},services:{audio:{},api:{readFile:async()=>new Uint8Array()}},on:()=>()=>{}};
  await playRecord(store,{nome:'v1',render:{mix:'mix.wav'}},'Master');
  t.after(()=>dialog.onclose());
  media.onloadedmetadata();
  assert.match(dialog.innerHTML,/<canvas[^>]*disc-face/);
  assert.doesNotMatch(dialog.innerHTML,/<(?:img|image|clipPath)\b|deck-wand/);
  const ring=dialog.querySelector('.disc-ring');
  const pointer=(type,x,y)=>ring['on'+type]({
    type,pointerId:1,pointerType:'touch',isPrimary:true,button:0,clientX:x,clientY:y,timeStamp:1,preventDefault(){},
  });
  const key=key=>dialog.onkeydown({target:ring,key,preventDefault(){},stopPropagation(){}});
  return {media,ring,pointer,key,dialog};
}

test('the bare record pauses by touch and its rim scrubs the master in both directions',async t=>{
  const {media,ring,pointer,dialog,key}=await openRecord(t);
  pointer('pointerdown',100,100);
  pointer('pointerup',100,100);
  assert.equal(media.paused,true);
  pointer('pointerdown',193,100);
  pointer('pointerup',193,100);
  assert.ok(Math.abs(media.currentTime-30)<1e-8);
  pointer('pointerdown',193,100);
  pointer('pointermove',100,193);
  assert.equal(Number(ring['aria-valuenow']),60);
  assert.equal(dialog.querySelector('.disc-position').style.transform,'rotate(0.5turn)');
  pointer('pointerup',100,193);
  assert.equal(media.currentTime,60);
  pointer('pointerdown',100,193);
  // Mobile Safari may deliver the final movement only on release.
  pointer('pointerup',193,100);
  assert.ok(Math.abs(media.currentTime-30)<1e-8);
  assert.equal(media.paused,true);
  pointer('pointerdown',100,100);
  pointer('pointerup',100,100);
  assert.equal(media.paused,false);
  pointer('pointerdown',193,100);
  pointer('pointermove',100,193);
  pointer('pointercancel',100,193);
  assert.ok(Math.abs(media.currentTime-30)<1e-8);
  assert.equal(media.paused,false);
  key('End');
  pointer('pointerdown',100,7);
  pointer('pointerup',100,7);
  assert.equal(media.currentTime,120,'touching the marker at the seam does not rewind');
});

test('a fast reverse turn follows coalesced points and commits even on lost pointer capture',async t=>{
  const {media,ring,pointer}=await openRecord(t);
  media.currentTime=110;
  // Three quarters of a counterclockwise turn in one event, starting inside the rim.
  pointer('pointerdown',100,25);
  ring.onpointermove({pointerId:1,pointerType:'mouse',timeStamp:20,
    getCoalescedEvents:()=>[[25,100],[100,175],[175,100]].map(([clientX,clientY])=>({clientX,clientY}))});
  assert.equal(Number(ring['aria-valuenow']),20);
  pointer('lostpointercapture',0,0);
  assert.ok(Math.abs(media.currentTime-20)<1e-8);
  assert.equal(media.paused,false);
  pointer('pointerup',0,0);
  assert.ok(Math.abs(media.currentTime-20)<1e-8);
});

test('a delayed MP3 clock never rewinds the marker or resumes playback from a superseded seek',async t=>{
  const {media,ring,pointer,key}=await openRecord(t);
  let clock=110;
  const requests=[];
  Object.defineProperty(media,'currentTime',{
    get:()=>clock, set:v=>{media.seeking=true;requests.push(Number(v.toFixed(5)));},
  });
  const settle=time=>{clock=time;media.seeking=false;media.onseeked();};
  const tap=()=>{pointer('pointerdown',100,100);pointer('pointerup',100,100);};
  tap(); // pause
  pointer('pointerdown',100,25);
  pointer('pointermove',25,100);
  pointer('pointermove',100,175);
  pointer('pointerup',175,100);
  assert.deepEqual(requests,[20]);
  tap(); // play while the decoder is still seeking
  media.ontimeupdate();
  assert.equal(Number(ring['aria-valuenow']),20);
  assert.equal(media.paused,true);
  key('ArrowLeft');
  assert.deepEqual(requests,[20,15]);
  media.onseeked(); // old event while new seek is in flight
  assert.equal(media.paused,true);
  settle(20); // old clock even though seeking has gone false
  assert.deepEqual(requests,[20,15,15]);
  assert.equal(Number(ring['aria-valuenow']),15);
  assert.equal(media.paused,true);
  settle(15);
  assert.equal(media.paused,false);
  key('ArrowRight');
  tap(); // cancel the scheduled restart
  settle(20);
  assert.equal(media.paused,true);
  assert.equal(Number(ring['aria-valuenow']),20);
});

test('a failed seek retries once, never plays the stale audio, then lets the user retry',async t=>{
  const {media,key,ring,dialog}=await openRecord(t);
  let clock=110, writes=0;
  Object.defineProperty(media,'currentTime',{
    get:()=>clock, set:()=>{media.seeking=true;writes++;},
  });
  const settle=()=>{media.seeking=false;media.onseeked();};
  key('Home');
  settle();
  settle();
  assert.equal(writes,2);
  assert.equal(media.paused,true);
  assert.equal(Number(ring['aria-valuenow']),0);
  assert.match(dialog.querySelector('output').textContent,/riprovare/);
  key(' ');
  clock=0;
  settle();
  assert.equal(media.paused,false);
  key('ArrowRight');
  dialog.open=false;
  clock=5;
  settle();
  assert.equal(media.paused,true,'closing the dialog suppresses a late resume');
});
