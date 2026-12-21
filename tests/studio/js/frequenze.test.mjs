import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bands, settings, changeEQ, bandStroke, relief, pickBand, spectrumBands } from '../../../src/roccia_music/studio/web/js/frequenze.js';
import { bandBalance } from '../../../src/roccia_music/studio/web/js/profilo.js';
import { buildModel, diffModels } from '../../../src/roccia_music/studio/web/js/model.js';

const L={x0:10,x1:610,cx:310,cy:200,hh:120,labels:370};
test('four wide faces remain reachable even with 46 tracks, a shifted peak, and silence', () => {
  for (const n of [1,3,46]) {
    const base=settings(Array.from({length:n},()=>({})));
    const moved=base.map((b,i)=>bandStroke(b,i,i%2?999:-999,i%2?999:-999,600));
    const mesh=relief(L,[.4,0,.7,1],moved);
    assert.equal(mesh.cols.length,25);
    for(let i=0;i<4;i++) {
      const col=mesh.cols[6*i+3];
      assert.equal(pickBand(mesh,col[0]),i);
      assert.equal(pickBand(mesh,{x:col[0].x,y:L.labels}),i);
      assert.ok(moved[i].hz>=bands[i].min && moved[i].hz<bands[i].max);
      assert.equal(bandStroke(base[i],i,0,0,600),base[i]);
    }
    for (let j=1;j<25;j++) {
      assert.ok(mesh.cols[j][0].x>mesh.cols[j-1][0].x);
      for(let k=1;k<5;k++) assert.ok(mesh.cols[j][k].y>=mesh.cols[j][k-1].y);
    }
    assert.equal(pickBand(mesh,{x:0,y:20}),-1);
  }
});

test('common EQ can be edited again or cleared without flattening individual filters', () => {
  const tracks=[{eq:[[65,3,1],[450,-2,.73]]},{eq:[[2300,-3,.5],[450,-2,.73]]}];
  const base=settings(tracks);
  assert.equal(base[1].db,-2);
  const edit=base.slice();
  edit[1]=bandStroke(base[1],1,0,26,500);
  assert.deepEqual(changeEQ(tracks[0].eq,base,edit),[[65,3,1]]);
  edit[0]=bandStroke(base[0],0,0,48,500);
  const next=changeEQ(tracks[1].eq,base,edit);
  assert.deepEqual(next,[[2300,-3,.5],[85,4,.73]]);
  assert.equal(settings([{eq:next},tracks[1]])[0].db,0);
  assert.deepEqual(changeEQ(tracks[0].eq,base,base),tracks[0].eq);
  const song=eq=>buildModel({bars:1,tracks:[{id:'one',stem:'notes.wav',parts:[],eq}]});
  assert.deepEqual(diffModels(song(tracks[1].eq),song(next)).tracks.one.params,['eq']);
});

test('spectral profiles respond to recorded frequencies and each stereo channel contributes to the active geometry', () => {
  const left=new Float32Array(1024).fill(-Infinity), right=left.slice();
  const data={left,right,binHz:24};
  assert.deepEqual(spectrumBands(data),[0,0,0,0]);
  for (let i=0;i<4;i++) {
    const hz=bands[i].hz;
    const pcm=Float32Array.from({length:48000},(_,j)=>Math.sin(2*Math.PI*hz*j/48000));
    const balance=bandBalance({sampleRate:48000,numberOfChannels:1,getChannelData:()=>pcm});
    assert.equal(balance.indexOf(Math.max(...balance)),i);
    left.fill(-Infinity); right.fill(-Infinity);
    (i%2 ? right : left)[Math.round(hz/24)]=-10;
    const fine=new Float32Array(20);
    const energy=spectrumBands(data,fine);
    assert.equal(energy.indexOf(Math.max(...energy)),i);
    assert.equal(Math.floor(fine.indexOf(Math.max(...fine))/5),i);
    const base=settings([]);
    assert.notDeepEqual(relief(L,energy,base,0,0,fine),relief(L,energy,base));
  }
});
