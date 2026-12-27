import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom-stub.mjs';
import { store } from '../../../src/roccia_music/studio/web/js/store.js';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { voiceTakes, setVoiceTake } from '../../../src/roccia_music/studio/web/js/linee-voce.js';
import { openTakeAlignment, planTakeAlignment } from '../../../src/roccia_music/studio/web/js/take-edit.js';
import * as engine from '../../../src/roccia_music/studio/web/js/audio.js';

const project = {p:'song'};
const song = () => ({
  bars: 8, bpm: 120, meta: { title: 'Untouched' },
  tracks: [
    { id:'lead', bus:'voce', stem:'a.wav', parts:[{from:1,to:3,length_bars:2,gain_db:-2}], pan:.3 },
    { id:'back', bus:'music', stem:'b.wav', parts:[{from:0,to:8}] },
  ],
});
const shift = (arr,ms,seconds=4) => planTakeAlignment(arr,'lead',ms,seconds,engine);
const scheduled = (arr,duration=4) => {
  const m=buildModel(arr);
  return engine.planStem(engine.stemPlacements(m.byId.get('lead').loops,m.barS,duration),duration);
};
function near(a,b) { assert.ok(Math.abs(a-b) < 1e-8, [a,b].join(' ≠ ')); }

test('alignment is absolute per take, survives a reopen, and resets exactly without moving the backing', () => {
  const source = setVoiceTake(song(), 'lead', null, {stem:'other.wav',parts:[{from:2,to:5,length_bars:3}]});
  const snapshot = structuredClone(source);
  const a = shift(source,-57).arr;
  const b = shift(JSON.parse(JSON.stringify(a)),14).arr;
  near(scheduled(a)[0].start, 3.943);
  near(scheduled(b)[0].start, 4.014);
  assert.deepEqual(source,snapshot);
  assert.equal(b.tracks[0].stem, 'other.wav');
  assert.equal(b.tracks[0].pan, .3);
  assert.deepEqual(b.tracks[1],source.tracks[1]);
  assert.deepEqual(voiceTakes(b,'lead')[0],voiceTakes(source,'lead')[0]);
  const first = setVoiceTake(b,'lead',0);
  near(scheduled(first)[0].start, 2);
  const returned = setVoiceTake(first,'lead',1);
  assert.deepEqual(shift(returned,0).arr,snapshot);
});

test('early correction at bar zero hides only the head and preserves the source offsets of later repeats', () => {
  const source = song();
  source.tracks[0].parts = [{from:0,to:6,length_bars:2,offset_s:.3,gain_db:-4}];
  const result = shift(source,-80);
  const before = scheduled(source), after = scheduled(result.arr);
  assert.equal(result.head,80);
  assert.equal(after.length,before.length);
  near(after[0].start,0);
  near(after[0].offset_s,.38);
  near(after[0].dur,before[0].dur-.08);
  for (let i=1;i<before.length;i++) {
    near(after[i].start,before[i].start-.08);
    near(after[i].dur,before[i].dur);
    near(after[i].gain,before[i].gain);
    near(after[i].offset_s,.3);
  }
  assert.deepEqual(shift(result.arr,0).arr,source);
});

test('manual cuts become a new origin, clipping is explicit and no clip can disappear', () => {
  const source = song();
  source.tracks[0].parts = [{from:6,to:8,length_bars:2}];
  const delayed = shift(source,103);
  assert.equal(delayed.tail,103);
  const [event] = scheduled(delayed.arr);
  near(event.start,12.103);
  near(event.dur,3.897);
  const cut = structuredClone(delayed.arr);
  cut.tracks[0].parts[0].from=7;
  near(scheduled(shift(cut,-50).arr)[0].start,13.95);
  assert.deepEqual(shift(cut,0).arr.tracks,cut.tracks);
  source.tracks[0].parts = [{from:7.99,to:8}];
  assert.throws(() => shift(source,20), /uscirebbe/);
});

