import test from 'node:test';
import assert from 'node:assert/strict';
import {entries,writePackage} from '../../../src/roccia_music/studio/web/js/download.js';

const files=Object.fromEntries(['AGENTS.md','Roccia MCP.html','.studio/locale','motore/pyproject.toml',
  'motore/src/roccia_music/server.py','motore/libreria.json'].map(n=>['Roccia MCP/'+n,new Uint8Array()]));

test('rejects incomplete or unexpected layouts before writing',()=>{
  assert.equal(entries(files).length,6);
  assert.throws(()=>entries({}),/incompleto/);
  assert.throws(()=>entries({...files,'other/song.wav':new Uint8Array()}),/Percorso/);
});

test('a second download cannot overwrite existing songs or nest workspaces',async()=>{
  const existing={name:'Roccia MCP',async *keys(){yield 'progetti';}};
  await assert.rejects(writePackage(existing,files,()=>{}),/già/);
  await assert.rejects(writePackage({name:'Desktop',getDirectoryHandle:async()=>existing},files,()=>{}),/già/);
});
