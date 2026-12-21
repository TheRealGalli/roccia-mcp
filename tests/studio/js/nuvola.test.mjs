import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCloud } from '../../../src/roccia_music/studio/web/js/nuvola.js';
import { profileOf } from '../../../src/roccia_music/studio/web/js/profilo.js';
import { sections, solidMesh, pickSurface, drawSolid } from '../../../src/roccia_music/studio/web/js/solido.js';

const profile = pcm => profileOf({ sampleRate: 48000, getChannelData: () => pcm });
function cycles(hz) {
  return profile(Float32Array.from({ length: 4800 }, (_, i) => Math.sin(2 * Math.PI * hz * i / 48000)));
}
const L = { x0: 100, x1: 900, cx: 500, cy: 250, hh: 100 };
const sample = cycles(1200);
const layer = (rings = sample, values = {}) => ({ rings, values });

function render(paint, input, values = {}, rings = sample) {
  const edges = [];
  paint({ glyph() {}, line: (...args) => edges.push(args) }, L, rings, values, input);
  assert.ok(edges.length);
  return edges;
}

test('A timbre keeps its edges across renames and reclassification and responds to the actual PCM', () => {
  const paint = createCloud();
  const first = render(paint, { role: 'strings', ref: 'one.wav' });
  assert.deepEqual(first, render(paint, { role: 'kick', ref: 'two.wav' }));
  assert.notDeepEqual(first, render(paint, {}, {}, cycles(7200)));
});

test('A paused shape returns to the same geometry after reversible edits', () => {
  const paint = createCloud();
  const initial = render(paint, {});
  for (const [key, value] of Object.entries({ pan: -.3, luce: .25, coda: .7, spazio: .5, attacco: .4, sporco: .6, altezza: 3, gain_db: 5 })) {
    assert.notDeepEqual(render(paint, { drag: true }, { [key]: value }), initial, key);
    assert.deepEqual(render(paint, {}), initial, key);
  }
});

test('Every strip shares a continuous seam. Picking the interior maps to its own sample time', () => {
  const narrow = { x0:10, x1:410, cx:210, cy:240, hh:185 };
  for (const count of [1,2,3,7,46]) {
    const layers = Array.from({length:count}, (_, i) => layer(i%2 ? cycles(150) : sample, {coda: .5}));
    const mesh = solidMesh(narrow, layers);
    assert.ok(mesh[0].points.every(p => p.x === mesh[0].points[0].x && p.y === narrow.cy));
    assert.equal(pickSurface(mesh, {x:370,y:240}),null);
    let edges = 0, dots = 0;
    drawSolid({ line(){edges++}, glyph(){dots++} }, mesh, layers);
    assert.ok(edges > 0 && dots <= 140);
    for (let k=1; k < mesh.length; k++) {
      const col = mesh[k], prev = mesh[k-1];
      assert.equal(col.points.length, count * col.cuts + 1);
      const axis = p => p.x + col.skew*p.y;
      for (let i=0; i < col.points.length-1; i++) {
        const a = col.points[i], b = col.points[i+1];
        assert.ok(axis(a) > axis(prev.points[i]) && a.y <= b.y);
        if (b.y - a.y < .01) continue;
        const hit = pickSurface(mesh, {x:(a.x+b.x)/2, y:(a.y+b.y)/2});
        assert.equal(hit.owner, Math.floor(i/col.cuts));
        assert.ok(Math.abs(hit.time - a.t) < 1e-6 && hit.time < .5);
      }
    }
  }
});

test('A zero-energy layer cannot intercept a gesture or draw a ghost outline', () => {
  const quiet = layer(profile(new Float32Array(500)));
  const mesh = solidMesh(L,[layer(),quiet]);
  const p = mesh[8].points.at(-1);
  assert.equal(pickSurface(mesh, {x:p.x,y:p.y+3}).owner, 0);
  const silence = solidMesh(L,[quiet]);
  assert.equal(pickSurface(silence,{x:L.cx,y:L.cy}), null);
  drawSolid({line: assert.fail, glyph: assert.fail},silence,[quiet]);
});

test('Transient survives time compression, quiet neighbours and long editable samples', () => {
  for (const size of [8192,480000]) {
    const pcm = new Float32Array(size);
    pcm[448] = .9;
    pcm.fill(.2,size/2);
    const rings = profile(pcm);
    assert.ok(sections(rings).slice(0,2).some(s => s.h > .15));
    assert.equal(sections(rings), sections(rings));
  }
});

import { followCurves } from '../../../src/roccia_music/studio/web/js/cristallo.js';

test('the geometry follows filter, volume and pan automation and the preview takes precedence', () => {
  const values = { gain_db: -6, pan: .3, luce: .95, spazio: 0 };
  const curves = [
    { type: 'volume', points: [[0,-3], [4,3]] },
    { type: 'pan', points: [[0,0], [4,.4]] },
    { type: 'lp', points: [[0,300], [4,20000]] },
    { type: 'reverb', points: [[0,.3]] },
  ];
  const pose = followCurves({ ...values }, curves, 2);
  assert.equal(pose.gain_db, -6);
  assert.equal(pose.pan, .5);
  assert.ok(Math.abs(pose.luce - .5) < 1e-6);
  assert.equal(pose.spazio, .5);
  const audition = followCurves({ ...values }, curves, 2, { lp: 17000 }, { type:'pan', points:[[0,-.3]] });
  assert.equal(audition.pan, 0);
  assert.equal(audition.luce, values.luce);
  assert.deepEqual(followCurves({ ...values }, curves, 2), pose);
});

