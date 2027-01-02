import { t } from './lingua.js';
// The application only fetches its own published distribution. Never merge a
// download into an existing installation or write into the chosen parent.
const name='Roccia MCP';
import {archive} from './portal.js?v=399a2fea5b0569';
export const canCreate=()=>typeof window!=='undefined' && !!window.showDirectoryPicker &&
  location.origin===new URL(archive).origin;

const audio='Roccia Audio';
const common=['AGENTS.md','CLAUDE.md','LEGGIMI.md','Roccia MCP.html'];
const required=['.studio/locale','motore/pyproject.toml','motore/src/roccia_music/server.py','motore/libreria.json'];
const areas=['progetti','suoni-miei','.studio','motore'];
const invalid=()=>new Error(t('Percorso del pacchetto non valido.','Invalid package path.'));
const incomplete=()=>new Error(t('Pacchetto incompleto.','Incomplete package.'));

// A prefix is chosen once for the entire archive. The manifest never supplies
// file paths to the browser. A mixed audio/legacy tree is not an update.
function inspect(files) {
  const has=path=>Object.hasOwn(files,name+'/'+path);
  const modular=has('roccia.json') || Object.keys(files).some(key=>key.startsWith(name+'/'+audio+'/'));
  const prefix=modular ? audio+'/' : '';
  const paths=[], seen=new Set();
  for(const [key,data] of Object.entries(files)) {
    const directory=key.endsWith('/');
    const [root,...parts]=(directory?key.slice(0,-1):key).split('/');
    if(root!==name || (!parts.length && !directory) ||
        parts.some(p=>!p || /[\\:\0]|[. ]$/.test(p))) throw invalid();
    const path=parts.join('/');
    const id=path.normalize('NFC').toLowerCase();
    if(seen.has(id)) throw invalid();
    seen.add(id);
    if(directory) {
      if(data.length || (path && !(modular && (path===audio || path==='Roccia Vision')) &&
          !areas.some(area=>path===prefix+area) && !path.startsWith(prefix+'motore/'))) throw invalid();
      continue;
    }
    const local=path.slice(prefix.length);
    if(!(modular && (common.includes(path) || path==='roccia.json')) &&
       !(path.startsWith(prefix) && (common.includes(local) || local==='.studio/locale' || local.startsWith('motore/'))))
      throw invalid();
    paths.push({parts,data});
  }
  if(modular) {
    if(!common.every(has) || !common.every(path=>has(prefix+path)) || !has('roccia.json')) throw incomplete();
    let manifest;
    try { manifest=JSON.parse(new TextDecoder().decode(files[name+'/roccia.json'])); }
    catch { throw incomplete(); }
    const module=manifest?.modules?.audio;
    if(manifest?.schema!=='roccia.workspace/1' || module?.root!==audio || !module.version ||
       Object.keys(manifest.modules).length!==1) throw incomplete();
  }
  if(!['AGENTS.md','Roccia MCP.html',...required].every(path=>has(prefix+path))) throw incomplete();
  return {paths,prefix};
}

export function entries(files) { return inspect(files).paths; }

function checkDestination(parent) {
  if([audio,'Roccia Vision','motore'].includes(parent.name))
    throw new Error(t('Scegli una destinazione esterna ai moduli, ad esempio la Scrivania.',
                      'Choose a destination outside the modules, such as your Desktop.'));
}

async function empty(dir) {
  for await (const key of dir.keys()) {
    if(key!=='.DS_Store' && key!=='desktop.ini')
      throw new Error(t('Roccia MCP contiene già dei file. Usa Apri cartella oppure chiedi alla tua AI di completare l’installazione.','Roccia MCP already contains files. Choose Open folder or ask your AI to finish setup.'));
  }
}

export async function writePackage(parent,files,status) {
  const {paths,prefix}=inspect(files);
  checkDestination(parent);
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
  if(prefix) await folder('Roccia Vision');
  await Promise.all(areas.map(area=>folder(prefix+area)));
  // Publish the index last so an interrupted download cannot look ready.
  paths.sort((a,b)=>Number(a.parts.join('/')===prefix+'motore/libreria.json')-Number(b.parts.join('/')===prefix+'motore/libreria.json'));
  let count=0;
  async function write({parts,data}) {
    const dir=await folder(parts.slice(0,-1).join('/'));
    const key=parts.at(-1);
    try {
      await dir.getFileHandle(key);
      throw new Error(t('File già presente. Installazione interrotta.','File already exists. Installation stopped.'));
    } catch (error) { if(error.name!=='NotFoundError') throw error; }
    const file=await dir.getFileHandle(key,{create:true});
    const writer=await file.createWritable({mode:'exclusive'});
    try { await writer.write(data); await writer.close(); }
    catch (error) { await writer.abort().catch(()=>{}); throw error; }
    if(++count%10===0) status(t('Preparo Roccia MCP · ','Preparing Roccia MCP · ')+Math.floor(100*count/paths.length)+'%');
  }
  const last=paths.pop();
  for(let i=0;i<paths.length;i+=6) await Promise.all(paths.slice(i,i+6).map(write));
  await write(last);
  return root;
}

export async function downloadFolder(status) {
  const parent=await window.showDirectoryPicker({id:'roccia-mcp-download',startIn:'desktop',mode:'readwrite'});
  checkDestination(parent);
  if(parent.name===name) await empty(parent);
  else {
    let existing;
    try { existing=await parent.getDirectoryHandle(name); }
    catch(e) { if(e.name!=='NotFoundError') throw e; }
    if(existing) await empty(existing);
  }
  status(t('Scarico Roccia MCP…','Downloading Roccia MCP…'));
  const [{unzipSync}, response]=await Promise.all([import('./unzip.js'),fetch(archive)]);
  if(!response.ok) throw new Error(t('Download non riuscito.','Download failed.'));
  const bytes=new Uint8Array(await response.arrayBuffer());
  const files=unzipSync(bytes);
  const root=await writePackage(parent,files,status);
  status(t('Cartella pronta. Copia le istruzioni per collegare la tua AI.','Folder ready. Copy the instructions to connect your AI.'));
  return root;
}
