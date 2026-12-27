import test from 'node:test';
import assert from 'node:assert/strict';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { adjacentSection, barAtFraction, namedSections, overviewPeaks, wantsOverview } from '../../../src/roccia_music/studio/web/js/tela-mappa.js';
import { bandBarAt, barActivity, fitCam, gutterRowAt, hitTestTela, songGrid, telaLayout } from '../../../src/roccia_music/studio/web/js/vista-geo.js';

test('named jumps use the real arrangement, preserve repeated titles and skip gaps', () => {
  const model = buildModel({bars:32,sections:{hook2:[24,32],verse:[0,8],hook1:[12,16]},
    meta:{roccia_scene:{hook1:{title:'Ritorno'},hook2:{title:'Ritorno'}}},tracks:[]});
  model.sections.push({name:'invalid',from:32,to:32},{name:'out',from:-1,to:2});
  const sections = namedSections(model);
  assert.deepEqual(sections.map(s=>s.name),['verse','hook1','hook2']);
  assert.deepEqual(sections.map(s=>s.title),[undefined,'Ritorno','Ritorno']);
  assert.equal(adjacentSection(sections,2,1).from,12);
  assert.equal(adjacentSection(sections,17,1).from,24);
  assert.equal(adjacentSection(sections,24.3,-1).from,12);
  assert.equal(adjacentSection(sections,26,-1).from,24);
  assert.equal(adjacentSection(sections,0,-1),undefined);
  assert.equal(adjacentSection(sections,24,1),undefined);
  assert.equal(adjacentSection([],2,1),undefined);
});

test('the map is reserved for long, dense or structured songs', () => {
  const small = buildModel({bars:8,tracks:[]});
  assert.equal(wantsOverview(small),false);
  assert.equal(wantsOverview({...small,bars:24}),true);
  assert.equal(wantsOverview({...small,tracks:Array(12)}),true);
  assert.equal(wantsOverview(buildModel({bars:8,tracks:[],sections:{x:[0,2],y:[2,4],z:[4,8]}})),true);
});

test('the overview includes stems, keeps sparse peaks and reaches both ends', () => {
  const grid = songGrid(buildModel({bars:1024,tracks:[
    {id:'base',bus:'music',stem:'test.wav',parts:[{from:0,to:2}]},
    {id:'kick',bus:'drums',sound:'kick',parts:[{hits:[[1023,15,.9]]}]},
  ]}));
  const peaks = overviewPeaks(barActivity(grid),64);
  assert.equal(peaks.length,64);
  assert.equal(peaks[0],1);
  assert.equal(peaks[1],0);
  assert(peaks[63]>0);
  assert.deepEqual([...overviewPeaks([.25,.5],200)],[.25,.5]);
  assert.deepEqual([-1,0,.25,.5,1,1.1].map(x=>barAtFraction(x,128)),[0,0,32,64,127,127]);
});

test('headroom leaves hits, voice lanes, bar numbers and row handles aligned', () => {
  const tracks = Array.from({length:18},(_,i)=>({id:'s'+i,bus:'music',sound:'sample',parts:[{hits:[[0,1,.6]]}]}));
  tracks.push({id:'voce',bus:'voce',stem:'v.wav',parts:[{from:2,to:5}]});
  const model = buildModel({bars:32,tracks});
  const layout = telaLayout(model,390,680,undefined,{topInset:38});
  const {gridT,gridL,gridW,rows,total} = layout;
  assert.equal(layout.top,telaLayout(model,390,680).top+38);
  const cam = fitCam(total);
  assert.equal(hitTestTela(layout,cam,gridL+1,rows[0].y).id,'s0');
  assert.equal(gutterRowAt(layout,gridL-20,rows[7].y),7);
  assert.equal(bandBarAt(layout,cam,gridL+gridW*.5,gridT-19),16);
  assert.equal(rows.at(-1).members[0].id,'voce');
  assert(rows.at(-1).y > layout.gridB);
});

test('a dense overview keeps the last row above the mobile sheet', () => {
  const tracks = Array.from({length:80},(_,i)=>({id:'s'+i,bus:'music',sound:'sample',parts:[]}));
  const model = buildModel({bars:32,tracks});
  const layout = telaLayout(model,320,364,undefined,{topInset:38});
  assert(layout.rows.at(-1).y < layout.bottom);
  assert.equal(gutterRowAt(layout,layout.gridL-18,layout.rows.at(-1).y),79);
});