import { grabColumn, shapeRegion } from '../../../src/roccia_music/studio/web/js/nuvola.js';
import { peakTrace, previewProfile } from '../../../src/roccia_music/studio/web/js/profilo.js';
test('the two sides of a column address the same PCM interval, even beyond its outline',()=>{
  const mesh=solidMesh(L,[layer()]);
  const up=grabColumn(mesh,{x:675,y:90}), down=grabColumn(mesh,{x:675,y:420});
  assert.equal(up.u,down.u);
  assert.equal(up.side,1);
  assert.equal(down.side,-1);
  assert.equal(grabColumn(mesh,{x:1100,y:300}).u,1);
});

test('reshaping the tail changes tone and dynamics locally and never overwrites the attack or source',()=>{
  const pcm=Float32Array.from({length:48000},(_,i)=>.26*Math.sin(i*.012)+.23*Math.sin(i*.92));
  const original=pcm.slice();
  const audio=data=>({length:data.length,sampleRate:48000,numberOfChannels:1,getChannelData:()=>data});
  const source=audio(pcm), wet=audio(pcm.slice()), dry=profileOf(source);
  const stroke={at:.82,radius:.12,db:6,tone:.75,family:'kick'};
  shapeRegion(source,wet,stroke);
  const out=wet.getChannelData(0);
  assert.deepEqual(pcm,original);
  assert.deepEqual(out.slice(0,33599),pcm.slice(0,33599));
  assert.deepEqual(out.slice(45121),pcm.slice(45121));
  assert.ok(out.every(v=>Number.isFinite(v) && Math.abs(v)<=1));
  assert.notDeepEqual(out,pcm);
  const next=previewProfile(wet,dry,null,stroke);
  assert.equal(next[30].radius,dry[30].radius);
  assert.ok(next[105].radius>dry[105].radius);
  assert.deepEqual(next.map(r=>r.u),dry.map(r=>r.u));
  const clean=peakTrace(dry), saturated=peakTrace(dry,.7);
  assert.notDeepEqual(clean.positive,saturated.positive);
  assert.equal(peakTrace(dry,.7),saturated);
  assert.equal(peakTrace(dry,0),clean);
  const compare=audio(pcm.slice());
  shapeRegion(source,compare,{...stroke,family:'voice'});
  assert.notDeepEqual(compare.getChannelData(0),out);
  shapeRegion(source,wet,{...stroke,db:0,tone:0});
  assert.deepEqual(out,pcm);
});

import { timbreParams } from '../../../src/roccia_music/studio/web/js/nuvola.js';
test('the same stroke shapes attacks on drums and blends a native note only inside the synth region',()=>{
  const keys=timbreParams('melody',-.8,4,.1,true);
  const drum=timbreParams('kick',-.8,4,.1,false);
  assert.ok(keys.chorus>0 && keys.resonance>drum.resonance && keys.cutoff>drum.cutoff);
  assert.ok(drum.attack>0 && !drum.chorus && !keys.attack);
  const buffer=value=>{
    const pcm=new Float32Array(48000).fill(value);
    return {getChannelData:()=>pcm,numberOfChannels:1,sampleRate:48000,length:pcm.length};
  };
  const src=buffer(.1), dry=buffer(0), wet=buffer(0);
  const p={at:.1,radius:.05,tone:-.8,db:4,family:'melody',synth:true,controls:keys};
  shapeRegion(src,dry,p);
  shapeRegion(src,wet,p,buffer(-.2));
  assert.notEqual(wet.getChannelData(0)[4800],dry.getChannelData(0)[4800]);
  assert.deepEqual(wet.getChannelData(0).slice(7200),src.getChannelData(0).slice(7200));
  const patch=buffer(-.2);
  patch.getChannelData(0).fill(.2,24000);
  const trimmed=buffer(0);
  shapeRegion(src,trimmed,p,patch,.5);
  assert.notEqual(trimmed.getChannelData(0)[4800],wet.getChannelData(0)[4800]);
});

import { brush } from '../../../src/roccia_music/studio/web/js/nuvola.js';
test('the brush follows the local spectrum, performance length and stroke size',()=>{
  const bass=cycles(80), bright=cycles(9600);
  const a=brush(bass,.2,.4,'kick',0,.1);
  const b=brush(bass,.2,.4,'kick',1,.9);
  assert.ok(b.radius>a.radius && a.energy>0);
  assert.ok(brush(bright,.8,.4,'hat',0,.1).band>a.band);
  assert.ok(brush(bass,.2,.4,'melody',0,.1).radius>a.radius);
  assert.ok(brush(bass,.2,180,'voice',0,.9).radius*180<=2);
});
