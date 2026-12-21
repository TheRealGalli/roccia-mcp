import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bands, settings, relief, deform, pickVertex, pickBand, paintRelief } from '../../../src/roccia_music/studio/web/js/frequenze.js';

const L = {x0:10,x1:610,cx:310,cy:200,hh:120,labels:370};
const levels = [.35,.58,.2,.6];
const edits = settings([]);
const mesh = relief(L, levels, edits);

test('all 24 visible crest dots can be picked separately, including the first tip, never the closing column', () => {
  for (let j=0;j<24;j++) assert.equal(pickVertex(mesh,mesh.cols[j][0]),j);
  const a = mesh.cols[0][0], b = mesh.cols[1][0];
  assert.equal(pickVertex(mesh,{x:a.x-12,y:a.y}),0);
  assert.equal(pickVertex(mesh,{x:a.x-12.1,y:a.y}),-1);
  assert.equal(pickVertex(mesh,{x:b.x-1,y:b.y},90),1);
  assert.equal(pickVertex(mesh,mesh.cols[24][0],1),-1);
  assert.equal(pickVertex(null,a),-1);
  assert.equal(pickVertex(mesh,null),-1);
});

test('each offset affects just its column, positive dy lifts it and zero restores the undeformed original', () => {
  const original = structuredClone(mesh);
  for (let j=0;j<24;j++) {
    const result = deform(mesh,{[j]:{dx:3,dy:6}});
    const a = mesh.cols[j][0], p = result.cols[j][0];
    assert.equal(p.x,a.x+3);
    assert.equal(p.y,a.y-6);
    assert.equal(pickVertex(result,p),j);
    assert.equal(result.cols[j+1],mesh.cols[j+1]);
    if (j > 0) {
      assert.equal(result.cols[j-1],mesh.cols[j-1]);
      assert.equal(result.cols[j][4].y,mesh.cols[j][4].y);
    } else assert.ok(result.cols[0].every(v => v.y === p.y));
    assert.deepEqual(deform(mesh,{[j]:{dx:0,dy:0}}),original);
  }
  assert.deepEqual(deform(mesh,Array.from({length:24},()=>({dx:0,dy:0}))),mesh);
  assert.deepEqual(mesh,original);
  const down = deform(mesh,[{dx:-500,dy:-45}]);
  assert.equal(down.cols[0][0].y,L.cy+45);
  assert.equal(down.cols[0][0].x,mesh.left-.43*mesh.span/24);
  assert.equal(pickBand(down,down.cols[0][0]),0);
});

test('the cut remains visible below a low crest and the limits match the actual grip', () => {
  const original = relief(L,[0,0,0,0],edits);
  const j = 6;
  const maxDx = .43*mesh.span/24;
  const offset = {dx:900,dy:-900};
  const cut = deform(original,{[j]:offset}).cols[j];
  assert.ok(cut[0].y > original.cols[j][4].y);
  assert.ok(cut[4].y > cut[0].y);
  assert.equal(cut[0].y,original.cols[j][0].y+.45*L.hh);
  assert.equal(cut[0].x,original.cols[j][0].x+maxDx);
  const lift = deform(original,{[j]:{dx:-900,dy:900}}).cols[j];
  assert.equal(lift[0].y,original.cols[j][0].y-.45*L.hh);
  assert.equal(lift[0].x,original.cols[j][0].x-maxDx);
});

test('opposing edits cannot invert facets, overlap neighbours or move the fixed end', () => {
  for (const width of [94,340,1500]) {
    const layout = {...L,x1:L.x0+width};
    for (const dir of [-1,1]) {
      const shifts = bands.map((b,i) => ({hz:(i%2 ? b.min : b.max-1),db:3}));
      const original = relief(layout,levels,shifts,dir);
      const offsets = Array.from({length:24},(_,j) => ({dx:(j%2 ? dir : -dir)*9999,dy:(j%3 ? dir : -dir)*9999}));
      const result = deform(original,offsets);
      for (let j=0;j<24;j++) {
        const col = result.cols[j], p = col[0];
        assert.ok(p.x >= layout.x0 && p.x < result.cols[j+1][0].x);
        assert.ok(p.y >= L.cy-1.14*L.hh - 1e-8 && p.y <= L.cy+L.hh);
        for (let k=1;k<5;k++) assert.ok(col[k].y >= col[k-1].y && col[k].x === p.x);
        assert.equal(pickVertex(result,p),j);
      }
      assert.equal(result.cols[24],original.cols[24]);
    }
  }
});

test('the 24 dots overlay the mesh, edited vertices keep rings and the active one draws last with its origin', () => {
  const calls = [];
  const G = Object.fromEntries(['glyph','line','ring','text'].map(name=>[name,(...args)=>calls.push([name,...args])]));
  paintRelief(G,mesh,levels,edits,-1);
  assert.equal(calls.filter(([kind])=>kind==='glyph').length,24);
  calls.length=0;
  const origin = {x:23,y:32};
  paintRelief(G,mesh,levels,edits,0,null,{active:0,edited:new Set([7]),origin});
  const firstDot = calls.findIndex(([kind])=>kind==='glyph');
  assert.equal(calls.slice(firstDot).some(([kind])=>kind==='line'),false);
  assert.equal(calls.filter(([kind])=>kind==='glyph').length,24);
  const top = mesh.cols[0][0], marked = mesh.cols[7][0];
  assert.deepEqual(calls.at(-1).slice(0,3),['glyph',top.x,top.y]);
  assert.ok(calls.some(([kind,x,y])=>kind==='ring' && x===marked.x && y===marked.y));
  assert.ok(calls.some(([kind,x,y,xx,yy])=>kind==='line' && x===origin.x && y===origin.y && xx===top.x && yy===top.y));
});

import {vertexOffset} from '../../../src/roccia_music/studio/web/js/frequenze.js';
test('every crest keeps visible travel in both axes at maximum energy and wide boosts',()=>{
  const loud=relief(L,[1,1,1,1],bands.map(b=>({hz:b.max-1,db:9})),0,12,Array(20).fill(.6));
  for (let j=0;j<24;j++) {
    let last=loud.cols[j][0];
    for (const amount of [.25,.5,.75,1]) {
      const o=vertexOffset(loud,j,{x:amount,y:amount});
      const next=deform(loud,{[j]:o}).cols[j][0];
      assert.ok(next.x>last.x && next.y<last.y);
      assert.ok(next.y>=L.cy-1.14*L.hh-1e-8);
      last=next;
    }
  }
});

import {mirrorRelief} from '../../../src/roccia_music/studio/web/js/frequenze.js';
test('a macro stroke opens the opposite side by the same amount, with smooth local shoulders',()=>{
  const points=Array.from({length:24},()=>({x:0,y:0}));
  const before=mirrorRelief(mesh,points);
  points[8].y=.47;
  const after=mirrorRelief(mesh,points);
  const delta=j=>before.cols[j][0].y-after.cols[j][0].y;
  assert.ok(delta(8)>delta(9) && delta(9)>delta(10) && delta(10)>0);
  assert.equal(delta(17),0);
  assert.ok(Math.abs(delta(8)-(after.cols[8][4].y-before.cols[8][4].y))<1e-8);
});
