import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mergeLibrary } from '../../../src/roccia_music/studio/web/js/libreria-locale.js';
import { makeSearch } from '../../../src/roccia_music/studio/web/js/cerca-stelle.js';
import { displayName } from '../../../src/roccia_music/studio/web/js/costellazione-geo.js';
import { designDetails } from '../../../src/roccia_music/studio/web/js/import-panel.js';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { palette, orchestra } from '../../../src/roccia_music/studio/web/js/orchestra.js';

const schema = 'roccia.library/1';
const generated = {
  ref:'../../suoni-miei/loops/nebbia.wav',file:'suoni-miei/loops/nebbia.wav',
  mcp_ref:'user:cinema-abcdef0123456789/nebbia.wav',
  name:'Nebbia', description:'Armonici irregolari', genre_tags:['ambient'],
  role:'freeze',category:'pad',kind:'oneshot',root_midi:58.15,duration_s:4.29,
  bands:[-39,-30,-24,-14,-6,-10,-14], loudness_lufs:-17.1, x:.4,y:.75,
  star:true,generated:true,upload:true,licence:'user-declared:ours',music_use:'free',
  recipe:{schema:'roccia.cinematic/1',kind:'freeze',seed:219,color:.3,motion:.5,layers:[{name:'aria'}]},
};
const keys = {ref:'pack:live/keys/piano',role:'piano',category:'keys',root_midi:60};
const kick = {ref:'pack:live/drums/kick',role:'kick',category:'drums'};
const arr = {bpm:90,bars:4,sounds:{p:{file:keys.ref,root_midi:60},d:{file:'parts/kick.wav',role:'kick'}},
  tracks:[{id:'piano',sound:'p',bus:'music',parts:[{hits:[[1,0,1,55,8]]}]},
    {id:'kick',sound:'d',bus:'drums',parts:[{hits:[[0,0,1]]}]}]};

test('a generated WAV has one playable star, portable and local aliases, searchable recipe and measurements', () => {
  const prior = {ref:generated.mcp_ref,file:generated.file,category:'synth'};
  const bank = mergeLibrary({schema,suoni:[prior,keys]}, {schema,suoni:[generated,generated]});
  assert.equal(bank.size,2);
  assert.equal(bank.lookup(generated.mcp_ref),generated);
  assert.equal(bank.lookup(generated.ref),generated);
  assert.equal(bank.search('cinematic 219').risultati[0].ref,generated.ref);
  const items = bank.map().punti;
  const find = makeSearch(items);
  for (const q of ['suoni generati cinematografici', 'Nebbia', 'congelato', 'V7 219', 'ambient pad']) {
    assert.deepEqual(find(q).map(s=>s.ref),[generated.ref],q);
  }
  assert.equal(displayName(items[0]),generated.name);
  assert.match(designDetails(items[0]),/-17,1 LUFS/);
  assert.match(designDetails(items[0]),/"motion": 0.5/);
  assert.equal(designDetails(keys),'');
  assert.equal(bank.map({personali:true}).totale,1);
  assert.deepEqual(bank.similar(keys.ref).simili[0].recipe,generated.recipe);
});

test('generated stars cannot impersonate pack refs, other user paths or a different WAV', () => {
  for (const mcp_ref of [keys.ref,'user:personal/nebbia.wav',generated.mcp_ref.replace('nebbia','vento')]) {
    const row={...generated,mcp_ref,aliases:[keys.ref]};
    const bank=mergeLibrary({schema,suoni:[keys]}, {schema,suoni:[row]});
    assert.equal(bank.lookup(keys.ref),keys);
    assert.notEqual(bank.lookup(mcp_ref),row);
    assert.equal(palette([keys,row]).byRef.get(keys.ref).item,keys);
  }
});

test('generated sounds are compatible ensemble companions, while manual takes remain protected', () => {
  const raw={...generated,generated:false,ref:'../../suoni-miei/loops/registrazione.wav'};
  const unknown={...generated,music_use:'unknown',mcp_ref:null,ref:'../../suoni-miei/loops/unknown.wav'};
  const bank=palette([keys,kick,raw,unknown,generated]);
  const engine=orchestra(buildModel(arr),bank);
  assert.ok(engine.accepts(generated));
  assert.equal(engine.accepts(unknown),false);
  const plan=engine.plan(kick);
  assert.equal(plan.choices.get('piano').ref,generated.ref);
  const next=buildModel(plan.arr);
  assert.equal(next.byId.get('piano').root_midi,58.15);
  assert.deepEqual(next.arr.tracks[0].parts,arr.tracks[0].parts);
  for (const ref of [generated.ref,generated.mcp_ref,raw.ref,unknown.ref]) {
    const copy=structuredClone(arr);
    copy.sounds.p.file=ref;
    const second=orchestra(buildModel(copy),bank);
    assert.equal(second.accepts(keys),ref===generated.ref || ref===generated.mcp_ref);
    assert.ok(!second.accepts(generated));
  }
});

test('MCP returns recipe and spectrum on search, resolving a user alias back to the portable ref for placement',()=>{
  const script=fileURLToPath(new URL('../../../src/roccia_music/studio/constellation.mjs',import.meta.url));
  const bridge = opts => JSON.parse(execFileSync(process.execPath,[script],{encoding:'utf8',
    input:JSON.stringify({op:'plan',catalog:[generated,keys],arr,tracks:['piano'],overrides:{},limit:10,...opts})}));
  const search=bridge({mode:'search',query:'cinema generato'});
  assert.equal(search.matches,1);
  const [sound]=search.sounds;
  assert.equal(sound.ref,generated.ref);
  assert.deepEqual(sound.recipe,generated.recipe);
  assert.deepEqual(sound.bands,generated.bands);
  assert.equal(bridge({mode:'single',seed:sound.mcp_ref}).choices[0].ref,generated.ref);
});
