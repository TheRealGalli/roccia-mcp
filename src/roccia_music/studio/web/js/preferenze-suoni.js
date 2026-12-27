// Device-only, explicit picks. Nothing here changes the catalogue, score,
// recommendation weights, project, undo stack, MCP context or audio files.
const sessions=new WeakMap();
const RECENT=24;
const PREFIX='roccia.suoni.v1.';
const validRef=ref=>typeof ref==='string' && ref.length>0 && ref.length<=4096;
const validKey=id=>typeof id==='string' && /^[a-zA-Z0-9._-]{1,128}$/.test(id);
const demoOf=store=>store?.services?.api?.demo || store?.state?.demo;

// Opaque, workspace-specific lookup labels. This is a synchronous index,
// not encryption. It keeps filenames and user paths out of Web Storage.
function label(ref,namespace) {
  let a=2166136261,b=5381;
  for (const text of [namespace,ref]) for (let i=0;i<text.length;i++) {
    const n=text.charCodeAt(i);
    a=Math.imul(a^n,16777619);
    b=Math.imul(b,33)^n;
  }
  return (a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0');
}

function allowed(folder) {
  return folder?.esiste!==false && folder?.configurata!==false &&
    (!folder?.permesso || folder.permesso==='granted');
}

function readList(data) {
  if (!Array.isArray(data)) return [];
  return [...new Set(data.filter(x=>typeof x==='string' && /^[0-9a-f]{16}$/.test(x)))];
}

function create(store,api,workspace,folder,demo) {
  const authorized=allowed(folder);
  const valid=()=>{
    const current=store?.state?.folder;
    return authorized && store?.services?.api===api && api?.soundWorkspace===workspace &&
      demoOf(store)===demo && allowed(current) && (!folder || !!current) &&
      (validKey(workspace) ? current?.path===folder?.path : current===folder);
  };
  const active=()=>valid() && sessions.get(store)===session;
  const name=PREFIX+(validKey(workspace) ? workspace : '');
  const index=new Map();
  function token(ref) {
    if (!index.has(ref)) index.set(ref,label(ref,name));
    return index.get(ref);
  }

  let storage=null, favorites=new Set(), recent=[], previous;
  if (api && !demo && validKey(workspace) && valid()) {
    try { storage=globalThis.window?.localStorage ?? null; } catch { /* private browser */ }
  }

  // Read before editing to preserve sequential changes from other tabs.
  // Never touch storage during the per-point paint loop.
  function refresh() {
    if (!storage || !active()) return;
    let raw;
    try { raw=storage.getItem(name); } catch { storage=null; return; }
    if (raw===previous) return;
    previous=raw;
    let data;
    try { data=JSON.parse(raw || '{}'); } catch { data={}; }
    favorites=new Set(readList(data?.favorites));
    recent=readList(data?.recent).slice(0,RECENT);
  }

  function save() {
    if (!storage) return;
    try {
      previous=favorites.size || recent.length ? JSON.stringify({favorites:[...favorites],recent}) : null;
      if (previous===null) storage.removeItem(name);
      else storage.setItem(name,previous);
    } catch { storage=null; } // retain the new choice for this page
  }

  const prefs=Object.freeze({
    get persistent() { return active() && !!storage; },
    favorite(ref) {
      return favorites.size>0 && active() && validRef(ref) && favorites.has(token(ref));
    },
    toggle(ref,desired) {
      if (!active() || !validRef(ref)) return false;
      refresh();
      const id=token(ref);
      const next=desired===undefined ? !favorites.has(id) : !!desired;
      if (next!==favorites.has(id)) {
        if (next) favorites.add(id);
        else favorites.delete(id);
        save();
      }
      return next;
    },
    // The first item of a batch is the primary pick. Auditioning is not a pick.
    remember(refs) {
      if (!active()) return;
      const keys=(Array.isArray(refs) ? refs : [refs]).filter(validRef).map(token);
      if (!keys.length) return;
      refresh();
      recent=[...new Set([...keys,...recent])].slice(0,RECENT);
      save();
    },
    refs(kind,refs) {
      if (!active() || !refs || !['favorites','recent'].includes(kind)) return [];
      refresh();
      const ids=kind==='favorites' ? [...favorites].reverse() : recent;
      if (!ids.length) return [];
      const available=new Map();
      const wanted=new Set(ids);
      for (const ref of refs) {
        if (!validRef(ref)) continue;
        const id=token(ref);
        if (wanted.has(id)) available.set(id,ref);
        if (available.size===wanted.size) break;
      }
      return ids.map(id=>available.get(id)).filter(Boolean);
    },
    clearRecent() {
      if (!active()) return;
      refresh();
      recent=[];
      save();
    },
    clear() {
      if (!active()) return;
      favorites.clear();
      recent=[];
      save();
    },
  });
  const session={prefs,valid,refresh};
  return session;
}

// Ask for the current session on view entry. Stale view callbacks are inert,
// even when two directories have the same name or reuse a relative ref.
export function soundPreferences(store={}) {
  let session=sessions.get(store);
  if (!session?.valid()) {
    const api=store?.services?.api;
    session=create(store,api,api?.soundWorkspace,store?.state?.folder,demoOf(store));
    sessions.set(store,session);
  }
  session.refresh();
  return session.prefs;
}
