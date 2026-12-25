import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actions, masterRecord, shutdown } from '../../../src/roccia_music/studio/web/js/app.js';
import { createDemoAPI } from '../../../src/roccia_music/studio/web/js/demo-project.js';
import { showStep, disposeSteps } from '../../../src/roccia_music/studio/web/js/demo-steps.js';
import { store } from '../../../src/roccia_music/studio/web/js/store.js';

test('the guide requires an isolated API before touching the transport or project', async () => {
  store._reset();
  let stopped = false;
  store.services.audio = { stop() { stopped = true; } };
  await assert.rejects(showStep('kick'), /Sessione demo/);
  disposeSteps();
  assert.equal(stopped, false);
  assert.equal(store.state.project, null);
  store._reset();
});

test('the guide follows live revisions, saves, rewinds and recovers after manual edits', async t => {
  // Browser tests exercise the rendered controls. Stub only the output devices,
  // frame and DOM here so the real Studio file reader and history run in Node.
  t.after(() => {
    disposeSteps();
    shutdown();
    store._reset();
    delete globalThis.requestAnimationFrame;
    delete globalThis.document;
  });
  const api = createDemoAPI();
  const home = { hidden:true };
  const button = { click() { home.hidden = false; } };
  globalThis.document = { querySelector: s => s==='#avvio' ? home : s==='.hud-numero' ? button : null };
  globalThis.requestAnimationFrame = fn => setImmediate(fn);
  let starts = 0, records = 0;
  store.services.api = api;
  store.services.actions = {
    ...actions,
    async openView(view) { store.set({ view }); return true; },
    async vinyl() {
      assert.equal(masterRecord(store.state.project,store.state.version).nome,'v2');
      ++records;
    },
  };
  store.services.audio = {
    load() {}, unlock() {}, setLoop() {},
    play() { ++starts; store.set({playing:true}); },
    stop() { store.set({playing:false}); },
  };
  await showStep('project');
  for (const [i,name] of ['kick','bass','music','full'].entries()) {
    await showStep(name);
    assert.equal(store.state.model.tracks.length, [1,2,3,6][i]);
    assert.equal(store.state.version, i<3 ? 'live' : 'v1');
    assert.equal(starts,1);
  }
  await showStep('library');
  assert.equal(store.state.view,'costellazione');
  await showStep('constellation');
  assert.equal(store.state.version,'v2');
  await showStep('library');
  assert.equal(store.state.version,'v1');
  await showStep('full');
  await showStep('music');
  assert.equal(store.state.model.tracks.length,3);
  assert.equal(store.state.version,'live');
  await showStep('full');
  assert.equal(store.state.version,'v1');
  await showStep('library');
  store.set({dirty:true});
  await showStep('constellation');
  assert.equal(store.state.dirty,false);
  await showStep('voice');
  assert.deepEqual(store.state.voiceDrafts,[{slot:1,from:0}]);
  assert.equal(store.state.voiceRec,null);
  await showStep('mix');
  assert.equal(store.state.voiceDrafts.length,0);
  assert.equal(store.state.view,'scolpisci');
  await showStep('versions');
  assert.equal(home.hidden,false);
  await showStep('master');
  assert.equal(records,1);
  assert.equal(store.state.playing,false);
  await showStep('finale');
  assert.equal(store.state.playing,true);
});
