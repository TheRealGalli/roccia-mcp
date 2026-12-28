import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { orchestra, palette } from '../../../src/roccia_music/studio/web/js/orchestra.js';
import { affinityModes, automatedLevels } from '../../../src/roccia_music/studio/web/js/affinita.js';

const dark=[-4,-8,-14,-50,-60,-60,-60], bright=[...dark].reverse();
const pad={ref:'base',category:'synth',role:'pad',bands:dark,duration_s:1,bpm:120,root_midi:60};
const pair=[{...pad,ref:'twin'},{...pad,ref:'bright',bands:bright}];
function stage({original=pad,items=pair,hits=[[0,0,1,60,4]],other,reverse=false,choke=false,ranges,key,automation,locks=[]}={}) {
  const arr={bpm:120,bars:4,key,meta:{roccia_locks:{line:locks}},
    sounds:{line:{file:original.ref,root_midi:original.root_midi},rival:{file:'other',root_midi:60}},
    tracks:[{id:'line',bus:original.category==='drums'?'drums':'music',sound:'line',automation,parts:[{hits,align_end:reverse,choke}]}]};
  const catalog=[original,...items];
  if (other) {
    arr.tracks.push({id:'rival',bus:'music',sound:'rival',parts:[{hits:other.hits ?? hits}],
      automation:other.automation,mute:other.mute,gain_db:other.gain_db});
    catalog.push({...pad,ref:'other',bands:other.bands,upload:true});
  }
  const saved=structuredClone(arr);
  const model=buildModel(arr);
  const engine=orchestra(model,palette(catalog),null,new Set(['line']),null,'simili',ranges);
  return mode=>{
    engine.setMode(mode);
    const results=engine.ranked('line').map(({d,reason,score})=>({ref:d.item.ref,reason,score}));
    assert.deepEqual(model.arr,saved);
    return results;
  };
}

test('simili follows colour, inaspettati favours contrast and compatibili finds space under simultaneous notes',()=>{
  const rank=stage({other:{bands:dark}});
  assert.equal(rank('simili')[0].ref,'twin');
  assert.match(rank('simili')[0].reason,/Colore vicino/);
  assert.equal(rank('inaspettati')[0].ref,'bright');
  assert.match(rank('inaspettati')[0].reason,/Più brillante/);
  const open=rank('compatibili');
  assert.equal(open[0].ref,'bright');
  assert.match(open[0].reason,/Meno sovrapposizione stimata/);
  assert.deepEqual(rank('compatibili'),open);
  const occupied=stage({other:{bands:bright}})('compatibili');
  assert.equal(occupied[0].ref,'twin');
  assert.match(occupied[1].reason,/Più sovrapposizione stimata/);
});

test('only audible overlap counts, including tails leading into a selected interval',()=>{
  const dry=stage()('compatibili');
  for (const opts of [{mute:true},{gain_db:-65},{automation:[{type:'volume',points:[[0,-70]]}]},
    {hits:[[0,4,1,60,4]]},{bands:null},{bands:Array(7).fill(-60)}]) {
    assert.deepEqual(stage({other:{bands:dark,...opts}})('compatibili'),dry);
  }
  const pickup=stage({hits:[[1,0,1,60,4]],other:{bands:dark,hits:[[0,14,1,60,6]]},ranges:[[1,2]]});
  assert.equal(pickup('compatibili')[0].ref,'bright');
});

test('written notes in disjoint windows and reverse events at the right boundary set the register',()=>{
  const items=[48,72].map(root_midi=>({...pad,root_midi,ref:String(root_midi)}));
  const hits=[[0,0,1,48,1],[1,0,1,72,1],[1,3,1,72,1],[1,9,1,72,1],[2,0,1,48,1]];
  const low=stage({hits,items,ranges:[[0,1],[2,3]]})('compatibili');
  const high=stage({hits,items,ranges:[1,2]})('compatibili');
  assert.equal(low[0].ref,'48');
  assert.equal(high[0].ref,'72');
  assert.match(low[0].reason,/Registro vicino/);
  assert.match(high[1].reason,/Trasposizione ampia/);
  const edge=stage({items,hits:[[1,0,1,72,1],[2,0,1,48,1]],ranges:[1,2],reverse:true});
  assert.equal(edge('compatibili')[0].ref,'48');
});

test('the optional tonic follows the project key only when notes are free',()=>{
  const items=[60,66].map(root_midi=>({...pad,root_midi,ref:String(root_midi),bands:null,bpm:null,duration_s:null}));
  const params={items,key:'C minor',hits:[[0,0,1]]};
  const tonal=stage(params)('compatibili');
  assert.equal(tonal[0].ref,'60');
  assert.ok(tonal[0].score>tonal[1].score);
  assert.match(tonal[0].reason,/Vicino alla tonica/);
  const locked=stage({...params,locks:['notes']})('compatibili');
  assert.equal(locked[0].score,locked[1].score);
  assert.doesNotMatch(locked[0].reason,/tonica/);
});

