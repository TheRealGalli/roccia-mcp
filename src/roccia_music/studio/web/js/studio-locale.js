// A direct operation is bound to the exact bytes that reached the editor.
// Reading a comparison score, an old project or a superseded async load cannot pin it.
const validVersion=v=>typeof v==='string' && /^v[1-9]\d*$/.test(v);
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));

async function digest(bytes) {
  if(!globalThis.crypto?.subtle) return null;
  const data=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(data),x=>x.toString(16).padStart(2,'0')).join('');
}

export function bindReviews(api,ApiError,{post,report,readLimited,pause=delay}) {
  const stale=()=>new ApiError('La versione è cambiata. Riaprila prima di continuare.',409);
  const unavailable=()=>new ApiError('Verifica le versioni del progetto prima di riprovare.',0);
  let current=null, workspace=0;
  api.resetReviews=()=>{ current=null; ++workspace; };
  api.readScore=async(p,v)=>{
    if(!validVersion(v.nome) || v.file!=='arrangements/'+v.nome+'.json')
      return {arr:await api.readJSON(v.file,p),pin:()=>{current=null;}};
    const scope=workspace;
    const bytes=await api.readFile(v.file,p);
    const arr=JSON.parse(new TextDecoder().decode(bytes));
    const sha256=await digest(bytes);
    return {arr,pin() {
      if(scope!==workspace) throw stale();
      current={p,version:v.nome,sha256};
    }};
  };
  function source(p,version) {
    if(!current || current.p!==p || current.version!==version || !validVersion(version)) throw stale();
    if(!current.sha256) throw new ApiError('Il browser non può verificare questa versione.',501);
    return current;
  }
  // The pointer is a small, portable index. Never read arbitrary paths from the
  // detailed audition log, which may contain absolute paths on another machine.
  const bindings=new WeakMap();
  const invalid=()=>new ApiError('Prova effetti incompleta. Chiedi un nuovo confronto.',422);
  async function bounded(p,path,max) {
    const data=await (readLimited ? readLimited(path,p,max) : api.readFile(path,p));
    if(!data?.byteLength || data.byteLength>max) throw invalid();
    return data;
  }
  async function checkScore(score) {
    if(current!==score) throw stale();
    const file=await api.readFile('arrangements/'+score.version+'.json',score.p);
    if(await digest(file)!==score.sha256 || current!==score) throw stale();
  }
  api.latestEffects=async(p,version)=>{
    const score=source(p,version);
    let bytes;
    try {
      bytes=await bounded(p,'auditions/latest-'+version+'.json',16384);
    } catch(e) { if(e.status===404) return null; throw e; }
    let data;
    try { data=JSON.parse(new TextDecoder().decode(bytes)); } catch { throw invalid(); }
    const {schema,folder,base,scope,track,clips,source_bytes_sha256}=data ?? {};
    if(schema!=='roccia.audition/1' || base!==version || source_bytes_sha256!==score.sha256) return null;
    if(typeof folder!=='string' || !/^ab-[a-zA-Z0-9_-]{1,64}$/.test(folder) ||
       !['source','pair'].includes(scope) || typeof track!=='string' || !track.trim() || track.length>256 ||
       !Array.isArray(clips) || clips.length<2 || clips.length>4 || new Set(clips.map(c=>c?.id)).size!==clips.length ||
       clips.some((c,i)=>!c || typeof c.id!=='string' || (i===0?c.id!=='A':!/^B[123]$/.test(c.id)) ||
         typeof c.label!=='string' || c.label.length>80 || !c.label.trim() ||
         typeof c.sha256!=='string' || !/^[0-9a-f]{64}$/.test(c.sha256))) throw invalid();
    await checkScore(score);
    const group=Object.freeze({base,track,scope,clips:Object.freeze(clips.map(c=>Object.freeze({id:c.id,label:c.label})))});
    bindings.set(group,{score,folder,clips});
    return group;
  };
  api.effectAudio=async(group,clip)=>{
    const link=bindings.get(group);
    if(!link || link.score!==current) throw stale();
    const expected=link.clips[group.clips.indexOf(clip)];
    if(!expected) throw invalid();
    const audio=await bounded(link.score.p,'auditions/'+link.folder+'/'+expected.id+'.wav',3*1024*1024);
    if(audio.byteLength<=44 || await digest(audio)!==expected.sha256) throw invalid();
    await checkScore(link.score);
    return audio;
  };
  const auditions=api.masterAuditions;
  api.masterAuditions=async(p,version)=>{
    const score=source(p,version);
    const data=await auditions(p,version);
    if(score!==current || data && data.source_bytes_sha256!==score.sha256) throw stale();
    return data;
  };
  api.reviewMix=async(p,version)=>{
    const score=source(p,version);
    let result;
    if(post) result=await post('/api/diagnosi',{p,versione:version,sha256:score.sha256});
    else {
      result=await report(p,version);
      if(result==null) return null;
      const bytes=await api.readFile('arrangements/'+version+'.json',p);
      if(await digest(bytes)!==score.sha256) throw stale();
    }
    if(score!==current) throw stale();
    if(result?.version!==version || result.sha256!==score.sha256) {
      if(!post) return null;
      throw stale();
    }
    return result;
  };
  // No server key or cross-origin fetch in the published site and offline editor.
  if(!post) return;
  async function submit(p,version,options) {
    const score=source(p,version);
    const submitted=await post('/api/prove-master',{p,version,source_bytes_sha256:score.sha256,...options});
    const id=submitted?.id;
    let job=submitted;
    for(let n=0;n<600;n++) {
      if(score!==current) throw stale();
      if(!id || job?.tipo!=='prove-master' || job.p!==p) throw unavailable();
      if(job.stato==='errore') throw new ApiError(job.errore || 'Prova non riuscita.',422);
      if(job.stato==='fatto') {
        const r=job.risultato;
        if(!r || r.saved!==!!options.save || !/^[a-f0-9]{24}$/.test(r.preview_id) ||
          (options.save ? r.preview_id!==options.preview_id || !validVersion(r.version) || r.version===version
            : r.version!==version)) throw unavailable();
        return r;
      }
      if(!['in coda','in corso'].includes(job.stato)) throw unavailable();
      await pause(n<5?350:1500);
      if(score!==current) throw stale();
      const {lavori}=await api.jobs();
      job=lavori?.find(item=>item.id===id);
    }
    // A lost response must never submit a second save.
    throw unavailable();
  }
  api.renderSelected=(p,version)=>post('/api/render',{p,versione:version,source_bytes_sha256:source(p,version).sha256});
  api.prepareMaster=(p,v,range)=>submit(p,v,range?{from_bar:range[0],to_bar:range[1]}:{});
  api.saveMaster=(p,v,preview_id,choice)=>submit(p,v,{save:true,preview_id,choice});
}

// Keep preferences independent from the project. Changing projects in the
// same workspace keeps favorites, changing the workspace drops the binding.
export function bindWorkspace(api) {
  let scope=null, token=null, pending=null;
  Object.defineProperty(api,'soundWorkspace',{get:()=>token});
  return async folder=>{
    if(scope===folder) return pending;
    scope=folder;
    token=null;
    api.resetReviews();
    const load=folder ? import('./identita-suoni.js').then(m=>m.soundIdentity(folder)).catch(()=>null) : null;
    pending=load;
    const id=await load;
    if(load===pending && scope===folder) token=id;
  };
}
