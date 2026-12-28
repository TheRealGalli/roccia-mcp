import test from 'node:test';
import assert from 'node:assert/strict';
import { folderApi } from '../../../src/roccia_music/studio/web/js/api.js';
import { personalIndex } from '../../../src/roccia_music/studio/web/js/libreria-locale.js';
import { encodeWav } from '../../../src/roccia_music/studio/web/js/wav.js';

function memoryFolder() {
  const files = new Map();
  const fail = new Set();
  const folder = prefix => ({
    async getDirectoryHandle(name) { return folder(prefix + name + '/'); },
    async removeEntry(name) { files.delete(prefix + name); },
    async getFileHandle(name, { create } = {}) {
      const key = prefix + name;
      if (!files.has(key)) {
        if (!create) throw new DOMException('missing', 'NotFoundError');
        files.set(key, new Blob());
      }
      return {
        async getFile() { return files.get(key); },
        async createWritable() {
          let pending;
          return {
            async write(data) { pending = new Blob([data]); },
            async abort() { pending = null; },
            async close() {
              if (fail.has(key)) throw new Error('disk full');
              files.set(key, pending);
            },
          };
        },
      };
    },
  });
  return { files, fail, root: folder('') };
}

const sample = {
  wav: encodeWav([new Float32Array([0, .1, -.2])], 48000),
  name: 'Càssa ♫', category: 'kick', root_midi: 41, x: .15, y: .2,
  originalName: 'Càssa.mp3', licence: 'user-declared:ours', peaks: [.5, 1],
};

test('concurrent imports never overwrite the existing WAV or metadata and stay global', async () => {
  const { root, files } = memoryFolder();
  const api = folderApi(root);
  assert.equal(api.canImport(), true);
  await api.prepareImport();
  files.set('suoni-miei/loops/cassa.roccia.json', new Blob(['reserved']));
  const [a, b] = await Promise.all([api.importSound(sample), api.importSound(sample)]);
  assert.notEqual(a.ref, b.ref);
  assert.deepEqual(new Set([a.file, b.file]), new Set(['suoni-miei/loops/cassa-2.wav', 'suoni-miei/loops/cassa-3.wav']));
  assert.equal(await api.readText('suoni-miei/loops/cassa.roccia.json'), 'reserved');
  assert.equal((await api.soundMap({ personali: true })).punti.length, 2);
  assert.deepEqual(await api.readSound(a.ref, 'progetti/altro'), sample.wav);
  const c = await api.recategorizeSound(a.ref, 'bass');
  assert.equal(c.role, 'bass');
  assert.equal(api.soundInfo(a.ref).role, 'bass');
  assert.equal(api.soundInfo(b.ref).role, 'kick');
  const second = folderApi(root);
  await second.refreshLibrary();
  assert.equal((await second.searchSounds({ categoria: 'bass' })).risultati[0].ref, a.ref);
  const man = await second.readJSON(a.file.replace('.wav', '.roccia.json'));
  assert.equal(man.params.category, 'bass');
  assert.equal(man.generator, 'loops-browser');
  assert.equal(man.params.upload, true);
  assert.deepEqual(man.params.peaks, sample.peaks);
  assert.equal(man.sources[0].licence, sample.licence);
  const copy = await api.importSound({ ...sample, adaptedFrom: a.ref, licence: 'CC0-1.0' });
  assert.equal(copy.licence, sample.licence);
  assert.deepEqual((await api.readJSON(copy.file.replace('.wav', '.roccia.json'))).sources, man.sources);
});

test('failed index commit removes new files and restores any reclassified manifest', async () => {
  const { root, files, fail } = memoryFolder();
  const api = folderApi(root);
  const first = await api.importSound(sample);
  const before = await Promise.all([...files.values()].map(blob => blob.arrayBuffer()));
  fail.add(personalIndex);
  await assert.rejects(api.importSound(sample), /disk full/);
  await assert.rejects(api.recategorizeSound(first.ref, 'bass'), /disk full/);
  assert.deepEqual(await Promise.all([...files.values()].map(blob => blob.arrayBuffer())), before);
  assert.equal((await api.soundMap({ personali: true })).punti[0].category, 'kick');
});