test('same colour favours the original role in simili and another instrument in inaspettati',()=>{
  const items=[{...pad,ref:'same'},{...pad,ref:'new',role:'pluck'}];
  const rank=stage({items});
  assert.equal(rank('simili')[0].ref,'same');
  assert.equal(rank('inaspettati')[0].ref,'new');
  assert.match(rank('inaspettati')[0].reason,/Ruolo diverso/);
});

test('transposing a sample by an octave moves its estimated spectrum and shortens its duration',()=>{
  const narrow=[-60,-60,-60,-1,-18,-60,-60];
  const original={...pad,bands:narrow};
  const items=[{...original,ref:'raw',root_midi:48,duration_s:2},
    {...original,ref:'adjusted',root_midi:48,duration_s:2,bands:[-60,-60,-1,-60,-60,-60,-60]}];
  const [a,b]=stage({original,items,hits:[[0,0,1,60]]})('simili');
  assert.equal(a.ref,'adjusted');
  assert.ok(a.score>b.score);
  assert.match(a.reason,/Colore vicino/);
  const shorter={...items[1],duration_s:1,ref:'shorter'};
  const timed=stage({original,items:[shorter,items[1]],hits:[[0,0,1,60]]})('simili');
  assert.ok(timed[0].ref==='adjusted' && timed[0].score>timed[1].score);
});

test('tempo multiples, duration gates and repeated attacks distinguish sustained and short percussion',()=>{
  const original={ref:'base',category:'drums',role:'kick',duration_s:.2,bpm:120};
  const hits=[[0,0,1],[0,2,1],[0,4,1],[0,6,1]];
  const items=[60,90,120,240].map(bpm=>({...original,ref:String(bpm),bpm}));
  items.push({...original,ref:'long',duration_s:1.5});
  const ranked=stage({original,items,hits})('compatibili');
  const score=id=>ranked.find(x=>x.ref===id).score;
  assert.equal(score('120'),score('60'));
  assert.equal(score('120'),score('240'));
  assert.ok(score('120')>score('90'));
  assert.match(ranked.at(-1).reason,/Coda lunga/);
  const gated=stage({original,items,hits:hits.map(h=>[...h,null,1])})('compatibili');
  assert.equal(gated.find(x=>x.ref==='120').score,gated.find(x=>x.ref==='long').score);
});

test('older packs fall back to brightness, missing values do not imply novelty',()=>{
  const original={...pad,bands:undefined,x:.1};
  const items=[{...original,ref:'near',x:.12},{...original,ref:'far',x:.9},
    {...original,ref:'unknown',x:null,bands:'invalid',duration_s:null,bpm:null}];
  const rank=stage({original,items});
  assert.equal(rank('simili')[0].ref,'near');
  assert.equal(rank('inaspettati')[0].ref,'far');
  for (const mode of Object.keys(affinityModes)) {
    assert.ok(rank(mode).every(x=>Number.isFinite(x.score) && x.score>=0 && x.score<=5 && x.reason.length));
  }
});

test('the full library is ranked with a bounded shortlist and stable results after switching modes',t=>{
  const items=Array.from({length:5800},(_,i)=>({...pad,ref:String(i),bands:i%2 ? dark : bright,root_midi:48+i%25}));
  const start=performance.now();
  const rank=stage({items,other:{bands:bright}});
  const a=rank('simili');
  for (const mode of Object.keys(affinityModes)) assert.equal(rank(mode).length,80);
  assert.deepEqual(rank('simili'),a);
  t.diagnostic('5,800 descriptors, palette and four rankings: '+Math.round(performance.now()-start)+' ms');
});

test('a short low grace note cannot hide a truncated upper sustain behind the mean gate',()=>{
  const original={...pad,duration_s:2};
  const items=[{...pad,ref:'short',duration_s:.6},{...original,ref:'full'}];
  const rank=stage({original,items,hits:[[0,0,1,48,1],[0,2,1,72,8]]});
  for (const mode of Object.keys(affinityModes)) {
    const [a,b]=rank(mode);
    assert.ok(a.ref==='full' && a.score>b.score, JSON.stringify([a,b]));
    assert.match(b.reason,/Durata insufficiente/);
  }
  const clipped=stage({original,items,hits:[[0,0,1,48,1],[0,2,1,72,2]]})('compatibili');
  assert.equal(clipped[0].score,clipped[1].score);
});

test('a long held note matters more for register than brief quiet ornaments',()=>{
  const original={...pad,duration_s:3,bands:null,bpm:null};
  const items=[54,66].map(root_midi=>({...original,ref:String(root_midi),root_midi}));
  const rank=stage({original,items,hits:[[0,0,.2,54,1],[0,1,.2,54,1],[0,2,1,66,8]]});
  assert.equal(rank('compatibili')[0].ref,'66');
});

