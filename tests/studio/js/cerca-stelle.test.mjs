import test from 'node:test';
import assert from 'node:assert/strict';
import { makeSearch } from '../../../src/roccia_music/studio/web/js/cerca-stelle.js';

test('original object identity, stable ties, local aliases and literal file names', () => {
  const a = Object.freeze({ref:'pack:core/drums/kick/roccia-originals-roccia-kick-short-a',category:'drums',role:'kick'});
  const b = {ref:'pack:core/drums/kick/kick-two',role:'kick',name:'Eco fortissimo'};
  const c = {ref:'pack:core/drums/kick/kick-three',role:'kick',alias:'Eco mattina'};
  const rows = Object.freeze([b,c,a]);
  const search = makeSearch(rows.values(), new Map([[a.ref,'Èco']]));
  assert.deepEqual(search('  '),rows);
  assert.equal(search('ECO')[0],a);
  assert.equal(search('eco mat')[0],c);
  assert.deepEqual(search('roccia-kick-short-a'),[a]);
  assert.deepEqual(search('casse'),rows);
  search('').reverse();
  assert.deepEqual(search(''),rows);
  assert.deepEqual(search('stranissimo sconosciuto'),[]);
});

test('Italian and English descriptions combine a family with a timbre and prefer named sounds', () => {
  const bass = {ref:'pack:presets/dexed/bass/sub-112233445566',role:'bass',x:.14,category:'synth'};
  const warm = {ref:'pack:presets/surge/bass/warm-fuzzy-bass-123456abcdef',role:'bass',category:'synth',
    description:'Warm Fuzzy Bass · surge:Basses/Warm Fuzzy Bass · Artist',x:.56};
  const pad = {ref:'pack:presets/surge/pad/warm-123456abcdef',role:'pad',x:.20};
  const bright = {ref:'pack:core/bass/bright-bass',x:.11};
  const search = makeSearch([bass,pad,bright,warm]);
  assert.deepEqual(search('Vorrei un basso più caldo'),[warm,bass]);
  assert.deepEqual(search('a warmer bass'),[warm,bass]);
  assert.deepEqual(search('preset Surge XT basso'),[warm]);
  assert.deepEqual(search('Dexed synth'),[bass]);
  assert.deepEqual(search('warm fuzzy'),[warm]);
  assert.deepEqual(search('warm bass sconosciuto'),[]);
});

test('effect words require evidence, brightness is not a shout and unknown values are never inferred', () => {
  const shout = {ref:'a',category:'vocal',subcategory:'vox_ork_shout'};
  const breath = {ref:'b',category:'vocal',role:'vox_phrase_breathy'};
  const light = {ref:'c',x:.95};
  const dark = {ref:'d',x:.04};
  const search = makeSearch([shout,light,dark,breath]);
  for (const q of ['effetto urlo','urla','un grido','scream']) assert.deepEqual(search(q),[shout]);
  for (const q of ['più aria','more air']) assert.deepEqual(search(q),[breath,light]);
  assert.deepEqual(search('frasi vocali'),[breath]);
  assert.deepEqual(search('voce soffiata'),[breath]);
  assert.deepEqual(search('più scuro'),[dark]);
  assert.deepEqual(search('un suono più lungo'),[]);
});

test('uploads use their real title, current tags and measured duration', () => {
  const upload = {ref:'../../suoni-miei/loops/take-07.wav',upload:true,description:'Èco del cortile',duration_s:.24,category:'vocal'};
  const loop = {ref:'pack:live/live/drums/loop',genre_tags:['Hip Hop'],duration_s:4};
  const search = makeSearch([upload,loop]);
  assert.deepEqual(search('i miei suoni'),[upload]);
  assert.deepEqual(search('voce con eco'),[upload]);
  assert.deepEqual(search('upload corto'),[upload]);
  assert.deepEqual(search('loop'),[loop]);
  assert.deepEqual(search('hip-hop lungo'),[loop]);
  assert.deepEqual(search('take 07'),[upload]);
});

test('pitch, vowels, compound tags and corrected families remain distinguishable', () => {
  const choir = {ref:'pack:core/drums/hat-open/epic-choir-s-oh-mf-e4',category:'choir',root_midi:64.01,description:'Coro O mezzoforte E4 · soprano'};
  const other = {ref:'pack:scene/scene/choir/coro-lungo-i-c4',category:'choir',root_midi:60.07,description:'Coro lungo I C4 · soprano'};
  const strings = {ref:'p',category:'strings',role:'violin_trill',root_midi:61.1};
  const drum = {ref:'pack:live/live/bank/marching',role:'kick_hard',category:'drums'};
  const search = makeSearch([choir,other,strings,drum]);
  assert.deepEqual(search('coro O Mi4'),[choir]);
  assert.deepEqual(search('coro I Do4'),[other]);
  assert.deepEqual(search('coro O Do4'),[]);
  assert.deepEqual(search('hat'),[]);
  assert.deepEqual(search('archi'),[strings]);
  assert.deepEqual(search('cassa dura'),[drum]);
  for (const note of ['Do♯4','C#4','Reb4','D♭4']) assert.deepEqual(search('trillo '+note),[strings]);
});

