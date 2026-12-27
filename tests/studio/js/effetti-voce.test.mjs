import test from 'node:test';
import assert from 'node:assert/strict';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { voiceControl, voicePrompt, voiceTrial } from '../../../src/roccia_music/studio/web/js/effetti-voce.js';
import { installDom } from './dom-stub.mjs';

function session(role='lead') {
  const parts=[{from:0,to:4}];
  const second={stem:'private/second.wav',parts};
  const arr={bars:4,bpm:96,tracks:[
    {id:'voce',bus:'voce',...second,role},
    {id:'altra',bus:'voce',stem:'private/other.wav',role,parts},
  ],meta:{voice_takes:{voce:[{stem:'private/original.wav',parts},second]}}};
  return {model:buildModel(arr),version:'v3',project:{p:'C:\\Users\\person\\Progetti\\Brano'},
    selection:{scope:'riga',tracks:['voce']}};
}

test('creative voice text identifies only the selected active take and requires local A/B before saving',()=>{
  const state=session(), trial=voiceTrial(state);
  assert.equal(trial.preferred,'intimate_lead');
  assert.equal(trial.take,2);
  const text=voicePrompt(trial,'synth_vocoder');
  assert.match(text,/Brano" · v3\n#\d+ · ID "voce" · Principale · take 2\/2/);
  assert.doesNotMatch(text,/private|Users|person|\.wav|altra/);
  assert.match(text,/vocal_plugins\(recipe="list"\).*vocal_plugins\(recipe="synth_vocoder"\)/);
  assert.match(text,/studio_audition.*track="voce".*publish=true/);
  assert.match(text,/vocal_produce.*voice_ids=\["voce"\].*duck=false.*save=false/);
  assert.match(text,/Solo se approvo B.*vocal_produce.*save=true.*preview_id/);
  assert.ok(text.indexOf('studio_audition')<text.indexOf('save=true'));
  assert.equal(voicePrompt(trial,'unknown'),'');
});

test('the treatment follows the role and bar selections stay limited to those bars',()=>{
  for (const [role,id] of [['double','wide_doubles'],['ad-lib','phone_adlib'],['backing','ambient_backing']]) {
    const s=session(role);
    s.selection={scope:'zona',tracks:['voce'],bars:[1,3]};
    const config=voiceTrial(s);
    assert.equal(config.preferred,id);
    const text=voicePrompt(config,id);
    assert.match(text,/source_seconds.*offset/);
    assert.match(text,/apply_bars=\[1,3\]/);
    assert.match(text,/studio_chain.*save=false/);
    assert.doesNotMatch(text,/vocal_produce/);
  }
});

test('no commands on live, dirty, demo, multiple, muted, printed or protected tracks',()=>{
  const s=session();
  for (const patch of [{version:'live'},{dirty:true},{demo:true},{voiceRec:true},{selection:{scope:'riga',tracks:['voce','altra']}}])
    assert.equal(voiceTrial({...s,...patch}),null);
  assert.equal(voiceTrial(session('vocal_fx')),null);
  s.model.byId.get('voce').mute=true;
  assert.equal(voiceTrial(s),null);
  for (const meta of [{roccia_locks:{voce:['inserts']}},{roccia_monitor:{auto:true}},
      {auto_master:{v:1}},{voice_edits:{'private/second.wav':{}}},{roccia_forme:{voce:{ref:'old'}}}]) {
    const current=session();
    Object.assign(current.model.arr.meta,meta);
    const v=voiceTrial(current);
    assert.ok(v.blocked);
    assert.equal(voicePrompt(v,'intimate_lead'),'');
  }
});

test('the chooser waits for a deliberate copy and never invokes the native engine', t=>{
  const dom=installDom();
  t.after(()=>dom.stop());
  dom.El.prototype.append=dom.El.prototype.appendChild;
  const copied=[];
  const root=document.createElement('div');
  voiceControl(root,voiceTrial(session()),text=>copied.push(text));
  const box=root.children[0];
  const select=box.children[0].children[0];
  assert.equal(select.children.length,7);
  select.value='trap_bright';
  select.onchange();
  assert.match(box.children[1].textContent,/sibilanti/);
  assert.equal(copied.length,0);
  box.children.at(-1).onclick();
  assert.equal(copied.length,1);
  assert.match(copied[0],/vocal_plugins\(recipe="trap_bright"\)/);
});
