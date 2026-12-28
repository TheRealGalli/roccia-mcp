import test from 'node:test';
import assert from 'node:assert/strict';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { selHits, selRows } from '../../../src/roccia_music/studio/web/js/vista-geo.js';
import { editChoices, editableChoices, editSelection } from '../../../src/roccia_music/studio/web/js/azioni-edit.js';
import { requests } from '../../../src/roccia_music/studio/web/js/azioni-mcp.js';
import { openActions } from '../../../src/roccia_music/studio/web/js/azioni.js';
import { store } from '../../../src/roccia_music/studio/web/js/store.js';
import { actions } from '../../../src/roccia_music/studio/web/js/app.js';
import { installDom } from './dom-stub.mjs';

const fixture = () => buildModel({
  bars:4, bpm:112,
  sounds:{ kit:{file:'private/kit.wav'}, keys:{root_midi:60,file:'private/synth.wav'} },
  tracks:[
    { id:'lead', sound:'keys', bus:'music', parts:[
      {hits:[[0,1.08,1,null,4],[0,1.08,.7,63,2],[0,4,.9,67]],note:61,vel:.5,choke:false},
      {from:2,to:3,pattern16:'x...o...........',gain_db:-3},
    ]},
    { id:'snare', sound:'kit', bus:'drums', parts:[
      {from:0,to:2,pattern16:'x...x.......g...',choke:true,max_s:.12},
    ]},
    { id:'take', stem:'/private/line.wav', bus:'voice', parts:[{from:0,to:1,length_bars:1}] },
  ],
  meta:{roccia_pauses:[{id:'snare',cell:11,part:{hits:[[0,11,.5]]}}]},
});
const chord = selHits([{track:'lead',bar:0,step:1}]);
const snare = { scope:'zona',tracks:['snare'],bars:[0,1] };

test('velocity and pitch respect chord, microtiming, duration, part gain, untouched material', () => {
  const model = fixture();
  const scaled = editSelection(model,chord,'velocity',60);
  assert.equal(scaled.count,2);
  assert.deepEqual(scaled.arr.tracks[0].parts[0].hits,[[0,1.08,.6,null,4],[0,1.08,.42,63,2],[0,4,.9,67]]);
  assert.equal(buildModel(scaled.arr).tracks[0].events[0].vel,.3);
  assert.deepEqual(scaled.arr.tracks[0].parts[1], model.arr.tracks[0].parts[1]);
  const pitched = editSelection(model,chord,'pitch',-1);
  assert.deepEqual(pitched.arr.tracks[0].parts[0].hits,[[0,1.08,1,60,4],[0,1.08,.7,62,2],[0,4,.9,67]]);
  const row = editSelection(model,selRows(['lead','take']),'pitch',1);
  assert.equal(row.arr.tracks[0].parts[1].hits[0][3],61);
  assert.deepEqual(row.arr.tracks[2],model.arr.tracks[2]);
  assert.deepEqual(model.arr,fixture().arr);
});

test('swing is relative and refuses crossing the cell boundary, including manual offsets', () => {
  const m = fixture();
  const {arr} = editSelection(m,chord,'swing',22);
  assert.deepEqual(arr.tracks[0].parts[0].hits,[[0,1.3,1,null,4],[0,1.3,.7,63,2],[0,4,.9,67]]);
  assert.throws(()=>editSelection(m,chord,'swing',43),/cella/);
  assert.throws(()=>editSelection(m,chord,'pitch',.3),/intero/);
  assert.throws(()=>editSelection(m,chord,'velocity',100),/Nessuna variazione/);
  assert.throws(()=>editSelection(m,snare,'pitch',1),/disponibile/);
  m.arr.tracks[0].parts[0].hits[1][3]=126;
  assert.throws(()=>editSelection(m,chord,'pitch',4),/MIDI/);
});

test('preview respects saved note and timing locks before touching the audio engine', () => {
  const m = fixture();
  m.arr.meta.roccia_locks = {lead:['notes']};
  assert.throws(()=>editSelection(m,chord,'pitch',3),/bloccato/);
  assert.throws(()=>editSelection(m,chord,'velocity',60),/bloccato/);
  assert.equal(editSelection(m,chord,'swing',5).count,2);
  m.arr.meta.roccia_locks = {lead:['timing']};
  assert.throws(()=>editSelection(m,chord,'swing',5),/bloccato/);
  assert.throws(()=>editSelection(m,chord,'copy',16),/bloccato/);
});

