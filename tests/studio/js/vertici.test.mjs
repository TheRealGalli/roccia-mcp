import test from 'node:test';
import assert from 'node:assert/strict';
import { createVertices, vertexHz, bells } from '../../../src/roccia_music/studio/web/js/vertici.js';
import { bands } from '../../../src/roccia_music/studio/web/js/frequenze.js';

const wide = eq => eq;
const base = [[155,1,1]];
const voice = {index:0,id:'lead',family:'voice',track:{ref:'x',eq:base}};
const kick = {index:1,id:'kick',family:'kick',track:{ref:'y',eq:[]}};
const restore = (eq,state) => {
  const arr = JSON.parse(JSON.stringify({meta:{roccia_vertices:{lead:state}}}));
  return createVertices([{...voice,track:{ref:'x',eq}},kick],arr);
};

test('six distinct vertices per band, both axes audible, neutral bypasses EQ', () => {
  for (let j=0;j<24;j++) {
    const {min,max} = bands[Math.floor(j/6)];
    assert.ok(vertexHz(j,-1)>=min && vertexHz(j,1)<=max);
    if (j) assert.ok(vertexHz(j,-1)>vertexHz(j-1,1));
    assert.deepEqual(bells(j,{x:0,y:0},'sample'),[]);
    const [l,h] = bells(j,{x:.5,y:0},'voice');
    assert.ok(l[1]<0 && h[1]>0 && l[0]<h[0]);
    assert.ok(bells(j,{x:0,y:-1},'voice')[0][1]<0);
    assert.notDeepEqual(bells(j,{x:0,y:1},'voice'),bells(j,{x:0,y:1},'kick'));
  }
});

test('group edit keeps different starting points, no duplicate EQ after reload', () => {
  const single = createVertices([voice],{});
  single.set(3,{x:.3,y:.1});
  const {eq,state} = single.patch(voice,wide);
  const group = restore(eq,state);
  group.set(3,{x:.2,y:.1});
  const leadPatch = group.patch(voice,wide);
  assert.deepEqual(leadPatch.state.points[3],{x:.5,y:.2});
  assert.deepEqual(group.patch(kick,wide).state.points[3],{x:.2,y:.1});
  assert.equal(leadPatch.eq.length,3);
  group.reset();
  assert.deepEqual(group.patch(voice,wide),{eq,state});
  const v = createVertices([{...voice,track:{ref:'x',eq}}],{meta:{roccia_vertices:{lead:state}}});
  v.set(3,{x:0,y:0});
  assert.deepEqual(v.patch(voice,wide),{eq:base,state:null});
  const external = [...eq,[880,-2,1.3]];
  assert.deepEqual(restore(external,state).patch(voice,wide),{eq:external,state:null});
});
