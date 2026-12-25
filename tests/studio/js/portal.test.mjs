import test from 'node:test';
import assert from 'node:assert/strict';
import { folderApi } from '../../../src/roccia_music/studio/web/js/api.js';

const library = { schema:'roccia.library/1', suoni:[{ref:'pack:test/kick', file:'motore/packs/test/kick.wav'}] };
function directory(files, writes, path = '') {
  return {
    name:'Studio',
    async getDirectoryHandle(name, options) {
      if (options?.create) writes.push(path + name);
      return directory(files,writes,path + name + '/');
    },
    async getFileHandle(name, options) {
      if (options?.create) writes.push(path + name);
      if (!(path + name in files)) throw new Error('Missing file');
      return {getFile: async () => ({text: async () => files[path + name]})};
    }
  };
}

test('a portal requires Studio before writing anything, including after a cancelled or invalid selection', async t => {
  const writes = [], files = {'LEGGIMI.md':''};
  globalThis.window = {showDirectoryPicker:async () => directory(files, writes)};
  t.after(() => { delete globalThis.window; });
  const api = folderApi(null, null, true);
  const reject = async () => {
    await assert.rejects(api.setupFolder({azione:'crea'}), {codice:'installazione'});
    assert.equal((await api.status()).cartella.esiste,false);
    assert.deepEqual(writes,[]);
  };
  await reject();
  files['motore/src/roccia_music/server.py'] = '';
  files['motore/libreria.json'] = JSON.stringify(library);
  await reject();
  files['motore/.venv/pyvenv.cfg'] = '';
  for (const bad of ['{', '{}', JSON.stringify({...library,suoni:[]})]) {
    files['motore/libreria.json'] = bad;
    await reject();
  }
  files['motore/libreria.json'] = JSON.stringify(library);
  assert.equal((await api.setupFolder()).cartella.esiste,true);
  assert.equal(api.caps.libreria,true);
  assert.deepEqual(writes,['progetti','suoni-miei','.studio']);
  delete files['motore/.venv/pyvenv.cfg'];
  files['motore/venv/pyvenv.cfg'] = '';
  assert.equal((await api.setupFolder()).cartella.esiste,true);
});

test('packaged workspace opens with starter sounds before Python setup', async t=>{
  const writes=[], files={'LEGGIMI.md':'','motore/src/roccia_music/server.py':'',
    'motore/pyproject.toml':'','.studio/locale':'','Roccia MCP.html':'','motore/libreria.json':JSON.stringify(library)};
  globalThis.window={showDirectoryPicker:async()=>directory(files,writes)};
  t.after(()=>{delete globalThis.window;});
  const api=folderApi(null,null,true);
  assert.equal((await api.setupFolder()).cartella.esiste,true);
  assert.equal(api.caps.libreria,true);
});
