import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom-stub.mjs';
import { store } from '../../../src/roccia_music/studio/web/js/store.js';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { beginPlacement } from '../../../src/roccia_music/studio/web/js/posa.js';

function setup(t, playing = true) {
  const dom = installDom();
  dom.El.prototype.append = function(...children) { children.forEach(c => this.appendChild(c)); };
  dom.El.prototype.prepend = dom.El.prototype.append;
  dom.El.prototype.setAttribute = function(k,v) { this[k] = v; };
  store._reset();
  t.after(() => { dom.stop(); store._reset(); });
  const model = buildModel({
    schema:'roccia.arrangement/1', bars:8, bpm:120, sections:{hook:[2,6]},
    sounds:{ kick:{file:'kick.wav'} }, tracks:[{
      id:'kick', bus:'drums', sound:'kick', parts:[{from:2,to:6,pattern16:'x...x...x...x...'}]
    }]
  });
  const log = [];
  store.set({ model, playing, project:{ p:'v5' } });
  store.services.audio = {
    position: () => 6.5,
    sample: async () => ({ duration:1 }),
    ...Object.fromEntries(['setLive','update','stop','seek','play','setLoop'].map(name =>
      [name,(...args) => log.push([name,...args])])),
  };
  store.services.actions = {
    apply(label, fn) { log.push(['apply',fn(model.arr)]); return true; },
    select(selection) { log.push(['select',selection]); }, toast() {},
  };
  const draft = beginPlacement(store,{ref:'clap.wav',category:'drums',role:'clap'});
  const el = dom.els.basso.firstElementChild;
  return { draft, log, model, el };
}

test('the trial is audio-only and comparison never changes the project or the running clock', async t => {
  const { draft, log, model, el } = setup(t);
  await draft.trySound('kick',3);
  assert.deepEqual(log.map(c => c[0]),['update']);
  assert.equal(log[0][1].tracks.length,2);
  assert.equal(log[0][3],true);
  assert.equal(store.state.model,model);
  assert.equal(store.state.dirty,false);
  el.children[1].onclick();
  assert.equal(draft.key({key:'Tab'}),false);
  el.children[1].onclick();
  assert.equal(log.at(-1)[2],null);
  assert.equal(draft.key({key:'Delete'}),true);
  assert.equal(draft.key({key:'Tab'}),true);
  assert.equal(draft.key({key:'Tab'}),false);
  assert.equal(log.filter(c => c[0] === 'apply').length,1);
  assert.equal(log.at(-2)[1].tracks.length,2);
  assert.equal(draft.state,null);
});

test('Esc from paused transport restores the original position and model', async t => {
  const { draft, log, model } = setup(t,false);
  await draft.trySound('kick',3);
  draft.key({key:'Escape'});
  assert.deepEqual(log.slice(1),[['play',6],['stop'],['seek',6.5],['update',model]]);
});

test('no late decode can insert a row after the player changes views or cancels', async t => {
  const { draft, log } = setup(t);
  let deliver;
  store.services.audio.sample = () => new Promise(resolve => { deliver = resolve; });
  const trial = draft.trySound('kick',3);
  store.set({view:'costellazione'});
  deliver({});
  await trial;
  assert.equal(draft.state,null);
  assert.deepEqual(log,[]);
});

test('a later empty section does not silently keep an earlier draft on Tab', async t => {
  const { draft, log, model } = setup(t);
  await draft.trySound('kick',3);
  assert.ok(draft.state.proposal);
  await draft.trySound('kick',0);
  assert.equal(draft.state.proposal,null);
  assert.equal(draft.key({key:'Tab'}),false);
  assert.equal(log.at(-1)[1],model);
  draft.close();
});

test('if two decodes overlap, only the last placement can reach the player', async t => {
  const { draft, log } = setup(t);
  const decodes = [];
  store.services.audio.sample = () => new Promise(resolve => decodes.push(resolve));
  const first = draft.trySound('kick',3);
  const second = draft.trySound('kick',4);
  decodes[1]({});
  await second;
  decodes[0]({});
  await first;
  assert.equal(draft.state.proposal.start,4);
  assert.equal(log.filter(c => c[0] === 'update').length,1);
  draft.close();
});

test('an accent trial can return to the exact full phrase and only Tab keeps the audible variant', async t => {
  const { draft, log, model, el } = setup(t);
  const track = model.byId.get('kick');
  track.events = track.events.flatMap(e => [e, {...e,step:e.step+1,t:e.t+model.stepS,vel:.4}]);
  await draft.trySound('kick',3);
  const full = draft.state.proposal;
  const density = el.children.find(c => c.textContent==='Solo accenti');
  assert.equal(density.hidden,false);
  await density.onclick();
  assert.equal(draft.state.proposal.count,16);
  assert.equal(density.textContent,'Tutte le note');
  await density.onclick();
  assert.deepEqual(draft.state.proposal.arr,full.arr);
  await density.onclick();
  const last = draft.state.proposal;
  assert.equal(log.some(([name])=>name==='play' || name==='stop' || name==='apply'),false);
  assert.equal(draft.key({key:'Tab'}),true);
  assert.deepEqual(log.find(([name])=>name==='apply')[1],last.arr);
});

test('Esc restores a borrowed passage with Solo, accepting restores only the permanent loop', async t => {
  for (const key of ['Escape','Tab']) {
    const { draft, log } = setup(t);
    const selection = { tracks:['kick'],bars:[0,1] };
    store.set({ loop:[0,1], solo:['kick'], selection, passaggio:true });
    store.services.audio.setLoop = loop => store.set({loop});
    store.services.ascolta = {
      active:true, previous:{loop:[6,8]},
      start(passage) {
        store.set({passaggio:passage, loop:passage ? [0,1] : this.previous.loop});
        return true;
      },
      stop() { this.active = false; store.set({passaggio:false,solo:[]}); }
    };
    await draft.trySound('kick',3);
    assert.deepEqual(store.state.solo,['kick']);
    assert.equal(store.state.loop,null);
    assert.equal(log[0][2].get(draft.state.proposal.id),'kick');
    draft.key({key});
    assert.deepEqual(store.state.loop,key==='Escape' ? [0,1] : [6,8]);
    assert.equal(store.state.passaggio,key==='Escape');
  }
});

test('same-song folder refresh does not lose a pending phrase, another project discards it', async t => {
  const { draft,log }=setup(t);
  const pending = draft.trySound('kick',3);
  store.set({project:{p:'v5',note:'new note'}});
  await pending;
  assert.equal(draft.state.proposal.source,'kick');
  store.set({project:{p:'other'}});
  assert.equal(draft.state,null);
  assert.equal(log.some(call=>call[0]==='apply'),false);
});

test('a range follows its anchor in both directions and keeps every other hit untouched',async t=>{
  const {beginRange}=await import('../../../src/roccia_music/studio/web/js/posa.js');
  const {draft,log,model}=setup(t);
  draft.close();
  const trial={id:'kick',sound:{ref:'snare.wav'},options:{role:'snare'},name:'Rullante'};
  const placement=beginRange(store,trial);
  const r=placement.state.range;
  r.mark(5,2);
  r.mark(5,4);
  assert.deepEqual(r.bars,[4,6]);
  r.mark(0,1);r.finish();
  assert.ok(!log.some(([action])=>action==='apply'));
  r.mark(4,5);r.finish();
  const result=buildModel(log.find(([action])=>action==='apply')[1]);
  assert.deepEqual(result.tracks.map(t=>[t.ref,...new Set(t.events.map(e=>e.bar))]),[['kick.wav',2,3],['snare.wav',4,5]]);
  assert.equal(model.tracks.length,1);
});
