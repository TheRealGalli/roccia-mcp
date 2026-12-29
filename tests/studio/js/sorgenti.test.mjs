import {test} from 'node:test';
import assert from 'node:assert/strict';
import {songSurface} from '../../../src/roccia_music/studio/web/js/sorgenti.js';
import {buildModel} from '../../../src/roccia_music/studio/web/js/model.js';
import {gesture} from '../../../src/roccia_music/studio/web/js/gesto.js';
import {beatRequest,initFolder} from '../../../src/roccia_music/studio/web/js/folder.js';
import {ideas} from '../../../src/roccia_music/studio/web/js/intro.js';

test('Studio only resumes a connected project and always links to MCP',()=>{
  let refresh;
  const store={state:{projects:[]},services:{},on:(_,fn)=>refresh=fn};
  const el={querySelector:s=>s.includes('canvas')?null:{addEventListener(){}},addEventListener(){}};
  const page=initFolder({store,el,actions:{}});
  page.showProjects();
  assert.match(el.innerHTML,/Apri cartella.*data-az="scarica".*Scarica MCP/);
  assert.match(el.innerHTML,/king-head[\s\S]*RocciaMCP\.com[\s\S]*Come funziona[\s\S]*instagram\.com\/therealgallo\.recs\//);
  assert.match(el.innerHTML,/rocciamcp\.com\/Roccia%20MCP\.zip/);
  assert.doesNotMatch(el.innerHTML,/\bV[67]\b/i);
  const project={p:'progetti/brano',titolo:'Luce & sale',versioni:0};
  store.state.projects=[project];
  refresh(['projects']);
  assert.doesNotMatch(el.innerHTML,/Riprendi|Nuovo progetto|LUCE|>VUOTO</i);
  project.versioni=1;
  refresh(['projects']);
  assert.doesNotMatch(el.innerHTML,/Riprendi|king-location/);
  store.state.folder={configurata:true,esiste:true};
  refresh(['folder']);
  assert.match(el.innerHTML,/pieno.*Riprendi.*>MCP/);
  assert.doesNotMatch(el.innerHTML,/Scarica MCP/);
  assert.match(el.innerHTML,/LUCE &amp; SALE/);
  assert.equal(page.showNewProject,undefined);
  assert.equal(new Set(ideas.map(i=>i.text)).size,25);
  for(const idea of ideas) {
    const prompt=beatRequest(idea);
    assert.ok(prompt.startsWith(idea.text));
    assert.match(prompt,/sounds_search.*studio_constellation.*search.*studio_variations.*audition_bars/);
    assert.match(prompt,/Solo per un brano nuovo.*project_new.*stesso project_dir.*patch.title/);
    assert.ok(prompt.includes(idea.genre) && prompt.includes(idea.bpm+" BPM"));
    assert.match(prompt,/roccia-mcp\/tree\/main.*AGENTS\.md.*Conserva progetti.*Node\.js 22\.12.*studio_constellation.*studio_montage/);
    assert.match(prompt,/prima di scaricare.*motore.*titolo.*project_new.*v1.json.*notes.mid/);
  }
  page.hide();
});

test('the two directions wrap, vocal layers keep individual curves, base edits exclude all voice stems',()=>{
  const parts=[{from:0,to:8,length_bars:8}];
  const arr={bpm:96,bars:8,tracks:['oud','voce','voce-2','double-wide'].map((id,i)=>({
    id,bus:i?'voce':'music',stem:'parts/'+id+'.wav',parts,pan:i*.1,
    inserts:[{effect:'gain',params:{db:-i}}],eq:[[570,-i,.73]],
    automation:[{type:'reverb',points:[[0,.1],[4,.3+i*.01]]}]
  }))};
  const state={model:buildModel(arr),playing:true,mute:[],solo:[],mode:'anteprima'};
  let dots=[],live=[],tap;
  const G={w:1400,h:900,clear(){dots=[];},glyph(x,y,m){if(m==='●')dots.push({x,y});},text(){},rect(){},ring(){},line(){}};
  const store={state,set:o=>Object.assign(state,o),services:{
    audio:{setLive:(id,patch)=>{if(patch)live.push(id);},spectrum:ids=>{tap=ids;}},
    actions:{apply:(label,fn)=>state.model=buildModel(fn(structuredClone(state.model.arr)))}
  }};
  const wave=songSurface({G,store});
  const play=()=>wave.frame(.2);
  function stroke(){
    const {x,y}=dots[14];
    wave.pointer({type:'down',x,y});
    for(const type of ['move','up'])wave.pointer({type,x:x+12,y:y-90});
  }
  play();
  assert.deepEqual(tap,['oud']);
  stroke();
  assert.deepEqual(live,['oud']);
  wave.toggle();
  assert.equal(wave.lane,0);
  wave.key({key:'Escape'});
  wave.toggle();play();
  assert.deepEqual(tap,['voce']);
  stroke();
  assert.ok(wave.pending);
  assert.equal(wave.undoTrial(),true);
  assert.equal(wave.pending,false);
  wave.choose(2);play();
  assert.deepEqual(tap,['voce-2','double-wide']);
  live=[];stroke();
  assert.deepEqual(live,tap);
  wave.key({key:'Tab'});
  const next=state.model.arr.tracks;
  assert.deepEqual(next.slice(0,2),arr.tracks.slice(0,2));
  for (const i of [2,3]) {
    const t=next[i],prior=arr.tracks[i];
    assert.deepEqual(t.automation,prior.automation);
    assert.equal(t.pan,prior.pan);
    assert.deepEqual(t.inserts[0],prior.inserts[0]);
    assert.deepEqual(t.eq[0],prior.eq[0]);
    assert.ok(t.inserts.some(x=>x.effect==='compressor'));
  }
  play();wave.toggle();play();
  assert.deepEqual(tap,['oud']);
  wave.toggle();play();
  assert.deepEqual(tap,['voce-2','double-wide']);
  wave.unmount();
});

test('a double has more space than a lead, controlled by the same movement',()=>{
  const wet=lane=>gesture({family:'voice',band:2,lane,x:.62,y:.7}).steps.find(s=>s.effect==='reverb').params.wet;
  assert.ok(wet(2)>wet(1)*1.5);
});
