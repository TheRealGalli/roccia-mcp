import test from 'node:test';
import assert from 'node:assert/strict';
import { vocalPlan } from '../../../src/roccia_music/studio/web/js/auto-voce.js';
import { buildAutoMaster } from '../../../src/roccia_music/studio/web/js/auto-render.js';
import { actions } from '../../../src/roccia_music/studio/web/js/app.js';
import { store } from '../../../src/roccia_music/studio/web/js/store.js';

const arr={master:{lufs:-10,ceiling_db:-1.5,console:false},buses:{music:{eq:[[400,-1,1]]},bass:{}},
  tracks:[{id:'piano',bus:'music',gain_db:-3},{id:'v',bus:'voce',stem:'a.wav',inserts:[{effect:'gain',params:{db:-1}}]},
          {id:'d',bus:'voce',role:'double',stem:'b.wav'}]};
const stats={id:'v',stem:'a.wav',voice_db:-23,base_db:-15,track_db:0,high_pct:4,range_db:12,settings:{hp_hz:65,eq:[]}};
const state={auto:true,gain_db:{base:-5,voce:3,doppie:2},first_mix:vocalPlan(stats,{genre:'reggaeton',bpm:96,arr})};

test('style and room measurements control dynamic range and spatial returns',()=>{
  const cfg=state.first_mix.settings;
  assert.equal(cfg.family,'ritmico');
  assert.equal(cfg.delay.seconds,.46875);
  const dry=vocalPlan({...stats,tail_events:2,high_pct:17},{genre:'rap',bpm:110,arr}).settings;
  assert.equal(dry.room.wet+dry.delay.mix,0);
  assert.ok(dry.deess.max_db>cfg.deess.max_db);
  assert.notEqual(dry.compressor.ratio,cfg.compressor.ratio);
});

test('both render paths protect originals, doubles, previous inserts and master ceiling',()=>{
  const before=structuredClone(arr);
  for(const plugins of [true,false]){
    const copy=buildAutoMaster(arr,state,plugins);
    assert.deepEqual(arr,before);
    const [beat,lead,dub]=copy.tracks;
    assert.equal(beat.gain_db,-8);
    assert.equal(dub.gain_db,2);
    assert.equal(lead.inserts.at(-1).params.db,-1);
    assert.equal(lead.inserts.at(-2).params.db,3);
    assert.equal(lead.inserts.filter(s=>s.effect==='plugin').length,plugins?3:0);
    assert.ok(lead.inserts.some(s=>s.effect==='deess'));
    assert.equal(copy.master.ceiling_db,-1.5);
    assert.equal(copy.master.console,false);
    assert.equal(copy.buses.music.eq.length,2);
    assert.deepEqual(copy.buses.bass,{});
    assert.throws(()=>buildAutoMaster(copy,state));
  }
  assert.throws(()=>buildAutoMaster(arr,{...state,auto:false}));
});

test('Auto validates and renders a new version, aborting if reset while validation is pending',async t=>{
  store._reset();
  t.after(()=>store._reset());
  store.set({model:{arr},project:{p:'p'},caps:{render:true},version:'v18'});
  let active=state, saved=0, rendered;
  store.services.monitorState=()=>active;
  store.services.api={
    validate:async()=>{active=null;return {errori:[]};},
    saveVersion:async(p,{da})=>{assert.equal(da,'v18');saved++;return {nome:'v99'};},
    render:async(p,v)=>{rendered=v;return {id:123};}
  };
  await actions.renderAuto();
  assert.equal(saved,0);
  active=state;
  store.services.api.validate=async()=>({errori:[]});
  await actions.renderAuto();
  assert.equal(saved,1);
  assert.equal(rendered,'v99');
  assert.equal(store.state.version,'v18');
});
