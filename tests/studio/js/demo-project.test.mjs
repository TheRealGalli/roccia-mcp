import {test} from 'node:test';
import assert from 'node:assert/strict';
import {demoArrangement, demoSample} from '../../../src/roccia_music/studio/web/js/demo-project.js';
import {buildModel} from '../../../src/roccia_music/studio/web/js/model.js';
import {parseWav} from '../../../src/roccia_music/studio/web/js/wav.js';
import {steps} from '../../../src/roccia_music/studio/web/js/demo-tour.js';

const model = stage=>buildModel(demoArrangement(stage));

test('the demo grows an eight-bar Studio score one section at a time',()=>{
  let previous = [];
  for (const [step,count] of [['project',0],['kick',1],['bass',2],['music',3],['full',6]]) {
    const m = model(step);
    assert.deepEqual(m.warnings,[]);
    assert.equal(m.bpm,136);
    assert.equal(m.bars,8);
    assert.equal(m.durationS,8*m.barS);
    assert.equal(m.tracks.length,count);
    assert.deepEqual(m.tracks.slice(0,previous.length),previous);
    for (const tr of m.tracks) {
      assert.ok(tr.events.length>0);
      assert.ok(tr.events.every(e=>e.t>=0 && e.t<m.durationS));
    }
    previous=m.tracks;
  }
  const [kick,bass,chord] = previous;
  assert.equal(kick.events.length,32);
  assert.ok(!bass.events.some(e=>kick.events.some(k=>k.t===e.t)));
  assert.equal(chord.events.filter(e=>e.t===0).length,4);
});

test('each tour step is playable, all instruments change together on the same timeline',()=>{
  const first = model('full'), second = model('constellation');
  for (const [stage] of steps) assert.equal(model(stage).durationS,first.durationS);
  assert.deepEqual(model('library'),first);
  assert.deepEqual(model('finale'),second);
  for (const track of first.tracks) {
    const other = second.byId.get(track.id);
    assert.deepEqual(other.events,track.events);
    assert.notEqual(track.ref,other.ref);
    const a=demoSample(track.ref), b=demoSample(other.ref);
    assert.notDeepEqual(a,b);
    for (const wav of [a,b]) {
      const {sampleRate,channels} = parseWav(wav);
      assert.equal(sampleRate,44100);
      for (const channel of channels) {
        assert.ok(channel.some(value=>Math.abs(value)>.1));
        assert.ok(channel.every(value=>Number.isFinite(value)));
      }
    }
  }
});

test('a fresh demo never reuses scores or mutates a reference outside its sound bank',()=>{
  const one=demoArrangement('full');
  one.tracks[0].parts[0].hits.length=0;
  assert.equal(model('full').tracks[0].events.length,32);
  assert.throws(()=>demoSample('library/my-own-project.wav'));
  assert.throws(()=>demoArrangement('unknown'));
});
