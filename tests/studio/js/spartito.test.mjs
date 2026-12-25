import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readScore, projectScore } from '../../../src/roccia_music/studio/web/js/spartito.js';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { proposePhrase } from '../../../src/roccia_music/studio/web/js/frase.js';

const text = s => [...new TextEncoder().encode(s)];
const chunk = (id, data) => [...text(id),0,0,0,data.length,...data];
function midi(name='Lead', copies=1) {
  // PPQ 120, start on bar 1, two-note chord in running status, note-on
  // with zero velocity as a release, then a late short accent.
  const part = chunk('MTrk',[0,255,3,name.length,...text(name), 0,192,50,
    131,96,144,61,100, 0,64,70, 60,61,0, 0,128,64,0,
    35,144,67,118, 100,128,67,0, 0,255,47,0]);
  return Uint8Array.from([...chunk('MThd',[0,1,0,1+copies,0,120]),
    ...chunk('MTrk',[0,255,88,4,4,2,24,8,0,255,47,0]),
    ...Array(copies).fill(part).flat()]).buffer;
}
const instrument = {ref:'piano.wav',category:'keys',root_midi:60};
function song(stem='parts/lead_h1.wav', bus='music') {
  return buildModel({schema:'roccia.arrangement/1',bars:3,bpm:96,key:'A minor',
    sections:{hook:[1,3]},sounds:{beat:{file:'beat.wav'}},
    tracks:[{id:'one',bus,stem,parts:[{from:1,to:2}]},
      {id:'two',bus:'music',sound:'beat',parts:[{hits:[[1,0,1,45]]}]}]});
}

test('a project score supplies the selected stem with chord, velocity, precise timing and release', async () => {
  const score = await projectScore({readFile:async (rel,p) => {
    assert.equal(rel,'compose/notes.mid');
    assert.equal(p,'progetti/test');
    return midi();
  }},'progetti/test');
  for (const stem of ['parts/lead.wav','parts/LEAD_h1.wav','parts/lead_h2d.wav']) {
    const m = song(stem);
    const p = proposePhrase(m,instrument,'one',1,{score});
    assert.equal(p.score,'note MIDI');
    assert.equal(p.source,'one');
    const t = buildModel(p.arr).byId.get(p.id);
    assert.deepEqual(t.parts[0].hits,[[1,0,100/127,61,2],[1,0,70/127,64,2],[1,3.166667,118/127,67,3.333333]]);
    assert.equal(m.byId.get('one').events.length,0);
    assert.equal(proposePhrase(m,instrument,'one',1,{score,accents:true}).count,1);
    assert.equal(proposePhrase(m,instrument,'two',1,{score}).count,1);
  }
});

test('percussion keys provide rhythm only and a melody gives just one drum stroke per chord', () => {
  const score = readScore(midi());
  const drum = proposePhrase(song(),{ref:'hat.wav',category:'drums'},'one',1,{score});
  assert.equal(drum.count,2);
  assert.equal(drum.score,'ritmo MIDI');
  const tones = proposePhrase(song('parts/lead.wav','drums'),instrument,'one',1,{score});
  assert.equal(tones.score,'ritmo MIDI');
  assert.ok(buildModel(tones.arr).byId.get(tones.id).events.every(e=>e.note===57));
});

test('missing, corrupt, duplicate, different or inactive score parts fall back to an identified written row', async () => {
  const score = readScore(midi());
  assert.equal(await projectScore({readFile:async()=>{throw new Error('missing');}},'x'),null);
  const bytes = midi();
  assert.throws(()=>readScore(bytes.slice(0,-2)));
  const badTime = bytes.slice(0);
  new Uint8Array(badTime)[26]=3;
  assert.throws(()=>readScore(badTime));
  const other = song('parts/leadhi.wav');
  const inactive = song();
  inactive.byId.get('one').loops[0].bar = 2;
  for (const [m,s] of [[other,score],[inactive,score],[song(),readScore(midi('Lead',2))],[song(),null]]) {
    const p = proposePhrase(m,instrument,'one',1,{score:s});
    assert.equal(p.source,'two');
    assert.equal(p.score,undefined);
  }
});

test('a live commit uses its own score by stable stem ID, with a manual fallback for other stems', async () => {
  const calls = [];
  const model = song('parts/random.wav');
  model.arr.meta = {roccia_score:{file:'compose/notes-v3.mid',stems:{one:'parts/random.wav'}}};
  const api = {readFile:async rel => {
    calls.push(rel);
    return rel === 'compose/notes-v3.mid' ? midi('one') : midi('Lead');
  }};
  const score = await projectScore(api, 'test', model);
  assert.deepEqual(calls, ['compose/notes.mid', 'compose/notes-v3.mid']);
  assert.equal(proposePhrase(model,instrument,'one',1,{score}).score,'note MIDI');
  assert.equal(proposePhrase(song(),instrument,'one',1,{score}).score,'note MIDI');
  model.arr.meta.roccia_score.stems.one = 'parts/replaced.wav';
  assert.equal(proposePhrase(model,instrument,'one',1,{score}).score,undefined);
  model.arr.meta.roccia_score.file = '../../other.mid';
  calls.length = 0;
  await projectScore(api, 'test', model);
  assert.deepEqual(calls, ['compose/notes.mid']);
});

test('live manifest notes use exact song seconds, taking precedence over the saved MIDI', async () => {
  const {scoreEvents} = await import('../../../src/roccia_music/studio/web/js/spartito.js');
  const model = song();
  model.arr.meta = {roccia_live:{stem_notes:{one:[[2.65, 66, 0.3, 0.7]]}}};
  const notes = scoreEvents(null,model.byId.get('one'),model,1,2);
  assert.equal(notes.length,1);
  assert.equal(notes[0].note,66);
  assert.equal(notes[0].t,2.65);
  assert.equal(notes[0].max_s,0.3);
});
