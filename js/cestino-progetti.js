// Project trash lives outside the project scanner. A manual restore is simply
// moving the returned directory back under progetti, keeping its entire tree.
const changed = 'Il progetto è cambiato. Aggiorna l’elenco e riprova.';
const unsafe = 'La cartella non è un progetto locale di Roccia MCP.';
const busy = 'Attendi la fine del lavoro sul progetto e riprova.';
const check = (ok, message = changed) => { if (!ok) throw Error(message); };

async function inside(root, handle, path) {
  // File System Access only exposes handles the browser allows us to see.
  // Never follow arbitrary paths from the project manifest.
  const parts = await root.resolve(handle);
  check(parts && parts.join('/') === path && !parts.some(n => !n || n === '..' || /[\\/]/.test(n)), unsafe);
}

async function snapshot(root, project, summary) {
  const tree = new Map();
  let modified = 0, versions = 0;
  async function visit(dir, prefix) {
    for await (const [name, handle] of dir.entries()) {
      const path = prefix + name;
      check(handle.name === name && !/[\\/]/.test(name) && !tree.has(path), unsafe);
      check(path.split('/').length <= 64, unsafe);
      check(!prefix || name.toLowerCase() !== 'project.json', 'Questa cartella contiene un altro progetto.');
      check(path.toLowerCase() !== 'arrangements/live.json' && name !== '.studio-render' && !name.endsWith('.crswap'), busy);
      await inside(root, handle, summary.p + '/' + path);
      if (handle.kind === 'directory') {
        tree.set(path, {handle, parent:dir});
        await visit(handle, path + '/');
      } else {
        check(handle.kind === 'file', unsafe);
        const file = await handle.getFile();
        tree.set(path, {handle, parent:dir, file});
        if (prefix === 'arrangements/' && !name.startsWith('.') && /\.json$/i.test(name)) {
          versions++;
          modified = Math.max(modified, file.lastModified);
        }
      }
    }
  }
  await visit(project, '');
  const manifest = tree.get('project.json')?.file;
  check(manifest, unsafe);
  const doc = JSON.parse(await manifest.text());
  check(doc?.schema === 'roccia.project/1' && typeof doc.title === 'string' && doc.title.trim(), unsafe);
  check(doc.title === summary.titolo && (doc.created ?? null) === summary.creato &&
    versions === summary.versioni && (modified || manifest.lastModified) / 1000 === summary.modificato);
  return tree;
}

async function sameFile(a, b) {
  check(a.size === b.size);
  // Bound memory independently of the size of the recordings and masters.
  const chunk = 2 ** 22;
  for (let from = 0; from < a.size; from += chunk) {
    const [left, right] = await Promise.all([a,b].map(f => f.slice(from, from + chunk).arrayBuffer()));
    const x = new Uint8Array(left), y = new Uint8Array(right);
    check(x.length === y.length && x.length === Math.min(chunk, a.size - from));
    for (let i=0; i<x.length; i++) if (x[i] !== y[i]) throw Error('Copia non riuscita. Il progetto è rimasto al suo posto.');
  }
}

async function copyFile(file, target) {
  const writer = await target.createWritable({mode:'exclusive'});
  try {
    await writer.write(file);
    await writer.close();
  } catch (error) {
    try { await writer.abort(); } catch { /* already closed */ }
    throw error;
  }
}

// Directory.move is not available on most local disks. Never use recursive
// deletion: an unlisted entry, or one created during cleanup, must survive.
async function copyToTrash(root, projects, project, summary, tree, trash, name, path) {
  const dest = await trash.getDirectoryHandle(name, {create:true});
  await inside(root, dest, path);
  for await (const _ of dest.keys()) throw Error('Destinazione già occupata.');
  const copies = new Map([[project,dest]]);
  for (const {handle,parent,file} of tree.values()) {
    const dir = copies.get(parent);
    if (file) {
      const target = await dir.getFileHandle(handle.name, {create:true});
      await copyFile(file, target);
      copies.set(handle, target);
    } else copies.set(handle, await dir.getDirectoryHandle(handle.name, {create:true}));
  }

  // Verify the whole backup before touching a single original, and rescan
  // both the project identity and its contents after the slow copy.
  const current = await snapshot(root, project, summary);
  const verified = new Map();
  check(current.size === tree.size);
  for (const [key, {handle,file}] of tree) {
    const next = current.get(key);
    check(next && await handle.isSameEntry(next.handle));
    if (file) {
      check(file.lastModified === next.file.lastModified && file.size === next.file.size);
      const copy = await copies.get(handle).getFile();
      await sameFile(next.file, copy);
      verified.set(handle, copy);
    }
  }
  check(await project.isSameEntry(await projects.getDirectoryHandle(project.name)));
  check(await dest.isSameEntry(await trash.getDirectoryHandle(name)));

  // Children before parents, manifest last. Cleanup can fail e.g. if another
  // application locks a file. On failure put removed entries back, never
  // replacing a concurrent addition, and keep the verified backup as well.
  const removed = [];
  try {
    const order = [...tree.keys()].reverse().filter(k => k !== 'project.json');
    for (const key of [...order, 'project.json']) {
      const item = tree.get(key), {handle,parent,file} = item;
      if (file) {
        const [f, backup] = await Promise.all([handle.getFile(), copies.get(handle).getFile()]);
        check(f.size === file.size && f.lastModified === file.lastModified &&
          backup.size === file.size && backup.lastModified === verified.get(handle).lastModified);
        // Small metadata files may change without a new mtime on coarse filesystems.
        if (f.size < 1024 * 1024) await sameFile(f, backup);
      }
      await parent.removeEntry(handle.name);
      removed.push(item);
    }
    await projects.removeEntry(project.name);
  } catch {
    const restored = new Map();
    for (const {handle,parent,file} of removed.reverse()) {
      const dir = restored.get(parent) ?? parent;
      try {
        if (!await project.isSameEntry(await projects.getDirectoryHandle(project.name))) break;
        if (!file) restored.set(handle, await dir.getDirectoryHandle(handle.name, {create:true}));
        else {
          try { await dir.getFileHandle(handle.name); continue; }
          catch (e) { if (e.name !== 'NotFoundError') throw e; }
          await copyFile(await copies.get(handle).getFile(), await dir.getFileHandle(handle.name, {create:true}));
        }
      } catch { /* the complete backup stays in the trash */ }
    }
    throw Error('Spostamento interrotto. Copia completa in ' + path);
  }
}

