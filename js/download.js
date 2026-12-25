// The application only fetches its own published distribution. Never merge a
// download into an existing installation or write into the chosen parent.
const name='Roccia MCP';
import {archive} from './portal.js';
export const canCreate=()=>typeof window!=='undefined' && !!window.showDirectoryPicker &&
  location.origin===new URL(archive).origin;

export function entries(files) {
  const paths=[];
  for(const [key,data] of Object.entries(files)) {
    if(key.endsWith('/')) continue;
    const [root,...parts]=key.split('/');
    if(root!==name || !parts.length || parts.some(p=>!p || p==='.' || p==='..' || /[\\:\0]/.test(p)))
      throw new Error('Percorso del pacchetto non valido.');
    paths.push({parts,data});
  }
  for(const path of ['AGENTS.md','Roccia MCP.html','.studio/locale','motore/pyproject.toml',
    'motore/src/roccia_music/server.py','motore/libreria.json']) {
    if(!files[name+'/'+path]) throw new Error('Pacchetto incompleto.');
  }
  return paths;
}

async function empty(dir) {
  for await (const key of dir.keys()) {
    if(key!=='.DS_Store' && key!=='desktop.ini')
      throw new Error('Roccia MCP contiene già dei file. Usa Apri cartella oppure chiedi alla tua AI di completare l’installazione.');
  }
}

export async function writePackage(parent,files,status) {
  const paths=entries(files);
  const root=parent.name===name ? parent : await parent.getDirectoryHandle(name,{create:true});
  await empty(root);
  const dirs=new Map([['',root]]);
  async function folder(path) {
    if(!dirs.has(path)) {
      const i=path.lastIndexOf('/');
      dirs.set(path,folder(i<0?'':path.slice(0,i)).then(d=>d.getDirectoryHandle(path.slice(i+1),{create:true})));
    }
    return dirs.get(path);
  }
  await Promise.all(['progetti','suoni-miei','.studio','motore'].map(folder));
  // Publish the index last so an interrupted download cannot look ready.
  paths.sort((a,b)=>Number(a.parts.join('/')==='motore/libreria.json')-Number(b.parts.join('/')==='motore/libreria.json'));
  let count=0;
  async function write({parts,data}) {
    const dir=await folder(parts.slice(0,-1).join('/'));
    const file=await dir.getFileHandle(parts.at(-1),{create:true});
    if((await file.getFile()).size) throw new Error('File già presente. Installazione interrotta.');
    const writer=await file.createWritable();
    try { await writer.write(data); await writer.close(); }
    catch (error) { await writer.abort().catch(()=>{}); throw error; }
    if(++count%10===0) status('Preparo Roccia MCP · '+Math.floor(100*count/paths.length)+'%');
  }
  const last=paths.pop();
  for(let i=0;i<paths.length;i+=6) await Promise.all(paths.slice(i,i+6).map(write));
  await write(last);
  return root;
}

export async function downloadFolder(status) {
  const parent=await window.showDirectoryPicker({id:'roccia-mcp-download',startIn:'desktop',mode:'readwrite'});
  if(parent.name===name) await empty(parent);
  else {
    let existing;
    try { existing=await parent.getDirectoryHandle(name); }
    catch(e) { if(e.name!=='NotFoundError') throw e; }
    if(existing) await empty(existing);
  }
  status('Scarico Roccia MCP…');
  const [{unzipSync}, response]=await Promise.all([import('./unzip.js'),fetch(archive)]);
  if(!response.ok) throw new Error('Download non riuscito.');
  const bytes=new Uint8Array(await response.arrayBuffer());
  const files=unzipSync(bytes);
  const root=await writePackage(parent,files,status);
  status('Cartella pronta. Copia le istruzioni per collegare la tua AI.');
  return root;
}
