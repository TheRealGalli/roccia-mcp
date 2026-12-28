import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readScore, projectScore, scoreEvents } from '../../../src/roccia_music/studio/web/js/spartito.js';
import { melodicParts } from '../../../src/roccia_music/studio/web/js/affinita.js';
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
  const model = song();
  model.arr.meta = {roccia_live:{stem_notes:{one:[[2.65, 66, 0.3, 0.7]]}}};
  const notes = scoreEvents(null,model.byId.get('one'),model,1,2);
  assert.equal(notes.length,1);
  assert.equal(notes[0].note,66);
  assert.equal(notes[0].t,2.65);
  assert.equal(notes[0].max_s,0.3);
  assert.deepEqual(melodicParts(null,model).get('one'),notes);
});

function controls(events,end=0) {
  const data=[0,255,3,4,...text('Lead'),...events,end,255,47,0];
  return readScore(Uint8Array.from([...chunk('MThd',[0,0,0,1,0,120]),...chunk('MTrk',data)]));
}

test('pedal, reattack and running status respect the key and MIDI channel',()=>{
  const score=controls([
    0,176,64,64, 0,144,60,90, 0,64,75, 0,145,60,70,
    30,144,60,0, 0,64,0, 0,129,60,0,
    20,144,60,40, 15,128,60,0, 55,176,64,63,
  ]);
  const part=score.get('lead');
  assert.deepEqual(part.notes.map(n=>[n.start,n.note,n.stop]),[[0,60,50],[0,64,120],[0,60,30],[50,60,120]]);
  const down=[0,176,64,127,0,144,64,99,10,64,0];
  assert.equal(controls(down,35).get('lead').notes[0].stop,45);
  assert.equal(controls([0,144,64,70],30).get('lead'),null);
  assert.equal(controls([0,144,64,70,0,64,90,10,64,0]).get('lead'),null);
  for (const cc of [120,121,123]) {
    const reset=controls([...down,5,176,cc,0,0,144,60,90,10,60,0],25);
    assert.deepEqual(reset.get('lead').notes.map(e=>e.stop),[15,25]);
  }
});

test('a changing bend does not change note-off identity, RPN 0 sets semitones and cents only on that channel',()=>{
  const score=controls([
    0,176,101,0, 0,100,0, 0,6,3, 0,38,50,
    0,101,127, 0,100,127, 0,6,12, 0,224,0,96, 0,144,60,100,
    0,225,0,32, 0,145,60,105, 10,224,0,64, 10,128,60,0, 0,129,60,0,
    0,176,101,0, 0,100,0, 0,99,1, 0,6,8, 0,224,0,0, 0,144,60,80, 20,60,0,
    0,176,121,0, 0,144,60,90, 10,60,0,
  ]);
  assert.deepEqual(score.get('lead').notes.map(n=>[n.note,n.stop]),[[61.75,20],[59,20],[56.5,40],[60,50]]);
});

test('written pitch and pedal reach a real phrase, bounded by the active part at the song tempo',()=>{
  const score=controls([131,96,176,64,127,0,224,0,80,0,144,60,90,30,60,0,
    131,96,176,64,0]);
  const model=song();
  const p=proposePhrase(model,instrument,'one',1,{score});
  const {events}=buildModel(p.arr).byId.get(p.id);
  assert.equal(events.length,1);
  assert.equal(events[0].note,60.5);
  assert.equal(events[0].t,2.5);
  assert.equal(events[0].max_s,2.5);
});
