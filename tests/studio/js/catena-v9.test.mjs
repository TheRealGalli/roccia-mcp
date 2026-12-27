import test from 'node:test';
import assert from 'node:assert/strict';
import {signalPath,renderLines,strokeLevels,chainLines,rackChanges} from '../../../src/roccia_music/studio/web/js/catena-suono.js';
import {compareRackBuffers,liveStage,rackLevel} from '../../../src/roccia_music/studio/web/js/sculpt-live.js';
import {saveSculpt} from '../../../src/roccia_music/studio/web/js/gesto.js';

function setup() {
  const arr={tracks:[{id:'pad',sound:'s',bus:'music',eq:[[350,-2,.7]],automation:[{type:'volume'}],
    inserts:[{effect:'plugin',params:{name:'Detector'}}]}],sounds:{s:{file:'one.wav'}}};
  saveSculpt(arr,'pad',[{effect:'gain',params:{db:-1}},{effect:'compressor',params:{ratio:4},bypass:true}]);
  arr.tracks[0].inserts.push({effect:'saturate',params:{drive:2},mix:.4,bars:[1,3]});
  arr.meta.roccia_forme={pad:{ref:'one.wav',strokes:[{}]}};
  return arr;
}

test('signal path follows renderer order and numbers including external effects and bypasses',()=>{
  const arr=setup(), saved=structuredClone(arr);
  const path=signalPath(arr,'pad');
  assert.equal(path.native,2);
  assert.deepEqual(path.stages.map(s=>s.label),['Campione','Detector','EQ della riga','Volume','Livello',
    'Compressore','Saturazione','Bus · music']);
  assert.deepEqual(path.stages.map(s=>s.mode),['baked','native','approx','approx','direct','off','native','direct']);
  assert.deepEqual(path.stages.filter(s=>s.number).map(s=>s.number),[1,2,3,4]);
  assert.match(path.stages[6].detail,/1–3 .*40 %/);
  assert.deepEqual(arr,saved);
});

test('missing metadata, stale files and legacy orders never claim an active Forma rack',()=>{
  const arr=setup();
  delete arr.meta.roccia_rack;
  arr.sounds.s.file='two.wav';
  const path=signalPath(arr,'pad');
  assert.equal(path.legacy,true);
  assert.equal(path.stages[0].mode,'direct');
  assert.equal(path.stages.at(-2).label,'Volume');
  arr.tracks[0].inserts.push(...arr.meta.roccia_sculpt.pad);
  const ambiguous=signalPath(arr,'pad');
  assert.equal(ambiguous.stale,true);
  assert.equal(ambiguous.native,4);
  assert.equal(signalPath(arr,'missing'),null);
});

test('render and live capability reports cover native master steps and bounded inserts',()=>{
  const arr={buses:{music:{compressor:{},hp:40}},master:{inserts:[{effect:'plugin',params:{name:'Demo'}},
    {effect:'gain',mix:0}]}};
  const lines=renderLines(arr,['music']);
  assert.match(lines[0][1],/^compressione .*passa-alto/);
  assert.match(lines[1][1],/Demo .*Motore/);
  assert.match(lines[2][1],/Escluso/);
  const steps=[{effect:'gain',params:{db:4},mix:0},{effect:'compressor',params:{},mix:.9},
    {effect:'reverb',params:{wet:1},bars:[0,1]},{effect:'plugin',params:{name:'Demo'}}];
  assert.ok(steps.every(s=>!liveStage(s)));
  const strip={sculpt:steps,gdb:0,eq:[],vol:1,pa:[1,1]};
  assert.deepEqual(chainLines(strip).map(s=>s.name),['Livello']);
});

const pcm=v=>({numberOfChannels:1,sampleRate:1000,length:v.length,getChannelData:()=>v});
test('zone delta excludes everything outside the stroke and rejects unaligned sources',()=>{
  const a=pcm([1,.125,.125,.125,1]), b=pcm([.25,.25,.25,.25,.25]);
  const p={at:.5,radius:.2};
  const stats=strokeLevels(a,b,p);
  assert.equal(stats.duration,3);
  assert.ok(Math.abs(stats.delta-6.0206)<.0001);
  assert.ok(Math.abs(stats.peak+12.0412)<.0001);
  assert.equal(strokeLevels(a,b,{...p,patchRef:'other'}),null);
  assert.equal(strokeLevels(a,pcm([1]),p),null);
});

test('audition trim observes the positive peak margin, limits, silence and unavailable offline audio',async()=>{
  const silence=pcm([0,0]), tone=pcm([1,1]), quiet=pcm([.001,.001]);
  assert.equal(compareRackBuffers(tone,silence),null);
  assert.equal(compareRackBuffers(quiet,tone).trim_db,-12);
  assert.equal(compareRackBuffers(tone,quiet).trim_db,12);
  assert.equal(compareRackBuffers(tone,pcm([1,0])).trim_db,0);
  assert.ok(Math.abs(compareRackBuffers(pcm([.1]),pcm([.2])).trim_db+6.0206)<.0001);
  assert.equal(await rackLevel([],[],tone),null);
});

test('rack change list distinguishes bypass, reorder, edits and removals',()=>{
  const gain={effect:'gain',params:{db:-2}}, room={effect:'reverb',params:{wet:.1}};
  const comp={effect:'compressor',params:{threshold_db:-18}}, sat={effect:'saturate',params:{drive:2}};
  const a=[gain,comp,room,sat], b=[comp,{...gain,params:{db:-4}},{...sat,bypass:true}];
  assert.deepEqual(rackChanges(a,b),['ordine modificato','Livello ≠ A','− Riverbero','bypass Saturazione']);
  assert.deepEqual(rackChanges(a,structuredClone(a)),[]);
});

test('default values in active rack are visible even when params were omitted',()=>{
  const lines=chainLines({sculpt:[{effect:'saturate'},{effect:'reverb'}]});
  assert.match(lines.at(-2).value,/1,3/);
  assert.match(lines.at(-1).value,/mandata 10 %/);
});
