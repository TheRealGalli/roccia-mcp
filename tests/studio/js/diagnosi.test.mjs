import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom-stub.mjs';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { store } from '../../../src/roccia_music/studio/web/js/store.js';
import { checkReview, openDiagnosis, reviewTarget } from '../../../src/roccia_music/studio/web/js/diagnosi.js';

const fixture=()=>buildModel({
  bars:6,bpm:120,title:'Brano',
  sounds:{kit:{file:'/private/drum.wav'}},
  tracks:[
    {id:'kick',sound:'kit',bus:'drums',parts:[{hits:[[1,0,1],[1,8,.8],[4,0,.8]]}]},
    {id:'sub',stem:'parts/private.wav',bus:'bass',parts:[{from:1,to:5,length_bars:4}]},
  ],
});
const report=()=>({
  schema:'roccia.mix-review/1',version:'v2',sha256:'c'.repeat(64),summary:'Un punto da riascoltare.',
  coverage:{measured:2,active:2,windows:4,limited:false},
  render:{status:'matched_score',lufs:-10,true_peak_db:-1,target_lufs:-10,ceiling_db:-1},
  issues:[{code:'kick_bass',title:'Cassa e basso',reason:'Presenza comune fra 35 e 75 Hz.',action:'Verifica il basso.',
    tracks:['kick','sub'],severity:'review',seconds:[2.2,2.5],bars:[1.1,1.25],section:'Intro',band_hz:[35,75],
    overlap_ms:300,protected:true,holds:{kick:'Controlli bloccati'}}],
});
const elements=root=>[root,...root.children.flatMap(elements)];
const find=(root,cls)=>elements(root).find(e=>e.className.split(' ').includes(cls));
const labels=root=>elements(root).map(e=>e.textContent).join(' ');

function setup(t,reviewMix=async()=>report()) {
  const dom=installDom();
  store._reset();
  t.after(()=>{store._reset(); dom.stop();});
  const proto=Object.getPrototypeOf(document.body);
  proto.setAttribute=function(k,v){this[k]=v;};
  proto.replaceChildren=function(){this.children=[];};
  proto.showModal=function(){this.open=true;};
  proto.close=function(){this.open=false;this.onclose?.();};
  proto.select=function(){this.selected=true;};
  document.querySelector=()=>null;
  const model=fixture(),calls=[],events=[];
  store.services.api={reviewMix:(...args)=>{calls.push(args);return reviewMix(...args);}};
  store.services.audio={
    position:()=>8.5,
    play:async at=>{events.push(['play',at]);store.set({playing:true});},
    stop:()=>{events.push(['stop']);store.set({playing:false});},
    seek:at=>events.push(['seek',at]),
    setLoop:loop=>store.set({loop}),
  };
  store.services.actions={toast:text=>events.push(['toast',text]),
    select:selection=>store.set({selection}),
    openView:async view=>{store.set({view});return true;}};
  store.set({model,version:'v2',project:{p:'progetti/demo'},view:'tela',loop:[4,5],backend:'server'});
  return {model,calls,events};
}

test('validate saved identity, bounded windows, metrics and track references before navigation',()=>{
  const model=fixture();
  const valid=report();
  assert.equal(checkReview(valid,model,'v2'),valid);
  for (const patch of [{version:'v3'},{schema:'other'},{sha256:'?'},{coverage:{}},{render:{status:'matched_score',lufs:Infinity}}])
    assert.throws(()=>checkReview({...valid,...patch},model,'v2'));
  for (const patch of [{tracks:['unknown']},{seconds:[3,2]},{bars:[0,7]},{reason:{}}])
    assert.throws(()=>checkReview({...valid,issues:[{...valid.issues[0],...patch}]},model,'v2'));
  assert.equal(reviewTarget({tracks:[]},model),null);
  const target=reviewTarget({tracks:['sub']},model);
  assert.equal(target.zone,undefined);
  assert.deepEqual(target.loop,[0,4]);
  assert.deepEqual(reviewTarget({tracks:['kick'],seconds:[0,2]},model).zone,[0,1]);
});

test('server review runs on opening. Listening and closing restore playback, loop and selection',async t=>{
  const {model,calls,events}=setup(t);
  const saved=structuredClone(model.arr);
  store.set({playing:true,selection:{tracks:['sub'],scope:'riga'}});
  const dialog=await openDiagnosis(store);
  assert.deepEqual(calls,[['progetti/demo','v2']]);
  assert.ok(find(dialog,'dg-metrics'));
  assert.match(labels(dialog),/-10,0 LUFS.*-1,0 dBTP.*Controlli bloccati/);
  assert.equal(events.length,0);
  await find(dialog,'dg-play').onclick();
  assert.deepEqual(store.state.loop,[0,2]);
  assert.deepEqual(events.at(-1),['play',0]);
  assert.deepEqual(store.state.selection.tracks,['sub']);
  find(dialog,'dg-close').onclick();
  assert.deepEqual(store.state.loop,[4,5]);
  assert.equal(store.state.playing,true);
  assert.deepEqual(events.slice(-2),[['seek',8.5],['play',8.5]]);
  assert.deepEqual(model.arr,saved);
});