test('drum variation respects range and paused cells, preserves the part attributes', () => {
  const m = fixture();
  assert.deepEqual(editChoices(m,snare).map(c=>c.key),['velocity','ghost','copy']);
  const {arr,count,selection} = editSelection(m,snare,'ghost',25);
  assert.equal(count,1);
  assert.deepEqual(selection.hits,[{track:'snare',bar:0,step:3}]);
  const p = arr.tracks[1].parts[0];
  assert.deepEqual(p.hits[1],[0,3,.25]);
  assert.equal(p.max_s,.12);
  assert.equal(p.choke,true);
  assert.deepEqual(arr.meta,m.arr.meta);
  assert.deepEqual(arr.tracks[0],m.arr.tracks[0]);
});

test('duplication preserves chords, selects copies, rejects active or paused destinations and overrun', () => {
  const m = fixture();
  const {arr,selection,count} = editSelection(m,chord,'copy',16);
  assert.equal(count,2);
  assert.deepEqual(selection.hits,[{track:'lead',bar:1,step:1}]);
  assert.deepEqual(arr.tracks[0].parts[0].hits.slice(-2),[[1,1.08,1,null,4],[1,1.08,.7,63,2]]);
  assert.throws(()=>editSelection(m,chord,'copy',3),/attivo/);
  assert.throws(()=>editSelection(m,snare,'copy',7),/spento/);
  assert.throws(()=>editSelection(m,chord,'copy',64),/fine/);
  assert.deepEqual(m.arr,fixture().arr);
});