test('implicit repeated clips keep the same phase at irregular BPM, including a partial final loop', () => {
  const source = song();
  source.bpm = 109;
  source.tracks[0].parts=[{from:.5,to:6.25}];
  const result=shift(source,17);
  const before=scheduled(source), after=scheduled(result.arr);
  assert.equal(before.length,3);
  for (let i=0;i<before.length;i++) {
    near(after[i].start,before[i].start+.017);
    near(after[i].dur,before[i].dur);
  }
});

test('timing locks, printed voices and invalid inputs stop the edit before it can be previewed', () => {
  const source=song();
  source.meta.roccia_locks={lead:['timing']};
  assert.throws(()=>shift(source,10),/bloccato/);
  source.meta.roccia_locks={lead:['source','gain']};
  assert.equal(shift(source,10).arr.tracks[0].stem,'a.wav');
  for (const ms of [NaN, Infinity, -251, .5, 251]) assert.throws(()=>shift(source,ms),/intero/);
  source.tracks[0].role='vocal_double';
  assert.throws(()=>shift(source,10),/originale/);
});

function setup(t, playing=false) {
  const dom=installDom();
  const { El }=dom;
  Object.assign(El.prototype,{
    setAttribute(name,value) { this[name]=value; },
    showModal() { this.open=true; },close() { this.open=false; this.onclose(); },
  });
  document.querySelector=()=>null;
  store._reset();
  t.after(()=>{ store._reset(); dom.stop(); });
  const arr=song(), model=buildModel(arr,{project:'song',version:'v1'});
  store.set({model,version:'v1',project,loop:[3,5],playing});
  const events=[], edits=[];
  let position=6.125;
  const audio=store.services.audio={
    sample:async()=>({duration:4}),
    position:()=>position,
    seek(value){ position=value; },
    update(m){ events.push(m); },
    setLoop(loop){ store.set({loop}); },
    stop(){ store.set({playing:false}); },
    async play(value){ position=value; store.set({playing:true}); },
  };
  store.services.actions={apply(label,fn){
    const changed=fn(arr);
    edits.push(changed);
    const next=buildModel(changed);
    store.set({model:next});
    return next;
  }};
  return {events,edits,model,audio,get:name=>document.body.firstElementChild.querySelector('[data-'+name+']')};
}

test('A and B start at the same beat, nudge during playback and Cancel restores the previous clock and loop', async t=>{
  const {events,edits,model,audio,get}=setup(t,true);
  await openTakeAlignment(store,'lead');
  get('left10').onclick();
  get('right').onclick();
  await get('before').onclick();
  assert.equal(audio.position(),0);
  assert.equal(events.at(-1).timingTrial,'lead');
  near(events.at(-1).tracks[0].loops[0].t,2);
  audio.seek(.78);
  await get('after').onclick();
  assert.equal(audio.position(),0);
  assert.deepEqual(store.state.loop,[0,2]);
  near(events.at(-1).tracks[0].loops[0].t,1.991);
  get('left').onclick();
  near(events.at(-1).tracks[0].loops[0].t,1.99);
  assert.equal(store.state.model,model);
  get('cancel').onclick();
  assert.deepEqual(edits,[]);
  assert.equal(events.at(-1),model);
  assert.equal(audio.position(),6.125);
  assert.equal(store.state.playing,true);
  assert.deepEqual(store.state.loop,[3,5]);
});

test('apply commits one edit even if the click repeats, and a late file cannot replace another project', async t=>{
  const {edits,get,audio}=setup(t);
  await openTakeAlignment(store,'lead');
  get('right10').onclick();
  await get('after').onclick();
  const apply=get('save');
  apply.onclick();
  apply.onclick();
  assert.equal(edits.length,1);
  assert.equal(store.state.playing,false);
  assert.equal(audio.position(),6.125);
  near(store.state.model.tracks[0].loops[0].t,2.01);
  const pending=Promise.withResolvers();
  audio.sample=()=>pending.promise;
  const loading=openTakeAlignment(store,'lead');
  store.set({project:{p:'second'},version:'v2'});
  pending.resolve({duration:4});
  await loading;
  assert.equal(document.body.children.length,0);
  assert.equal(edits.length,1);
});