async function move(root, summary, slug) {
  if (root.queryPermission && await root.queryPermission({mode:'readwrite'}) !== 'granted')
    throw new DOMException('Riapri la cartella e consenti le modifiche.', 'NotAllowedError');
  const projects = await root.getDirectoryHandle('progetti');
  await inside(root, projects, 'progetti');
  const project = await projects.getDirectoryHandle(slug);
  await inside(root, project, summary.p);
  const tree = await snapshot(root, project, summary);
  const studio = await root.getDirectoryHandle('.studio', {create:true});
  await inside(root, studio, '.studio');
  const trash = await studio.getDirectoryHandle('cestino-progetti', {create:true});
  await inside(root, trash, '.studio/cestino-progetti');
  const name = Array.from(slug).slice(0,48).join('') + '-' + crypto.randomUUID();
  const cestino = '.studio/cestino-progetti/' + name;
  // Some Chrome builds expose move() even for disk directories where the
  // operation fails. Use ordinary permission-checked file writes throughout.
  await copyToTrash(root, projects, project, summary, tree, trash, name, cestino);
  return {cestino};
}

export async function trashProject(root, summary) {
  summary = {...summary};
  const slug = /^progetti\/([^ .\\/\x00-\x1f][^\\/\x00-\x1f]*)$/u.exec(summary?.p)?.[1];
  check(slug && !/[:]|[ .]$/.test(slug) && summary.schema === 'roccia.project/1', unsafe);
  check(!summary.live, busy);
  const locks = globalThis.navigator?.locks;
  const run = () => move(root, summary, slug);
  return locks ? locks.request('roccia:trash:'+summary.p, run) : run();
}

// In the folder UI archive in place. A tiny Studio record is the only write,
// so links from Vision, original takes and every revision keep their paths.
const archiveSchema = 'roccia.studio.archive/1';
const archivePath = '.studio/archivio-progetti';
function matches(doc, row) {
  return doc?.schema === archiveSchema && doc.project === row.p && doc.created === row.creato &&
    typeof doc.archived === 'boolean' && (row.creato != null || doc.title === row.titolo);
}

export async function archiveIndex(root) {
  const index = new Map();
  let dir;
  try { dir = await (await root.getDirectoryHandle('.studio')).getDirectoryHandle('archivio-progetti'); }
  catch (e) { if (!['NotFoundError','TypeMismatchError'].includes(e.name)) throw e; }
  if (dir) {
    for await (const [name, handle] of dir.entries()) {
      if (handle.kind !== 'file' || !name.endsWith('.json')) continue;
      try {
        const file = await handle.getFile();
        if (file.size > 4096) continue;
        const doc = JSON.parse(await file.text());
        if (doc?.archived === true) index.set('progetti/' + name.slice(0,-5),doc);
      } catch (e) { if (!(e instanceof SyntaxError) && e.name !== 'NotFoundError') throw e; }
    }
  }
  return row => row.schema === 'roccia.project/1' && matches(index.get(row.p),row);
}

// Call under editHistory's project lock. Never overwrite unrelated metadata.
export async function markArchived(root, row, archived) {
  const slug = /^progetti\/([^ .\\/\x00-\x1f][^\\/\x00-\x1f]*)$/u.exec(row?.p)?.[1];
  check(slug && !/[:]|[ .]$/.test(slug) && row.schema === 'roccia.project/1', unsafe);
  check(typeof archived === 'boolean' && (!archived || !row.live), busy);
  const projects = await root.getDirectoryHandle('progetti');
  const project = await projects.getDirectoryHandle(slug);
  await inside(root,project,row.p);
  const manifest = await project.getFileHandle('project.json');
  const doc = JSON.parse(await (await manifest.getFile()).text());
  check(doc?.schema === row.schema && (doc.created ?? null) === row.creato && doc.title === row.titolo);
  const studio = await root.getDirectoryHandle('.studio',{create:true});
  await inside(root,studio,'.studio');
  const dir = await studio.getDirectoryHandle('archivio-progetti',{create:true});
  await inside(root,dir,archivePath);
  const record = JSON.stringify({schema:archiveSchema,project:row.p,created:row.creato,title:row.titolo,archived});
  check(new Blob([record]).size <= 4096);
  let file, fresh = false;
  try { file = await dir.getFileHandle(slug+'.json'); }
  catch (error) {
    if (!archived || error.name !== 'NotFoundError') throw error;
    file = await dir.getFileHandle(slug+'.json',{create:true});
    fresh = true;
  }
  await inside(root,file,archivePath+'/'+slug+'.json');
  const writer = await file.createWritable({mode:'exclusive'});
  try {
    const current = await file.getFile();
    check(current.size <= 4096);
    if (current.size) {
      const prior = JSON.parse(await current.text());
      check(matches(prior,row) && prior.archived !== archived);
    } else check(fresh);
    await writer.write(record);
    await writer.close();
  } catch (e) {
    try { await writer.abort(); } catch { /* closed */ }
    throw e;
  }
  return {archived};
}