test('refuse unknown sources and invalid catalogs without replacing the index', async () => {
  const { root, files } = memoryFolder();
  const api = folderApi(root);
  await assert.rejects(api.importSound({ ...sample, licence: 'unknown' }), /provenienza/);
  await assert.rejects(api.importSound({ ...sample, wav: new ArrayBuffer(0) }), /WAV/);
  assert.equal(files.size, 0);
  files.set(personalIndex, new Blob(['{']));
  await assert.rejects(api.importSound(sample), /illeggibile/);
  assert.equal(await api.readText(personalIndex), '{');
  assert.equal(files.size, 1);
});

test('correct the reference note and restore Auto without changing the PCM or the previous project',async()=>{
  const {root,files,fail} = memoryFolder();
  const api = folderApi(root);
  const first = await api.importSound({...sample,root_midi:null,detected_midi:41});
  const pcm = files.get(first.file);
  const melody = await api.recategorizeSound(first.ref,'bass');
  assert.equal(melody.root_midi,41);
  const corrected = await api.tuneSound(first.ref,53);
  assert.equal(melody.root_midi,41);
  assert.equal(corrected.root_midi,53);
  const copy = await api.importSound({...sample,category:'bass',adaptedFrom:first.ref});
  assert.equal(copy.root_midi,53);
  assert.equal((await api.recategorizeSound(first.ref,'hat')).root_midi,null);
  assert.equal((await api.recategorizeSound(first.ref,'keys')).root_midi,53);
  const reopened = folderApi(root);
  await reopened.refreshLibrary();
  assert.equal(reopened.soundInfo(first.ref).root_midi,53);
  assert.equal((await reopened.tuneSound(first.ref,'fixed')).root_midi,null);
  assert.equal((await reopened.tuneSound(first.ref,'auto')).root_midi,41);
  assert.equal(files.get(first.file),pcm);
  await assert.rejects(reopened.tuneSound(first.ref,128),/Nota/);
  const man = first.file.replace('.wav','.roccia.json');
  const original = await reopened.readText(man);
  fail.add(personalIndex);
  await assert.rejects(reopened.tuneSound(first.ref,12),/disk full/);
  assert.equal(await reopened.readText(man),original);
  assert.equal(reopened.soundInfo(first.ref).root_midi,41);
});

test('the spectral signature stays with the WAV and finds related pack roles in both directions',async()=>{
  const {root,files}=memoryFolder();
  const api=folderApi(root);
  const bands=[-21,-1,-15,-24,-35,-33,-40];
  const similar={ref:'pack:core/drums/kick/tight',category:'drums',role:'kick_hard',duration_s:.000063,bands};
  const wrong={...similar,ref:'pack:core/drums/kick/metal',role:'kick',bands:[-55,-50,-40,-35,-30,-24,-1]};
  const other={...similar,ref:'pack:core/bass/808/sub',category:'bass',role:'808'};
  files.set('motore/libreria.json',new Blob([JSON.stringify({schema:'roccia.library/1',suoni:[other,wrong,similar]})]));
  const item=await api.importSound({...sample,bands});
  const reopened=folderApi(root);
  await reopened.refreshLibrary();
  assert.deepEqual((await reopened.readJSON(item.file.replace('.wav','.roccia.json'))).params.bands,bands);
  assert.deepEqual(reopened.soundInfo(item.ref).bands,bands);
  assert.equal((await reopened.similar(item.ref)).simili[0].ref,similar.ref);
  assert.equal((await reopened.similar(similar.ref)).simili[0].ref,item.ref);
  assert.ok(!(await reopened.soundMap({personali:true})).punti[0].bands);
});