test('MCP requests use numbered versions and actual row and take IDs, no paths, audio or hidden sends', () => {
  const state = {model:fixture(),project:{p:'/Users/person/progetti/brano'},version:'v9',selection:selRows(['take'])};
  const text = requests(state).map(r=>r.text).join('\n');
  assert.match(text,/brano" · v9/);
  assert.match(text,/#03 · ID "take" · take 1\/1/);
  assert.match(text,/reference_analyze con melody=true, bpm=112/);
  assert.match(text,/reference_analyze con separate=true/);
  assert.match(text,/sample_chop/);
  assert.match(text,/vocal_finish con voice_ids=\["take"\]/);
  assert.match(text,/studio_inspect.*arrangement_validate.*stems=true.*export_track.*midi_file=true, daw_pack=true e individual_tracks=true/);
  assert.doesNotMatch(text,/private|Users|\.wav|studio_variations/);
  assert.match(requests({...state,selection:snare}).map(r=>r.text).join('\n'),/studio_variations.*ranges=\[\[0,1\]\].*count=3.*mode="compatibili".*preview_id.*save=true/);
  assert.ok(requests({...state,selection:chord}).every(r=>!r.text.includes('studio_variations')));
  for (const patch of [{demo:true},{dirty:true},{version:'live'}]) assert.deepEqual(requests({...state,...patch}),[]);
  const all = requests({...state,selection:null});
  assert.equal(all.length,2);
  assert.match(all[0].text,/studio_diagnose.*version="v9", publish=true.*studio_processors.*studio_audition.*publish=false/);
  assert.match(all[1].text,/tutta la versione v9/);
  const diag=requests({...state,selection:snare}).find(r=>r.key==='diagnosis');
  assert.match(diag.text,/base zero \[0,1\]/);
  assert.doesNotMatch(diag.text,/Users|save=true|export_track/);
});

function setup(t, selection) {
  const dom=installDom();
  store._reset();
  t.after(() => {store._reset(); dom.stop();});
  const proto = Object.getPrototypeOf(document.body);
  proto.setAttribute = function(k,v) {this[k]=v;};
  proto.append = proto.appendChild;
  proto.showModal = function(){this.open=true;};
  proto.close = function(){this.open=false;this.dispatch('close');};
  document.querySelector=()=>null;
  const model=fixture();
  const heard=[];
  store.services.actions=actions;
  store.services.audio={update:m=>heard.push(m)};
  store.set({model, selection,project:{p:'progetti/uno'},version:'v1'});
  return {model, heard};
}
const elements = root => [root,...root.children.flatMap(elements)];
const click = (dialog,label) => elements(dialog).find(e=>e.tagName==='BUTTON' && e.textContent===label).onclick();

test('preview restores on escape and selection change, and applying is a single undoable edit', t => {
  const {model, heard}=setup(t,chord);
  const open = () => {
    const dlg=openActions(store,{edit:'velocity'});
    const input=elements(dlg).find(e=>e.tagName==='INPUT');
    input.valueAsNumber=80;
    return dlg;
  };
  let dlg=open();
  click(dlg,'Prova');
  assert.notEqual(heard.at(-1),model);
  assert.equal(store.state.model,model);
  click(dlg,'Originale');
  assert.equal(heard.at(-1),model);
  click(dlg,'Prova');
  dlg.oncancel({preventDefault(){}});
  assert.equal(heard.at(-1),model);
  assert.equal(store.state.dirty,false);
  dlg=open();
  click(dlg,'Prova');
  store.set({selection:snare});
  assert.equal(dlg.open,false);
  assert.equal(heard.at(-1),model);
  store.set({selection:chord});
  dlg=open();
  click(dlg,'Applica');
  assert.equal(store.state.model.tracks[0].events[0].vel,.4);
  assert.equal(store.state.dirty,true);
  actions.undo();
  assert.deepEqual(store.state.model.arr,model.arr);
});

test('MIDI panel opens with no selection and leaves the project untouched', t => {
  const {model}=setup(t,null);
  let opened=0;
  store.services.midi={openPanel:()=>opened++};
  const dialog=openActions(store);
  click(dialog,'MIDI');
  assert.equal(dialog.open,false);
  assert.equal(opened,1);
  assert.equal(store.state.model,model);
});

const primary = dialog => elements(dialog).find(e=>e.className === 'az-prime').children.map(e=>e.textContent);

test('the first two actions follow the selection, with no automatic edit or trial', t => {
  const {model,heard}=setup(t,chord);
  for (const [selection, expected] of [
    [chord,['Intensità','Trasponi']],
    [snare,['Varia batteria','Intensità']],
    [selRows(['take']),['Intona voce','Spazio voce']],
    [selRows(['snare']),['Alternative e blocchi','Varia batteria']],
  ]) {
    store.set({selection});
    const dialog = openActions(store);
    assert.deepEqual(primary(dialog),expected);
    assert.ok(elements(dialog).filter(e=>e.tagName === 'DETAILS').every(d=>!d.open));
    assert.ok(elements(dialog).filter(e=>e.className === 'az-editor').every(s=>s.hidden));
    dialog.oncancel({preventDefault(){}});
  }
  assert.equal(heard.length,0);
  assert.equal(store.state.model,model);
});

test('protected notes and timing hide incompatible tools, printed effects have no tuning suggestions', t => {
  const {model}=setup(t,chord);
  model.arr.meta.roccia_locks={lead:['notes']};
  assert.deepEqual(editableChoices(model,chord).map(c=>c.key),['swing']);
  model.arr.meta.roccia_locks={lead:['notes','timing']};
  const dialog=openActions(store,{edit:'velocity'});
  assert.deepEqual(primary(dialog),['Alternative e blocchi']);
  assert.ok(!elements(dialog).some(e=>e.className==='az-editor'));
  model.byId.get('take').role='vocal_fx';
  store.set({selection:selRows(['take'])});
  assert.deepEqual(primary(openActions(store)),['Alternative e blocchi']);
});

test('returning to all actions releases the preview without dismissing the dialog', t => {
  const {model,heard}=setup(t,chord);
  const dialog=openActions(store);
  click(dialog,'Intensità');
  const input=elements(dialog).find(e=>e.tagName==='INPUT');
  input.valueAsNumber=65;
  click(dialog,'Prova');
  assert.notEqual(heard.at(-1),model);
  click(dialog,'‹ Tutte le azioni');
  assert.equal(heard.at(-1),model);
  assert.equal(dialog.open,true);
  assert.equal(store.state.dirty,false);
});

test('master comparison uses the whole saved version, pending edits prompt to save first', t => {
  const {model}=setup(t,null);
  let count=0;
  store.services.actions={...actions,masterTrials(){ count++; }};
  let dialog=openActions(store);
  assert.deepEqual(primary(dialog),['Diagnosi del mix','Confronta master']);
  click(dialog,'Confronta master');
  assert.equal(dialog.open,false);
  assert.equal(count,1);
  assert.equal(store.state.model,model);
  for (const dirty of [true,false]) {
    store.services.midi={pending:dirty?[]:[{}]};
    store.set({dirty});
    dialog=openActions(store);
    assert.ok(!elements(dialog).some(e=>['Diagnosi del mix','Confronta master'].includes(e.textContent)));
    assert.ok(elements(dialog).some(e=>e.textContent==='Salva versione'));
    dialog.oncancel({preventDefault(){}});
  }
});

test('diagnosis opens once as a whole-song tool and its folder prompt carries no selection', t => {
  setup(t,snare);
  let count=0;
  store.services.actions={...actions,diagnose(){ count++; }};
  const dialog=openActions(store);
  const buttons=elements(dialog).filter(e=>e.tagName==='BUTTON' && e.textContent==='Diagnosi del mix');
  assert.equal(buttons.length,1);
  assert.equal(buttons[0].parentNode.parentNode.className,'az-brano');
  const folder=requests({...store.state,selection:{tracks:[],bars:null}}).find(r=>r.key==='diagnosis');
  assert.equal(folder.scope,'song');
  assert.match(folder.text,/studio_diagnose.*publish=true/);
  assert.doesNotMatch(folder.text,/snare|studio_rows|progetti\/|traccia #|\.wav|save=true/);
  click(dialog,'Diagnosi del mix');
  assert.equal(count,1);
  assert.equal(dialog.open,false);
  assert.equal(store.state.selection,snare);
});

test('AI commands distinguish complete files, selected passages and whole version', t => {
  setup(t,{scope:'zona',tracks:['take'],bars:[0,1]});
  const suggestions=requests(store.state);
  assert.equal(suggestions.find(r=>r.text.includes('sample_chop')).scope,'source');
  assert.equal(suggestions.find(r=>r.text.includes('vocal_finish')).scope,'selection');
  assert.equal(suggestions.find(r=>r.text.includes('export_track')).scope,'song');
  const dialog=openActions(store);
  const ai=elements(dialog).find(e=>e.className==='az-ai');
  assert.deepEqual(elements(ai).filter(e=>e.tagName==='H3').map(e=>e.textContent),
    ['Sulla selezione','Sul file sorgente intero','Sul brano intero']);
  assert.ok(elements(dialog).some(e=>e.textContent==='Allinea voce'));
});

test('alignment is only available for one original vocal take with timing unlocked', t => {
  const {model}=setup(t,selRows(['take']));
  function available() {
    const dlg=openActions(store);
    const count=elements(dlg).filter(e=>e.textContent==='Allinea voce').length;
    dlg.oncancel({preventDefault(){}});
    return count>0;
  }
  assert.equal(available(),true);
  model.arr.meta.roccia_locks={take:['timing']};
  assert.equal(available(),false);
  delete model.arr.meta.roccia_locks;
  store.set({selection:selRows(['take','snare'])});
  assert.equal(available(),false);
  store.set({selection:selRows(['take'])});
  model.byId.get('take').role='vocal_double';
  assert.equal(available(),false);
});

test('the scope button opens the track picker with the existing selection', t => {
  setup(t,snare);
  let old;
  store.services.views={tela:{openSelection(){old=store.state.selection;}}};
  const dialog=openActions(store);
  click(dialog,'Cambia');
  assert.equal(dialog.open,false);
  assert.equal(old,snare);
});

test('phone cleanup and timbre design use one compatible saved row and never send a request',()=>{
  const model=fixture();
  const state={model,project:{p:'/Users/person/progetti/brano'},version:'v9',selection:selRows(['take'])};
  const trial=st=>requests(st).filter(r=>r.keys);
  const [phone]=trial(state);
  assert.equal(phone.key,'phone');
  assert.match(phone.text,/voice_ids=\["take"\], cleanup="phone", duck=false e save=false/);
  assert.doesNotMatch(phone.text,/private|Users|\.wav|save=true/);
  for(const patch of [{voiceRec:true},{dirty:true},{demo:true},{version:'live'},{selection:selRows(['lead','take'])},
    {selection:{scope:'zona',tracks:['take'],bars:[0,1]}}]) assert.deepEqual(trial({...state,...patch}),[]);
  model.arr.meta.roccia_locks={take:['inserts']};
  assert.deepEqual(trial(state),[]);
  const [design]=trial({...state,selection:selRows(['lead'])});
  assert.equal(design.key,'design');
  assert.match(design.text,/sounds_search.*cinematic_sound.*preview=true/);
  assert.doesNotMatch(design.text,/private|Users|\.wav/);
});

test('the palette copies only on Enter, rechecking selection and pending edits',async t=>{
  const {initPalette}=await import('../../../src/roccia_music/studio/web/js/palette.js');
  setup(t,selRows(['take']));
  const el=document.createElement('div'),copied=[],messages=[];
  const old=Object.getOwnPropertyDescriptor(globalThis,'navigator');
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{clipboard:{writeText:async text=>copied.push(text)}}});
  t.after(()=>{if(old) Object.defineProperty(globalThis,'navigator',old); else delete globalThis.navigator;});
  store.set({view:'tela'});
  const p=initPalette({el,store,views:{tela:{copyRequests:requests}},actions:{toast:msg=>messages.push(msg)}});
  const input=el.querySelector('.pal-in'),list=el.querySelector('.pal-lista');
  const enter=()=>input.dispatch('keydown',{key:'Enter'});
  p.open('voce cellulare');
  assert.match(list.innerHTML,/PULISCI VOCE DA TELEFONO/);
  assert.equal(copied.length,0);
  store.set({selection:selRows(['lead'])});
  enter();
  assert.equal(copied.length,0);
  assert.match(messages[0],/cambiata/);
  p.open('crea timbro');
  enter();
  assert.match(copied[0],/cinematic_sound/);
  store.services.midi={pending:[{}]};
  p.open('crea timbro');
  assert.doesNotMatch(list.innerHTML,/CREA TIMBRO/);
});
