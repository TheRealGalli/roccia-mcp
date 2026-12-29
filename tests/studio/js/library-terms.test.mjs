import test from 'node:test';
import assert from 'node:assert/strict';
import { localLibrary } from '../../../src/roccia_music/studio/web/js/libreria-locale.js';
import { hasFamily, makeSearch } from '../../../src/roccia_music/studio/web/js/cerca-stelle.js';

const sounds = Object.freeze([
  {ref:'pack:live/drums/kick/tight',category:'drums',role:'kick',duration_s:.24,root_midi:36,x:.15,
    file:'private',bands:[0],genre_tags:['trap']},
  {ref:'pack:live/drums/kick/long',category:'drums',role:'kick',duration_s:.21,x:.86},
  {ref:'pack:live/drums/kick/short',category:'drums',role:'kick',x:.8,duration_s:.32},
  {ref:'pack:presets/dexed/bass/thick',category:'synth',role:'bass',root_midi:38,x:.2},
  {ref:'pack:presets/surge/bass/bright',category:'synth',role:'bass',x:.1},
  {ref:'pack:live/drums/snare/marching',category:'drums',role:'snare',description:'dry'},
  {ref:'../../suoni-miei/loops/take.wav',category:'drums',role:'kick',duration_s:.42,x:.12,name:'Ritorno'},
  {ref:'pack:live/drums/unknown',category:'drums',role:'kick'},
].map(Object.freeze));
const bank = localLibrary({schema:'roccia.library/1',suoni:sounds});
const refs = rows => rows.map(s=>s.ref);

test('Italian acoustic requests find abbreviated pack labels without matching upright piano or double kick',()=>{
  const rows=[
    {ref:'pack:live/piano-felt-f4',role:'piano'},
    {ref:'pack:live/violas-pizz-g3',role:'strings'},
    {ref:'pack:live/violas-trem-g3',role:'strings'},
    {ref:'pack:live/upright-arco-fs1',role:'bass'},
    {ref:'pack:live/double-bass/pizz-eb1',role:'bass'},
    {ref:'pack:live/upright-piano',role:'piano'},
    {ref:'pack:live/double-bass-drum',category:'drums',role:'kick'},
  ];
  const search=makeSearch(rows);
  const library=localLibrary({schema:'roccia.library/1',suoni:rows});
  for(const [q,indices] of [['piano in feltro',[0]],['viola pizzicata',[1]],['contrabbasso',[3,4]],
                           ['contrabbasso pizzicato',[4]],['piano in feltro lungo',[]]]) {
    const expected=indices.map(i=>rows[i].ref);
    assert.deepEqual(refs(search(q)),expected,q);
    assert.deepEqual(refs(library.search(q).risultati),expected,q);
  }
});

test('the local catalog and search UI share musical terms, rankings and known measurements',()=>{
  const find = makeSearch(sounds);
  for (const q of ['cassa corta','basso scuro','vorrei un rullante secco','mi fai ascoltare una gran cassa breve',
                   'un basso meno brillante','cassa corta da trap','basso in Re2']) {
    const expected=refs(find(q));
    assert.ok(expected.length,q);
    assert.deepEqual(refs(bank.search(q).risultati),expected,q);
    assert.deepEqual(refs(bank.map({q}).punti),expected,q);
  }
  assert.deepEqual(refs(bank.search('basso scuro').risultati),[sounds[3].ref]);
  assert.deepEqual(refs(bank.search('cassa corta').risultati),refs([sounds[2],sounds[0],sounds[6]]));
  assert.equal(bank.search('cassa corta sconosciuta').totale,0);
  assert.equal(bank.search('archi').totale,0);
  assert.equal(bank.search('basso in Fa4').totale,0);
});

test('musical terms intersect with filters before pagination and keep the bank private',()=>{
  const query={q:'cassa corta',ruolo:'kick',categoria:'drums',limite:1};
  const page=bank.search(query);
  assert.equal(page.totale,3);
  assert.equal(page.risultati.length,1);
  assert.deepEqual(refs(bank.search({...query,personali:true}).risultati),[sounds[6].ref]);
  const [kick]=bank.search({...query,genere:'trap'}).risultati;
  assert.equal(kick.ref,sounds[0].ref);
  assert.ok(!('file' in kick || 'bands' in kick));
  assert.equal(bank.lookup(kick.ref),sounds[0]);
  assert.equal(bank.map({...query,categoria:'synth'}).totale,0);
});

test('literal catalog queries keep original order, and only explicit families redirect relative requests',()=>{
  assert.deepEqual(refs(bank.search('kick').risultati),refs([sounds[0],sounds[1],sounds[2],sounds[6],sounds[7]]));
  assert.deepEqual(refs(bank.search(sounds[1].ref).risultati),[sounds[1].ref]);
  assert.deepEqual(refs(bank.map().punti),refs(sounds));
  for (const text of ['bassi scuri','una cassa corta','archi','kick','charleston chiuso']) assert.equal(hasFamily(text),true);
  for (const text of ['più corta','meno scuro','marching','basket','']) assert.equal(hasFamily(text),false);
});

test('the map and local calls can reuse visible points without carrying a private rename into a new bank',()=>{
  const visible = bank.map().punti;
  const [bass] = bank.search('basso scuro').risultati;
  assert.equal(visible[3],bass);
  const rename = makeSearch(visible,new Map([[bass.ref,'Luna bass']]));
  assert.equal(rename('basso luna')[0],bass);
  assert.equal(bank.search('basso luna').totale,0);
  const next=localLibrary({schema:'roccia.library/1',suoni:[{...sounds[3],x:.9}]});
  assert.equal(next.search('basso scuro').totale,0);
  assert.equal(next.search('basso brillante').totale,1);
});