test('project title persists in project.json, retaining metadata and rejecting stale edits', async () => {
  const {root,files}=memoryFolder();
  const path='progetti/x/project.json', doc={schema:'roccia.project/1',title:'x',bpm:96,key:'A minor'};
  files.set(path,new Blob([JSON.stringify(doc)]));
  const api=folderApi(root);
  await api.renameProject('progetti/x','  Giro 2  ','x');
  await assert.rejects(api.renameProject('progetti/x','Altro','x'));
  await assert.rejects(api.renameProject('progetti/x','  ','Giro 2'));
  assert.deepEqual(JSON.parse(await files.get(path).text()),{...doc,title:'Giro 2'});
});

test('standalone Studio keeps the capture position beside each WAV independently of the timeline', async () => {
  const { root } = memoryFolder();
  const api = folderApi(root);
  const capture = {version:'v2', bpm:120, from:2, to:3, start_s:4, frames:3, sample_rate:48000};
  const p = 'progetti/song';
  const a = await api.saveRecording(p, 'voce', sample.wav, capture);
  const b = await api.saveRecording(p, 'voce', sample.wav, {...capture,from:3,to:4,start_s:6});
  assert.notEqual(a.file,b.file);
  const reopened = folderApi(root);
  const timing = async file => (await reopened.readJSON(file.replace('.wav','.roccia.json'),p)).params.capture;
  assert.deepEqual(await timing(a.file),capture);
  assert.equal((await timing(b.file)).start_s,6);
});

test('a V7 design keeps its original fractional root and role when retuned',async()=>{
  const {root,files}=memoryFolder();
  const api=folderApi(root);
  const ref='../../suoni-miei/loops/nube.wav',file=ref.slice(6);
  const params={ref,file,name:'Nube',generated:true,upload:true,category:'pad',role:'freeze',subcategory:'freeze',
    root_midi:60.12,detected_midi:60.12,pitch_choice:'auto',recipe:{kind:'freeze',seed:333},licence:'user-declared:ours'};
  const manifest=file.replace('.wav','.roccia.json');
  files.set(personalIndex,new Blob([JSON.stringify({schema:'roccia.library/1',suoni:[params]})]));
  files.set(manifest,new Blob([JSON.stringify({schema:'roccia.part/1',params,sources:[{id:'synthesis'}]})]));
  assert.equal((await api.tuneSound(ref,55)).role,'freeze');
  assert.equal((await api.tuneSound(ref,'auto')).root_midi,60.12);
  await assert.rejects(api.tuneSound(ref,58.2),/Nota/);
  assert.equal((await api.recategorizeSound(ref,'bass')).role,'bass');
  const doc=await api.readJSON(manifest);
  assert.equal(doc.params.role,'bass');
  assert.deepEqual(doc.params.recipe,params.recipe);
});

test('rename survives reopening, preserves the WAV and rejects stale or failed edits', async () => {
  const { root, files, fail } = memoryFolder();
  const api = folderApi(root);
  const a = await api.importSound(sample);
  const wav = files.get(a.file);
  const metadata = a.file.replace(/\.wav$/, '.roccia.json');
  const before = JSON.parse(await files.get(metadata).text());
  const renamed = await api.renameSound(a.ref, '  Luce d’estate  ', a.name);
  assert.equal(renamed.name, 'Luce d’estate');
  const read = async file => JSON.parse(await files.get(file).text());
  assert.equal((await read(personalIndex)).suoni[0].name, renamed.name);
  const part = await read(metadata);
  assert.equal(part.params.name, renamed.name);
  assert.deepEqual(part.sources, before.sources);
  assert.equal(renamed.ref, a.ref);
  const reopened = folderApi(root);
  await assert.rejects(reopened.renameSound(a.ref, 'Stale', a.name));
  fail.add(personalIndex);
  await assert.rejects(reopened.renameSound(a.ref, 'Failed', renamed.name), /disk full/);
  assert.deepEqual(await read(metadata), part);
  fail.clear();
  const reset = await reopened.renameSound(a.ref, '', renamed.name);
  assert.equal(reset.name, a.name);
  assert.equal(files.get(a.file), wav);
});