test('common comparative phrases and environmental sounds', () => {
  const rain = {ref:'pack:scene/scene/ambience/rain-storm'};
  const bright = {ref:'pack:synth/keys/bright',x:.72};
  const mellow = {ref:'pack:synth/keys/mellow',x:.18};
  const search = makeSearch([rain,bright,mellow]);
  assert.deepEqual(search('mi serve un suono meno brillante'),[mellow]);
  assert.deepEqual(search('less dark'),[bright]);
  assert.deepEqual(search('rumore della pioggia'),[rain]);
});

test('idle batches never hide the end of the catalog on an early search', t => {
  const previous = globalThis.requestIdleCallback;
  const idle = [];
  globalThis.requestIdleCallback = cb => idle.push(cb);
  t.after(() => {
    if (previous) globalThis.requestIdleCallback = previous;
    else delete globalThis.requestIdleCallback;
  });
  const rows = Array.from({length:1100}, (_,i)=>({ref:'pack:core/drums/kick/k'+i}));
  const search = makeSearch(rows);
  idle.shift()();
  assert.deepEqual(search('k1099'),[rows.at(-1)]);
  idle.shift()();
  assert.equal(idle.length,0);
  assert.deepEqual(search(''),rows);
});

test('urlo intonato gives tunable voices priority without losing patch names or unpitched samples',()=>{
  const synth={ref:'pack:presets/surge/lead/scream-lead',category:'synth',description:'Scream Lead',root_midi:60};
  const shout={ref:'pack:crate/vocal/ork-shout',category:'vocal',subcategory:'vox_ork_shout'};
  const ha={ref:'pack:scene/scene/vocal/ha',category:'vocal',subcategory:'shout',description:'Voce grave Ha',root_midi:42.77};
  const find=makeSearch([synth,shout,ha]);
  assert.deepEqual(find('urlo'),[ha,shout,synth]);
  assert.deepEqual(find('urlo intonato'),[ha]);
  assert.deepEqual(find('scream lead'),[synth]);
  assert.deepEqual(find('synth scream'),[synth]);
});

test('object, call and alias resolve in either language without matching credits or unrelated prefixes',()=>{
  const voice={ref:'my-sample',name:'Miao',category:'foley'};
  const cat={ref:'pack:presets/dexed/other/baby-cat',category:'synth'};
  const hat={ref:'pack:live/live/kit/hat-cats',role:'hat_closed',category:'drums',description:'hat cats · hat_closed · The Black Dog'};
  const other={ref:'pack:core/keys/cathedral'};
  const find=makeSearch([hat,cat,other,voice]);
  for (const q of ['gatto','gattini','gattto','il verso del gatto','miagolio','meow','miao','cat']) {
    assert.deepEqual(find(q),[voice,cat],q);
  }
  assert.deepEqual(find('cane'),[]);
  assert.deepEqual(find('synth gatto'),[cat]);
  assert.deepEqual(find('cattedrale sconosciuta'),[]);
});

test('genre and instrument searches intersect and accept phrase spelling, punctuation and a single typo',()=>{
  const kick={ref:'a1',role:'kick',genre_tags:['reggaeton','hip-hop','afro-house','dnb','R&B','lo-fi']};
  const clap={ref:'b1',role:'clap',genre_tags:['trap','hip hop']};
  const find=makeSearch([kick,clap]);
  for (const q of ['cassa da reggaetton','cassa di genere reggaeton','reggaetn','kick hiphop',
                    'afrohouse','drum and bass','drum & bass','R&B','lofi']) assert.deepEqual(find(q),[kick],q);
  assert.deepEqual(find('hip hop'),[kick,clap]);
  assert.deepEqual(find('clap trap'),[clap]);
  assert.deepEqual(find('cassa trap'),[]);
});

test('an exact star name takes priority over an old patch title without hiding the patch', () => {
  const old = {ref:'pack:presets/surge/poly/melon',name:'Amnira',description:'Melon · Surge XT'};
  const star = {ref:'pack:presets/surge/winds/clarinet',name:'Melon',description:'Clarinet · Surge XT'};
  const search = makeSearch([old,star]);
  assert.deepEqual(search('Melon'),[star,old]);
  assert.deepEqual(search('clarinet'),[star]);
});
