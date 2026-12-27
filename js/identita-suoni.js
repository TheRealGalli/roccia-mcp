// Local namespace only. Never ask for permission, look up files, create
// markers in the user's directory, or expose a path to the preferences UI.
const DB='roccia-sound-identity';
const STORE='active';
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');

async function digest(kind,value) {
  const bytes=new TextEncoder().encode(kind+'\0'+value);
  return hex(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',bytes)));
}

function openDB() {
  return new Promise((resolve,reject)=>{
    const request=globalThis.indexedDB.open(DB,1);
    request.onupgradeneeded=()=>request.result.createObjectStore(STORE);
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
    request.onblocked=()=>{
      request.onsuccess=()=>request.result.close();
      reject(new Error('Archivio locale occupato'));
    };
  });
}

function entry(db,value) {
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(STORE,value?'readwrite':'readonly');
    const store=tx.objectStore(STORE);
    const request=value ? store.put(value,'current') : store.get('current');
    tx.oncomplete=()=>resolve(request.result);
    tx.onabort=tx.onerror=()=>reject(tx.error);
  });
}

// Browsers without a stable directory ID can recognize an earlier handle
// via isSameEntry(). Keep just the current handle, never a directory history.
// A different directory, even with an identical name, gets a fresh token.
async function currentDirectory(folder) {
  const db=await openDB();
  try {
    const saved=await entry(db);
    if (saved?.handle && /^[0-9a-f]{32}$/.test(saved.token)) {
      try { if (await folder.isSameEntry(saved.handle)) return saved.token; }
      catch { /* an old handle may have expired */ }
    }
    const token=hex(globalThis.crypto.getRandomValues(new Uint8Array(16)));
    await entry(db,{handle:folder,token});
    return token;
  } finally { db.close(); }
}

export async function soundIdentity(folderOrPath) {
  try {
    if (typeof folderOrPath==='string') {
      // A folder name alone cannot identify a workspace.
      if (!/^(?:\/|[a-zA-Z]:[\\/]|\\\\)/.test(folderOrPath)) return null;
      return await digest('path',folderOrPath);
    }
    const folder=folderOrPath;
    if (!folder || folder.kind!=='directory') return null;
    if (folder.queryPermission && await folder.queryPermission({mode:'readwrite'})!=='granted') return null;
    if (folder.getUniqueId) {
      try {
        const id=await folder.getUniqueId();
        if (typeof id==='string' && id) return await digest('directory',id);
      } catch { /* use handle identity if supported */ }
    }
    if (!folder.isSameEntry || !globalThis.indexedDB) return null;
    const run=()=>currentDirectory(folder);
    const locks=globalThis.navigator?.locks;
    return await (locks?.request ? locks.request(DB,run) : run());
  } catch {
    // The calling UI stays available in memory when storage is disabled.
    return null;
  }
}