test('choke at the next section limits a tail even though its trigger is outside the selection',()=>{
  const original={ref:'base',category:'drums',role:'hat',duration_s:1};
  const items=[{...original,ref:'long'},{...original,ref:'short',duration_s:.125}];
  const options={original,items,hits:[[0,15,1],[1,0,1]],ranges:[[0,1]]};
  const open=stage(options)('compatibili');
  const muted=stage({...options,choke:true})('compatibili');
  assert.ok(open[0].ref==='long' && open[0].score>open[1].score);
  assert.equal(muted[0].score,muted[1].score);
});

test('a shorter free decay is not a warning about written notes if the gates still fit',()=>{
  const original={...pad,duration_s:2};
  const items=[{...pad,ref:'short',duration_s:1}];
  const [a]=stage({original,items,hits:[[0,0,1,60,2],[1,0,1,60]]})('compatibili');
  assert.match(a.reason,/Coda più breve/);
  assert.doesNotMatch(a.reason,/insufficiente/);
});

const band=i=>Array.from({length:7},(_,j)=>j===i?-1:-60);
const original={...pad,bands:band(2)};
const local={original,items:[{...original,ref:'low'},{...original,ref:'mid',bands:band(3)}]};
const rival={bands:band(2)};
const env=points=>[{type:'volume',points}];
const compare=opts=>stage({...local,...opts})('compatibili');

test('a rival fades in and out before the selected attack, even in a single sustained note',()=>{
  const hits=[[0,4,1,60,4]],other={...rival,hits:[[0,0,1,60,8]]};
  const ramp=points=>compare({hits,other:{...other,automation:env(points)}});
  assert.deepEqual(ramp([[0,0],[.25,-70]]),compare({hits}));
  assert.deepEqual(ramp([[0,-70],[.25,0]]),compare({hits,other}));
  const dry=compare({}),quiet=compare({other:{...rival,gain_db:-40}}),loud=compare({other:rival});
  const score=result=>result.find(x=>x.ref==='low').score;
  assert.equal(quiet[0].ref,'low');
  assert.equal(loud[0].ref,'mid');
  assert.ok(Math.abs((score(dry)-score(quiet))/(score(dry)-score(loud))-.01)<1e-5);
  assert.doesNotMatch(quiet[1].reason,/sovrapposizione/);
});

test('each side follows only the pitches playing together, including chords and overlaps into a selection',()=>{
  const hits=[[0,0,1,60,4]];
  const mixed=[...hits,[1,0,1,84,16],[2,0,1,84,16],[3,0,1,84,16]];
  assert.deepEqual(compare({other:{...rival,hits:mixed}}),compare({other:rival}));
  const line=[...hits,[1,0,1,72,4],[2,0,1,72,4],[3,0,1,72,4]];
  const top=compare({hits:line,other:{...rival,hits}})[0];
  assert.equal(top.ref,'mid');
  assert.match(top.reason,/Meno sovrapposizione/);
  const chord=[...hits,[0,0,1,72,4]];
  const a=compare({hits:chord,other:{...rival,hits}});
  assert.deepEqual(a,compare({hits:[...chord].reverse(),other:{...rival,hits}}));
  assert.doesNotMatch(compare({hits:chord})[0].reason,/sovrapposizione/);
  const pickup={hits:[[1,0,1,60,2]],ranges:[[1,2]]};
  assert.deepEqual(compare({...pickup,other:{...rival,hits:[[0,14,1,60,4],[1,8,1,84,2]]}}),
    compare({...pickup,other:rival}));
});

test('the part is available only when its sounding span meets the opening fader',()=>{
  const automation=env([[0,-70],[.125,-70],[.25,0]]);
  assert.equal(compare({automation}).length,2);
  assert.deepEqual(compare({automation,hits:[[0,0,1,60,2]]}),[]);
  assert.deepEqual(compare({automation,ranges:[[0,.125]]}),[]);
  assert.deepEqual(compare({automation,hits:[[0,0,1,84,4]]}),[]);
  assert.equal(compare({automation:env([[0,0],[1,-70]]),hits:[[1,0,1,60]],reverse:true}).length,2);
  assert.deepEqual(compare({automation:env([[0,-70],[1,-70],[1.1,0]]),hits:[[1,0,1,60]],reverse:true}),[]);
});

test('volume uses linear gain area with a floor and ceiling, even for peaks within one sixteenth',()=>{
  const t={gain_db:0,sound_gain_db:0,kind:'sound'};
  const model={barS:2,bars:1},events=[{t:0,vel:1,bar:0,step:0,max_s:.125}];
  const level=points=>automatedLevels({...t,automation:env(points)},events,{len:1},model,[[0,1]])[0];
  const peak=level([[0,-72],[1/64,18],[1/32,-72]]);
  const expected=.5*((10**.6-.001)*20/Math.LN10+6*10**.6)/90;
  assert.ok(Math.abs(peak-expected)<1e-10);
  assert.equal(level([[0,-60]]),0);
  assert.equal(level([[0,0]]),1);
});
