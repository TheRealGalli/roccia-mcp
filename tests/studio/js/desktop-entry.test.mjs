import test from 'node:test';
import assert from 'node:assert/strict';
import { initFolder } from '../../../src/roccia_music/studio/web/js/folder.js';
import { installDom } from './dom-stub.mjs';

test('desktop offers a tour before installation, preserves retry and only hides download for a linked Studio', t => {
  const dom=installDom(), el=dom.els.avvio;
  const store={state:{projects:[]},services:{api:{portal:true,mode:'cartella'}},on(){}};
  const page=initFolder({store,el,actions:{}});
  t.after(()=>{page.hide(); dom.stop();});
  page.showFolder();
  assert.match(el.innerHTML,/Come funziona[\s\S]*data-az="demo">Demo<\/button>/);
  const initial=el.innerHTML;
  assert.match(initial,/Apri cartella.*data-az="scarica".*Scarica MCP/);
  assert.doesNotMatch(initial,/king-repo|Riapri Roccia MCP/);
  assert.doesNotMatch(el.innerHTML,/king-steps|Copia per|Scrivi la tua|I tuoi progetti/i);

  // The download may still be pending, blocked or cancelled in the browser.
  el.closest=()=>el;
  el.dataset.az='scarica';
  el.dispatch('click');
  assert.match(el.querySelector('.king-next [role="status"]').textContent,/ZIP/);
  assert.equal(el.querySelector('[data-az="scarica"]').hidden,false);
  page.showFolder();
  assert.match(el.innerHTML,/Scarica MCP/);

  store.state.folder={configurata:true,esiste:true,nome:'Roccia MCP'};
  page.showProjects();
  assert.doesNotMatch(el.innerHTML,/Scarica MCP|Riprendi/);
  assert.match(el.innerHTML,/Apri cartella.*>MCP ↗/);
  store.state.projects=[{p:'progetti/ferro',titolo:'Ferro',versioni:1}];
  page.showProjects();
  assert.match(el.innerHTML,/Riprendi.*>MCP ↗/);
  assert.doesNotMatch(el.innerHTML,/Scarica MCP/);
  assert.match(el.innerHTML,/data-az="demo"/);
  for(const permesso of ['prompt','denied','none']) {
    store.state.folder={configurata:true,esiste:false,permesso,nome:'Roccia MCP'};
    page.showFolder();
    assert.equal(el.innerHTML,initial);
  }
});
