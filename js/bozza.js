// A recovery copy is not a version. Only confirmed edits are eligible.
// Keep a single latest snapshot while the previous write is in flight.
export function draftWriter(slot, version, modified, warn, delay=220) {
  let timer, pending, running, previous=null, failed=false, blocked=false;
  const report=err=>{
    if(!failed) warn(err);
    failed=true;
  };
  const ready=Promise.resolve().then(()=>slot.read()).then(record=>{
    if (!record) return null;
    if (record.schema!=='roccia.studio.draft/1' || record.versione!==version ||
        !record.id || !Array.isArray(record.arrangement?.tracks) ||
        !Number.isFinite(record.modificato) || Math.abs(modified-record.modificato)>.002)
      throw Error('Bozza diversa dalla versione aperta. Conservo il file precedente.');
    previous=record.id;
    return record;
  }).catch(err=>{ blocked=true; report(err); return null; });

  function schedule(snapshot) {
    pending=snapshot;
    // Throttle rather than debounce: long gestures cannot starve the disk.
    if (!timer && !running) timer=setTimeout(flush,delay);
  }
  function flush() {
    clearTimeout(timer);
    timer=null;
    if (running) return running;
    if (pending===undefined) return Promise.resolve();
    running=ready.then(async()=>{
      while(!blocked && pending!==undefined) {
        const make=pending;
        pending=undefined;
        if(!make && !previous) continue;
        try {
          const record=make ? {schema:'roccia.studio.draft/1',versione:version,modificato:modified,
            aggiornato:new Date().toISOString(),id:crypto.randomUUID(),arrangement:make()} : null;
          await slot.write(previous,record);
          previous=record?.id ?? null;
          failed=false;
        } catch(err) { report(err); }
      }
      if(blocked) pending=undefined;
    }).finally(()=>{
      running=null;
      if(pending!==undefined) flush();
    });
    return running;
  }
  return {ready,schedule,flush,clear(){schedule(null);return flush();}};
}

// Capture the original handle before asynchronous work. A folder change must
// never redirect an outstanding write to a similarly named song.
export function folderDraft(directory,p,version) {
  const file='bozza-'+version+'.json';
  async function read() {
    try {
      const d=await (await directory).getDirectoryHandle('.studio');
      const f=await (await d.getFileHandle(file)).getFile();
      return f.size ? JSON.parse(await f.text()) : null;
    } catch(err) {
      if(err.name==='NotFoundError') return null;
      throw err;
    }
  }
  async function write(previous,record) {
    async function commit() {
      const project=await directory;
      await project.getFileHandle('project.json');
      const current=await read();
      if((current?.id ?? null)!==previous || (current && !current.id))
        throw Error('La bozza è cambiata in un’altra sessione.');
      if(!current && !record) return;
      const d=await project.getDirectoryHandle('.studio',{create:true});
      if(!record) return d.removeEntry(file);
      const handle=await d.getFileHandle(file,{create:true});
      const stream=await handle.createWritable();
      try { await stream.write(JSON.stringify(record)); await stream.close(); }
      catch(err) { await stream.abort().catch(()=>{});throw err; }
    }
    const locks=globalThis.navigator?.locks;
    return locks ? locks.request('roccia:draft:'+p+'/'+file,commit) : commit();
  }
  return {read,write};
}
