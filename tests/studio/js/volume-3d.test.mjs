import test from 'node:test';
import assert from 'node:assert/strict';
import {profileOf} from '../../../src/roccia_music/studio/web/js/profilo.js';
import {createCloud} from '../../../src/roccia_music/studio/web/js/nuvola.js';
import {solidMesh,drawSolid,pickSurface} from '../../../src/roccia_music/studio/web/js/solido.js';
import {settings,relief,deform,paintRelief,pickVertex,threadMesh} from '../../../src/roccia_music/studio/web/js/frequenze.js';

const L={x0:50,x1:1150,cx:600,cy:260,hh:180,labels:500};
const pcm=Float32Array.from({length:12000},(_,i)=>Math.sin(i*.07)*Math.exp(-i/4000));
const rings=profileOf({length:pcm.length,sampleRate:48000,numberOfChannels:1,getChannelData:()=>pcm});
function surface() {
  const beads=[],lines=[],colors=new Set();
  const ctx={
    save(){},restore(){},beginPath(){},moveTo(){},
    arc(x,y,r){beads.push({x,y,r});},
    fill(){colors.add(this.fillStyle);},
  };
  return {ctx,beads,colors,lines,glyph(){},text(){},ring(){},line(...args){lines.push(args);}};
}

test('PCM cloud collapses to one thread, plays a hit and leaves no moving particles after stop',()=>{
  const paint=createCloud();
  function frame(input) {
    const G=surface();
    paint(G,L,rings,{},input);
    return G;
  }
  const first=frame({playing:false});
  assert.equal(first.beads.length,0);
  assert.equal(new Set(first.lines.map(line=>line[4])).size,4);
  assert.ok(first.lines.every(([,y,,end])=>y===L.cy && end===L.cy));
  const hit=frame({playing:false,progress:.25});
  assert.ok(hit.beads.length>1000);
  assert.ok(hit.colors.has('#ff7432'));
  assert.deepEqual(frame({playing:false,seconds:20}).lines,first.lines);
  const a=frame({playing:true,seconds:1}), b=frame({playing:true,seconds:2});
  assert.notDeepEqual(a.beads[0],b.beads[0]);
  assert.ok(a.beads.length<9000);
});

test('projected particles stay on the editable surface for 1, 2 and 4 tracks',()=>{
  for (const n of [1,2,4]) {
    const layers=Array.from({length:n},(_,i)=>({rings,values:{pan:-.15,coda:1-i*.17}}));
    const mesh=solidMesh(L,layers);
    const G=surface();
    drawSolid(G,mesh,layers,null,null);
    assert.ok(G.beads.length>500);
    const owners=new Set();
    for (const p of G.beads) {
      assert.ok(Number.isFinite(p.x+p.y+p.r));
      const hit=pickSurface(mesh,p,.001);
      assert.ok(hit);
      owners.add(hit.owner);
    }
    assert.equal(owners.size,n);
  }
});

test('all 24 EQ controls remain selectable on the thread and the stereo bins change the surface',()=>{
  const levels=[.8,.56,.47,.23], edits=settings([]);
  const mesh=deform(relief(L,levels,edits),{6:{dx:9,dy:23}});
  const flat=threadMesh(mesh);
  for (let j=0;j<24;j++) {
    assert.equal(pickVertex(flat,{x:mesh.cols[j][0].x,y:L.cy}),j);
    assert.equal(flat.cols[j][0].y,L.cy);
  }
  const left=new Float32Array(2048).fill(-Infinity), right=new Float32Array(2048).fill(-28);
  const draw=(m,l,r)=>{
    const G=surface();
    paintRelief(G,m,levels,edits,-1,null,{fft:{left:l,right:r,binHz:12}});
    return G.beads;
  };
  assert.deepEqual(draw(flat,left,right),[]);
  assert.notDeepEqual(draw(mesh,left,right),draw(mesh,right,left));
});

test('dragging reduces particle count while preserving the full set of anchors',()=>{
  const levels=[.8,.9,.85,.77], edits=settings([]);
  const mesh=deform(relief(L,levels,edits),{});
  function frame(interactive) {
    const G=surface(),anchors=[];
    G.glyph=(x,y,ch)=>{ if (ch==='●') anchors.push([x,y]); };
    paintRelief(G,mesh,levels,edits,-1,null,{interactive});
    return {particles:G.beads.length,anchors};
  }
  const drag=frame(true),rest=frame(false);
  assert.ok(drag.particles>500 && drag.particles<rest.particles*.7);
  assert.equal(drag.anchors.length,24);
  assert.deepEqual(drag.anchors,rest.anchors);
});
