import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom-stub.mjs';

test('English controls preserve arrangement keys, user titles and command routing', async t => {
  const dom = installDom();
  t.after(() => dom.stop());
  document.defaultView = { navigator: { languages: ['en-GB'] } };
  globalThis.__ROCCIA_NO_BOOT__ = true;
  const { VIEW_INFO, GLOBAL_KEYS, finalRequest } = await import('../../../src/roccia_music/studio/web/js/app.js');
  const { initPalette } = await import('../../../src/roccia_music/studio/web/js/palette.js');
  const { roleWord, roleLabel } = await import('../../../src/roccia_music/studio/web/js/costellazione-geo.js');
  const { selectionLabel } = await import('../../../src/roccia_music/studio/web/js/dock.js');
  const { nomeNota } = await import('../../../src/roccia_music/studio/web/js/nota.js');
  const { variantOf, revisionLabel } = await import('../../../src/roccia_music/studio/web/js/varianti.js');
  assert.deepEqual(Object.keys(VIEW_INFO), ['tela', 'scolpisci', 'costellazione']);
  assert.deepEqual(Object.values(VIEW_INFO).map(v => v.nome), ['CANVAS', 'SOUND', 'LIBRARY']);
  assert.equal(GLOBAL_KEYS.find(([key]) => key === '⌘S')[1], 'save a new revision');
  assert.equal(selectionLabel({scope:'zona', bars:[1,3], hits:[{}]}), 'BARS 1–3 · 1 HIT');
  assert.equal(nomeNota(60), 'C4');
  assert.equal(roleLabel('kick'), 'KICK');
  assert.equal(roleWord('kick'), 'CASSA', 'search and ID vocabulary does not depend on UI language');
  const version = {nome:'v8', variant:{id:5,revision:1,title:'La città · 雨'}};
  assert.equal(variantOf(version).title, version.variant.title);
  assert.equal(revisionLabel(version), 'Variant V5 · Revision V1');
  const request = finalRequest({project:{p:'progetti/brano'},version:version.nome,model:{title:version.variant.title}}, {auto:true});
  for (const fragment of ['progetti/brano/arrangements/v8.json', 'renders/v8/', 'La città · 雨',
    'studio_inspect', 'studio_diagnose', 'measure_mix', 'Never delete versions or run project_finalize', '{"auto":true}']) {
    assert.ok(request.includes(fragment), fragment);
  }
  const el = document.createElement('div');
  let saved = 0;
  const store = {state:{model:{tracks:[]},version:version.nome,view:'tela'},services:{}};
  const menu = initPalette({el,store,actions:{save:()=>saved++}});
  menu.open('save');
  assert.match(el.querySelector('.pal-lista').innerHTML, />SAVE</);
  el.querySelector('.pal-in').dispatch('keydown',{key:'Enter'});
  assert.equal(saved, 1);
});