test('explicit jump selects the tracks and the full relevant Tela zone, without editing',async t=>{
  const {events}=setup(t);
  store.set({view:'mixer'});
  const dialog=await openDiagnosis(store);
  await find(dialog,'dg-jump').onclick();
  assert.equal(dialog.open,false);
  assert.equal(store.state.view,'tela');
  assert.equal(store.state.selection.scope,'zona');
  assert.deepEqual(store.state.selection.tracks,['kick','sub']);
  assert.deepEqual(store.state.selection.bars,[1,2]);
  assert.equal(store.state.selection.hits.length,2);
  assert.deepEqual(events,[['seek',2.2]]);
  assert.equal(store.state.dirty,false);
});

test('folder request copies only on command. Refresh reads once without leaking local paths or stale HTML',async t=>{
  let ready=false;
  const {calls}=setup(t,async()=>ready ? {...report(),render:{status:'missing'}} : null);
  store.set({backend:'folder',selection:{tracks:['kick'],bars:[0,2]},project:{p:'/Users/name/private/progetti/demo'}});
  const dialog=await openDiagnosis(store);
  const copy=find(dialog,'dg-copy');
  assert.ok(copy);
  assert.equal(calls.length,1);
  const field=elements(dialog).find(el=>el.tagName==='TEXTAREA');
  assert.equal(field.hidden,true);
  await copy.onclick();
  assert.equal(field.hidden,false);
  assert.equal(field.selected,true);
  assert.match(field.value,/studio_diagnose.*publish=true/);
  assert.doesNotMatch(field.value,/Users|private|kick|\.wav|export_track/);
  ready=true;
  await find(dialog,'dg-refresh').onclick();
  assert.ok(!find(dialog,'dg-copy'));
  assert.match(labels(dialog),/Manca il render/);
  assert.equal(calls.length,2);
  dialog.close();
});

test('version change during request discards late results, no call for an unsaved arrangement',async t=>{
  let resolve;
  const {calls}=setup(t,()=>new Promise(r=>{resolve=r;}));
  store.set({dirty:true});
  await openDiagnosis(store);
  assert.equal(calls.length,0);
  store.set({dirty:false});
  const pending=openDiagnosis(store);
  store.set({version:'v3'});
  resolve(report());
  const dialog=await pending;
  assert.equal(dialog.open,false);
  assert.ok(!find(dialog,'dg-metrics'));
});

test('missing audio and server errors are scoped, and active Solo remains untouched',async t=>{
  let retry=false;
  const {events}=setup(t,async()=>{
    if (!retry) throw Object.assign(new Error('/private/path.wav'),{status:422});
    return report();
  });
  const dialog=await openDiagnosis(store);
  assert.doesNotMatch(labels(dialog),/private/);
  assert.match(labels(dialog),/leggibili/);
  retry=true;
  await find(dialog,'dg-refresh').onclick();
  store.set({solo:['kick']});
  await find(dialog,'dg-play').onclick();
  assert.equal(events.length,0);
  assert.match(labels(dialog),/Solo e Muto/);
  dialog.close();
});

test('a stale on-disk score needs reopening, not a clipboard request or a stale navigation target',async t=>{
  setup(t,async()=>{throw Object.assign(new Error('stale'),{status:409});});
  store.set({backend:'folder'});
  const dialog=await openDiagnosis(store);
  assert.match(labels(dialog),/Riaprila/);
  assert.ok(!find(dialog,'dg-copy') && !find(dialog,'dg-jump'));
  dialog.close();
});

test('missing audio offers only its row, and untrusted text cannot inject controls or commands',async t=>{
  const data=report();
  data.issues=[{...data.issues[0],code:'unavailable',tracks:['sub'],bars:null,seconds:null,
    title:'<button>Qualcosa</button>',reason:'<img src=x onerror=alert(1)>',protected:false}];
  setup(t,async()=>data);
  const dialog=await openDiagnosis(store);
  assert.match(labels(dialog),/<button>Qualcosa/);
  assert.equal(elements(dialog).filter(e=>e.tagName==='IMG').length,0);
  assert.ok(!find(dialog,'dg-play'));
  await find(dialog,'dg-jump').onclick();
  assert.equal(store.state.selection.scope,'riga');
  assert.deepEqual(store.state.selection.tracks,['sub']);
});
