import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actions, masterRecord, shutdown } from '../../../src/roccia_music/studio/web/js/app.js';
import { createAscolta } from '../../../src/roccia_music/studio/web/js/ascolta.js';
import { createDemoAPI } from '../../../src/roccia_music/studio/web/js/demo-project.js';
import { showStep, disposeSteps } from '../../../src/roccia_music/studio/web/js/demo-steps.js';
import { gutterRowAt, telaLayout } from '../../../src/roccia_music/studio/web/js/vista-geo.js';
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
    delete globalThis.DOMRect;
  });
  const home = { hidden:false };
  const button = { click() { home.hidden = false; } };
  const viewport = { left:0,top:0,width:1280,height:800 };
  globalThis.DOMRect = class {
    constructor(x,y,width,height) { Object.assign(this,{x,y,width,height}); }
  };
  globalThis.document = {
    body:{append(){}},
    createElement() { return {setAttribute(){},querySelector(){return {};},showModal(){}}; },
    querySelector(s) {
      if (s==='#avvio') return home;
      if (s==='.hud-numero') return button;
      if (s==='#tela') return { getBoundingClientRect:()=>viewport };
      return null;
    },
  };
  globalThis.requestAnimationFrame = fn => setImmediate(fn);
  let starts = 0, records = 0;
  function freshStudio() {
    store._reset();
    home.hidden = false;
    store.services.api = createDemoAPI();
    store.services.ascolta = createAscolta(store);
    store.services.actions = {
      ...actions,
      async openProject(...args) { home.hidden=true; await actions.openProject(...args); },
      async openView(view) { store.set({ view }); return true; },
      async vinyl() {
        assert.equal(masterRecord(store.state.project,store.state.version).nome,'v5');
        ++records;
      },
      palette(search) { assert.equal(search,'REAPER'); },
    };
    store.services.audio = {
      ctx:{state:'running'}, load() {}, unlock() {}, setLoop() {}, setIsolation(){}, preview(){},
      async play() { ++starts; store.set({playing:true}); },
      stop() { store.set({playing:false}); },
    };
  }
  freshStudio();
  await showStep('project');
  for (const [i,name] of ['kick','bass','music','full'].entries()) {
    await showStep(name);
    assert.equal(store.state.model.tracks.length, [1,2,3,6][i]);
    assert.equal(store.state.version, i<3 ? 'live' : 'v1');
    assert.equal(starts,1);
  }
  await showStep('solo');
  assert.deepEqual(store.state.solo,['bass']);
  await showStep('library');
  assert.deepEqual(store.state.solo,[]);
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
  await showStep('takes');
  assert.equal(store.state.version,'v3');
  await showStep('doubles');
  assert.equal(store.state.version,'v4');
  await showStep('comp');
  assert.equal(store.state.version,'v5');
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

  // A take switch saves automatically. A rapid Next must not reuse its
  // version number, nor lose the choice when adding the second vocal lane.
  freshStudio();
  await showStep('takes');
  assert.equal(actions.chooseVoiceTake('voce',1),true);
  await showStep('doubles');
  assert.equal(store.state.version,'v5');
  assert.equal(actions.chooseVoiceTake('voce-2',1),true);
  await showStep('comp');
  assert.equal(store.state.version,'v7');
  assert.equal(store.state.project.versioni.length,7);

  // Every screen can be a chapter's entry point. Go straight there, then
  // immediately go back even when the previous score has never been opened.
  const names = store.services.api.demo.stageNames;
  assert.equal(names.length,26);
  for (const [i,name] of names.entries()) {
    freshStudio();
    const step = await showStep(name);
    assert.equal(store.services.api.demo.current(),name);
    assert.equal(store.state.voiceRec,null);
    if (['lines','chat','solo','comp','vocalchat','stems'].includes(name)) {
      const rect = step.target();
      assert.ok(rect.width > 0 && rect.height > 0 && rect.y + rect.height <= viewport.height,name);
    }
    if (name==='chat' || name==='vocalchat') {
      for (const height of [550,810]) {
        viewport.height=height;
        const {x,y,width,height:h}=step.target();
        const layout=telaLayout(store.state.model,viewport.width,height);
        const row=gutterRowAt(layout,x+width/2,y+h/2);
        assert.equal(row+1,name==='chat'?4:8);
      }
    }
    if (i) {
      await showStep(names[i-1]);
      assert.equal(store.services.api.demo.current(),names[i-1]);
    }
  }
});
