import {test} from 'node:test';
import assert from 'node:assert/strict';
import {skyMap,paintSky,home,navigate,project,unproject,inside} from '../../../src/roccia_music/studio/web/js/cielo.js';

const area={x0:54,x1:1386,y0:130,y1:646};
const bank=Array.from({length:5843},(_,i)=>({x:.4,y:.8,ref:'sound-'+i,category:i%2?'bass':'drums'}));

test('one slot per sound even with identical measurements, independent of order and category',()=>{
  const {points}=skyMap(bank,area);
  const other=skyMap([...bank].reverse().map(s=>({...s,category:'synth'})),area);
  assert.equal(points.size,bank.length);
  assert.equal(new Set([...points.values()].map(({x,y})=>x+','+y)).size,bank.length);
  assert.equal(new Set([...points.values()].map(p=>p.color)).size,2);
  for (const [ref,p] of points) {
    assert.ok(inside(p,area));
    assert.equal(p.x,other.points.get(ref).x);
    assert.equal(p.y,other.points.get(ref).y);
  }
});

test('zoom and simultaneous pan preserve the grabbed point, reset is exact and extreme pans do not lose the cloud',()=>{
  const a={x:582,y:360},b={x:673,y:441};
  const cam=navigate(area,home,a,b,4,true);
  assert.deepEqual(project(a,cam),b);
  assert.deepEqual(unproject(b,cam),a);
  assert.equal(navigate(area,cam,b,b,.025,true),home);
  const sky=skyMap(bank,area);
  for(const x of [-1e6,1e6]) for(const y of [-1e6,1e6]) {
    const stop=navigate(area,cam,a,{x,y},90,true);
    assert.equal(stop.z,16);
    assert.ok([...sky.points.values()].some(p=>inside(project(p,stop),area)));
  }
});

test('all points painted at overview, cached on idle frames, bounded retina canvas and culling at high zoom',t=>{
  let fills=0;
  const ctx={setTransform(){},clearRect(){},beginPath(){},arc(){},fill(){fills++}};
  const canvas={getContext:()=>ctx};
  const previous=globalThis.document;
  globalThis.document={createElement:()=>canvas};
  t.after(()=>{globalThis.document=previous});
  const sky=skyMap(bank,area);
  const G={w:1440,h:800,dpr:2,ctx:{drawImage(){}}};
  const active=new Set(sky.points.keys());
  paintSky(G,sky,active);
  const total=fills;
  assert.ok(total>=bank.length);
  paintSky(G,sky,active);
  assert.equal(fills,total);
  const p={x:720,y:388};
  paintSky(G,sky,active,navigate(area,home,p,p,16,true));
  assert.ok(fills>total && fills-total<total/10);
  assert.equal(canvas.width*canvas.height,1440*800*4);
});

test('only results are painted, and deep navigation keeps even a single match reachable',t=>{
  const sky=skyMap(bank,area);
  const a={x:720,y:390},p=sky.points.get('sound-73');
  const stop=navigate(area,home,a,{x:1e6,y:-1e6},16,[p]);
  assert.ok(inside(project(p,stop),area));
  const arcs=[];
  const ctx={setTransform(){},clearRect(){},beginPath(){},arc(x,y){arcs.push([x,y])},fill(){}};
  const previous=globalThis.document;
  globalThis.document={createElement:()=>({getContext:()=>ctx})};
  t.after(()=>{globalThis.document=previous});
  paintSky({w:1440,h:800,ctx:{drawImage(){}}},sky,new Set(['sound-73']));
  assert.ok(arcs.length>0 && arcs.every(([x,y])=>x===p.x && y===p.y));
});

import {waveY} from '../../../src/roccia_music/studio/web/js/cielo.js';
test('travel stays below two pixels and stops at the cursor, at zoom and with reduced motion',t=>{
  const ctx={setTransform(){},clearRect(){},beginPath(){},arc(){},fill(){}};
  const previous=globalThis.document;
  globalThis.document={createElement:()=>({getContext:()=>ctx})};
  t.after(()=>{globalThis.document=previous});
  const sky=skyMap(bank,area), all=new Set(sky.points.keys());
  const G={w:1440,h:800,dpr:2,ctx:{drawImage(){}}};
  paintSky(G,sky,all,home,null,false,720);
  assert.ok(Math.max(...sky.wave)>1 && Math.min(...sky.wave)<-1);
  assert.ok(sky.wave.every(y=>Math.abs(y)<2));
  assert.equal(waveY(sky,720),0);
  paintSky(G,sky,all,home,null,true);
  assert.equal(waveY(sky,120),0);
  const p={x:720,y:390};
  paintSky(G,sky,all,navigate(area,home,p,p,2,true));
  assert.equal(waveY(sky,120),0);
});
