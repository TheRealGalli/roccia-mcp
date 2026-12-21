import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { bandBalance, bandPowers } from '../../../src/roccia_music/studio/web/js/profilo.js';
import { sourcesAt, rankSources } from '../../../src/roccia_music/studio/web/js/contributi.js';

function setup(...rows) {
  const model = buildModel({bars:4, bpm:120, sounds:{wave:{file:'a.wav',root_midi:60}},
    tracks:rows.map((opts,i)=>({id:String(i),sound:'wave',parts:[{hits:[[0,0,1,60]]}], ...opts}))});
  const powers = [1,0,0,0].map(v=>new Float32Array(128).fill(v));
  const records = model.tracks.map(track=>({track, seconds:1, powers, balance:[1,0,0,0]}));
  const state = { model, mute:[], solo:[] };
  const at = (t,playing=false) => sourcesAt(records,state,t,playing);
  return {state,records,at};
}

test('the same dry recording has different dominant bands at attack and release, with no reread', () => {
  const {records,at} = setup({});
  let reads = 0;
  const pcm = Float32Array.from({length:48000},(_,i)=>Math.sin(2*Math.PI*i*(i<24000?85:8400)/48000));
  const buf = {length:48000, sampleRate:48000, numberOfChannels:1, getChannelData(){reads++;return pcm;}};
  records[0].powers = bandPowers(buf);
  records[0].balance = bandBalance(buf);
  assert.equal(records[0].powers,bandPowers(buf));
  assert.equal(reads,1);
  assert.ok(at(0).total[0]>.25);
  assert.ok(at(.8).total[3]>.25);
  assert.ok(at(.5,true).total[0]>at(.5,true).total[3]);
  assert.ok(at(.5).total[3]>at(.5).total[0]);
  assert.equal(reads,1);
});

test('weight reflects overlap, velocity, level and automation, never a muted or absent source', () => {
  const {state,at} = setup({gain_db:-10},{parts:[{hits:[[0,0,.5,60]]}]},
    {mute:true},{parts:[{hits:[[1,0,1,60]]}]},{automation:[{type:'volume',points:[[0,-20],[1,-10]]}]},
    {max_s:.0625});
  const mix = at(0);
  assert.deepEqual(mix.sources.map(r=>+r.power[0].toFixed(4)),[.1,.25,0,0,.01,.5]);
  assert.equal(rankSources(mix,0).rows[0].record.track.id,'5');
  state.solo = ['0','1'];
  state.mute = ['1'];
  assert.equal(rankSources(at(0),0).rows[0].record.track.id,'0');
  assert.equal(rankSources(at(0),0).rows[0].share,1);
  assert.equal(rankSources(at(1.7),0).estimated,false);
  assert.equal(rankSources(at(1.7),0).rows[1].share,0);
});

test('pitch changes the sounding duration, align_end plays before its written beat, a stem loops', () => {
  const {at} = setup({parts:[{hits:[[0,0,1,72]]}]},{align_end:true,parts:[{hits:[[1,0,1,60]]}]},
    {stem:'part.wav', parts:[{from:0,to:4,length_bars:1}]});
  assert.equal(at(.25).sources[0].notes[0],72);
  assert.equal(at(.5).sources[0].power[0],0);
  assert.equal(at(1.5).sources[1].power[0],1);
  assert.equal(at(2).sources[1].power[0],0);
  assert.equal(at(1.5).sources[2].power[0],0);
  assert.equal(at(2.2).sources[2].power[0],1);
  assert.equal(at(2.2).sources[2].notes[0],null);
});

test('missing profiles stay accessible and silence uses the sample ordering without invented notes', () => {
  const {records,at} = setup({},{});
  delete records[0].powers;
  delete records[0].balance;
  const {rows,estimated} = rankSources(at(3),0);
  assert.equal(estimated,false);
  assert.deepEqual(rows.map(r=>r.share),[1,0]);
  assert.ok(rows.every(r=>r.note===null));
});

test('late lookups keep long notes over faster ones and do not resurrect choked tails', () => {
  const parts=[{hits:[[0,0,1,48],[0,2,.5,72],[0,4,.5,72]]}];
  const {at} = setup({parts},{parts,choke:true});
  const moment=at(1.7);
  assert.equal(moment.sources[0].notes[0],48);
  assert.equal(moment.sources[0].power[0],1);
  assert.equal(moment.sources[1].power[0],0);
});

test('render LUFS-M uses 400 ms of PCM, track gains, mute and loop seam without inventing missing stems', async () => {
  const {estimateLevels} = await import('../../../src/roccia_music/studio/web/js/contributi.js');
  const {state,records} = setup({gain_db:-6},{},{},{parts:[{hits:[[0,14,1,60]]}]});
  const pcm = Float32Array.from({length:48000},(_,i)=>Math.sin(2*Math.PI*i/48));
  for (const i of [0,1,3]) records[i].buffer = {
    duration:1, sampleRate:48000, numberOfChannels:1, getChannelData:()=>pcm
  };
  const read = t=>estimateLevels(records,state,t);
  const levels=read(.4);
  assert.ok(Math.abs(levels[0]+9)<.04);
  assert.ok(Math.abs(levels[1]+3)<.04);
  assert.equal(levels[2],null);
  assert.equal(levels[3],-Infinity);
  assert.equal(read(1.5)[0],-Infinity);
  state.loop=[0,1];
  assert.ok(Number.isFinite(read(.08)[3]));
  state.solo=['1'];
  assert.equal(read(.4)[0],-Infinity);
  state.mute=['1'];
  assert.equal(read(.4)[1],-Infinity);
});
