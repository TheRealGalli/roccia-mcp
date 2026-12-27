// Only traverse version numbers, preview IDs and profile names. No paths from JSON.
import {checkMasters} from './master-prove.js';

const idOK = id => typeof id==='string' && /^[a-f0-9]{24}$/.test(id);
const stale = () => Error('Prova cambiata o incompleta. Richiedi un nuovo confronto.');
const megabyte = 1024**2;

async function digest(bytes) {
  const sha=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(sha),n=>n.toString(16).padStart(2,'0')).join('');
}

export async function folderMasters({getFile,list},p,version,preview,key) {
  if(typeof version!=='string' || !/^v[1-9]\d*$/.test(version)) throw stale();
  const audio=preview!==undefined || key!==undefined;
  if(audio && (!idOK(preview) || !['naturale','definito','potente'].includes(key))) throw stale();
  const root=p+'/auditions/masters/';
  const ids=audio?[preview]:(await list(root)).filter(e=>e.kind==='directory' && idOK(e.name)).map(e=>e.name);
  if(!ids.length) return null;
  const source=await getFile(p+'/arrangements/'+version+'.json');
  const hash=await digest(await source.arrayBuffer());
  let latest=null;
  for(const id of ids) {
    const dir=root+id+'/';
    try {
      const file=await getFile(dir+'manifest.json');
      if(file.size>2*megabyte) continue;
      const manifest=JSON.parse(await file.text());
      if(manifest.preview_id!==id || manifest.source_bytes_sha256!==hash) continue;
      const {items}=checkMasters(manifest,version);
      if(audio) {
        const wav=await getFile(dir+key+'.wav');
        if(wav.size<=44 || wav.size>9*megabyte) throw stale();
        const data=await wav.arrayBuffer();
        if(await digest(data)!==manifest.candidates.find(row=>row.id===key).wav_sha256) throw stale();
        return data;
      }
      if(typeof manifest.created_at!=='string' || latest && latest.created_at+latest.preview_id>=manifest.created_at+id) continue;
      const wavs=await Promise.all(items.map(item=>getFile(dir+item.id+'.wav')));
      if(wavs.every(f=>f.size>44 && f.size<=9*megabyte)) latest=manifest;
    } catch (error) {
      if(error.name==='NotAllowedError') throw error;
      if(audio) throw stale();
      // Another batch may be in the process of publication.
    }
  }
  if(audio) throw stale();
  return latest;
}
