// The same WAV, sidecar and index consumed by scripts/loops.py. The index is
// the commit point. Never replace an unreadable catalog with an empty one.
import { personalIndex, personalRef, melodicCategory } from './libreria-locale.js';

const indexName = personalIndex.split('/').pop();
const schema = 'roccia.library/1';
const manifestName = file => file.replace(/\.wav$/, '.roccia.json');
const conflict = () => new Error('La libreria è stata modificata altrove. Riprova.');
let queue = Promise.resolve();

function serialize(fn) {
  if (globalThis.navigator?.locks) return navigator.locks.request('roccia:library', fn);
  const job = queue.then(fn);
  queue = job.catch(() => {});
  return job;
}

async function find(dir, name) {
  try { return await dir.getFileHandle(name); }
  catch (err) {
    if (err.name !== 'NotFoundError') throw err;
    return null;
  }
}

async function read(dir, name) {
  const handle = await find(dir, name);
  return handle ? (await handle.getFile()).text() : null;
}

function object(raw, expected) {
  let doc;
  try { doc = JSON.parse(raw); } catch { /* fail closed */ }
  if (doc?.schema !== expected) throw new Error('Indice o scheda del suono illeggibile. Nessun dato sostituito.');
  return doc;
}

async function write(handle, data, check) {
  const stream = await handle.createWritable({ mode: 'exclusive' });
  try {
    await stream.write(data);
    if (check) await check();
    await stream.close();
  } catch (error) {
    try { await stream.abort(); } catch { /* already closed */ }
    throw error;
  }
}

async function part(dir, ref) {
  if (!personalRef.test(ref)) throw new Error('Scegli un suono personale.');
  const name = manifestName(ref.split('/').pop());
  const raw = await read(dir, name);
  const doc = object(raw, 'roccia.part/1');
  if (!doc.params || !Array.isArray(doc.sources) || !doc.sources.length) throw new Error('Scheda del suono incompleta.');
  return { name, raw, doc };
}

function checkCategory(value) {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,47}$/.test(value)) throw new Error('Categoria non valida.');
}

function tuning(row, category, override) {
  const detected_midi = Object.hasOwn(row,'detected_midi') ? row.detected_midi : row.root_midi ?? null;
  const pitch_choice = override === undefined ? row.pitch_choice ?? 'auto' : override;
  const valid = (n, fractional = false) => (fractional ? Number.isFinite(n) : Number.isInteger(n)) && n >= 0 && n <= 127;
  if ((detected_midi !== null && !valid(detected_midi, row.generated === true)) ||
      (pitch_choice !== 'auto' && pitch_choice !== 'fixed' && !valid(pitch_choice))) {
    throw new Error('Nota di base non valida.');
  }
  const pitch = pitch_choice === 'auto' ? detected_midi : pitch_choice === 'fixed' ? null : pitch_choice;
  return { detected_midi, pitch_choice, root_midi: melodicCategory(category) ? pitch : null };
}

async function add(dir, rows, sample, slugify, rollback) {
  const { wav, category, root_midi = null, adaptedFrom, licence } = sample;
  checkCategory(category);
  const name = String(sample.name || '').trim().slice(0, 160);
  if (!name || (root_midi != null && (!Number.isInteger(root_midi) || root_midi < 0 || root_midi > 127))) {
    throw new Error('Controlla il nome e la nota di base.');
  }
  // Accept only the output of encodeWav(…, 48000, 24).
  const v = wav instanceof ArrayBuffer && wav.byteLength > 44 && new DataView(wav);
  const channels = v && v.getUint16(22, true);
  const duration = (wav?.byteLength - 44) / (48000 * 3 * channels);
  if (!v || v.getUint32(0) !== 0x52494646 || v.getUint32(8) !== 0x57415645 || v.getUint16(20, true) !== 1 ||
      ![1, 2].includes(channels) || v.getUint32(24, true) !== 48000 || v.getUint16(34, true) !== 24 ||
      v.getUint32(40, true) !== wav.byteLength - 44 || duration > 60 || (wav.byteLength - 44) % (3 * channels)) {
    throw new Error('Serve un campione WAV 24 bit a 48 kHz, massimo 60 secondi.');
  }
  const originalName = String(sample.originalName || name).split(/[\\/]/).pop().slice(0, 255);
  const params = { name, category, ...tuning(sample,category), originalName, upload: true, peaks: Array.from(sample.peaks || []).slice(0, 128) };
  if (['octave','conflict'].includes(sample.pitch_hint)) params.pitch_hint = sample.pitch_hint;
  if (Array.isArray(sample.bands) && sample.bands.length === 7 && sample.bands.every(Number.isFinite)) {
    params.bands = sample.bands.map(v => Math.max(-60,Math.min(0,v)));
  }
  for (const axis of ['x', 'y']) params[axis] = Number.isFinite(sample[axis]) ? Math.max(.1, Math.min(.9, sample[axis])) : .5;
  let sources, rights;
  if (adaptedFrom) {
    const source = rows.find(row => row.ref === adaptedFrom);
    if (!source || !['free', 'attribution', 'share-alike'].includes(source.music_use)) throw new Error('Fonte non disponibile.');
    sources = (await part(dir, adaptedFrom)).doc.sources;
    params.adaptedFrom = adaptedFrom;
    // The adaptation changes colour, not pitch. Respect an intentional
    // correction on the parent while keeping the copy independently editable.
    if (source.pitch_choice != null && source.pitch_choice !== 'auto') {
      Object.assign(params,tuning(params,category,source.pitch_choice));
    }
    rights = { licence: source.licence, credit: source.credit, music_use: source.music_use };
  } else {
    if (!['user-declared:ours', 'user-declared:own-recording', 'CC0-1.0'].includes(licence)) throw new Error('Indica la provenienza del suono.');
    rights = { licence, credit: '', music_use: 'free' };
    sources = [{ id: 'upload:' + originalName, ...rights, redistributable: false }];
  }
  const base = slugify(name).slice(0, 72);
  let file = base + '.wav';
  for (let n = 2; rows.some(row => row.file === 'suoni-miei/loops/' + file) || await find(dir, file) || await find(dir, manifestName(file)); n++) {
    file = base + '-' + n + '.wav';
  }
  const path = 'suoni-miei/loops/' + file;
  const row = { ...params, ...rights, redistributable: false, ref: '../../' + path, file: path, role: category,
    kind: 'oneshot', description: name, duration_s: Number(duration.toFixed(6)) };
  const man = { schema: 'roccia.part/1', generator: 'loops-browser', params, sources };
  // Publish metadata first so a CLI scan never sees a completed sample without its sources.
  for (const [filename, body] of [[manifestName(file), JSON.stringify(man, null, 1)], [file, wav]]) {
    if (await find(dir, filename)) throw conflict();
    const handle = await dir.getFileHandle(filename, { create: true });
    if ((await handle.getFile()).size) throw conflict();
    rollback.push(() => dir.removeEntry(filename));
    await write(handle, body);
  }
  rows.unshift(row);
  return row;
}

async function editMetadata(dir, rows, ref, rollback, change) {
  const row = rows.find(item => item.ref === ref);
  if (!row) throw new Error('Suono non presente nella libreria.');
  const { name, raw, doc } = await part(dir, ref);
  const patch = change(row, doc.params);
  Object.assign(doc.params,patch);
  const data = JSON.stringify(doc, null, 1);
  const handle = await dir.getFileHandle(name);
  await write(handle, data, async () => { if (await read(dir, name) !== raw) throw conflict(); });
  rollback.push(async () => { if (await read(dir, name) === data) await write(handle, raw); });
  Object.assign(row,patch);
  if (!row.generated && patch.category) row.role = patch.category;
  return row;
}

function reclassify(dir, rows, ref, category, rollback, pitch) {
  return editMetadata(dir, rows, ref, rollback, row => {
    category ??= row.category;
    checkCategory(category);
    const patch = {category, ...tuning(row,category,pitch)};
    // Changing the root keeps a designed sound's finer role, e.g. pad / freeze.
    if (row.generated && category !== row.category) patch.role = patch.subcategory = category;
    return patch;
  });
}

function rename(dir, rows, ref, rollback, value, previous) {
  return editMetadata(dir, rows, ref, rollback, (row, params) => {
    if (row.name !== previous || params.name !== previous) throw conflict();
    const originalLabel = params.originalLabel || row.name;
    const name = value.trim() || originalLabel;
    if (!name || name.length > 160) throw new Error('Scegli un nome di massimo 160 caratteri.');
    const patch = { name, originalLabel };
    if (!row.description || row.description === row.name) patch.description = name;
    return patch;
  });
}

async function update(root, change) {
  const mine = await root.getDirectoryHandle('suoni-miei', { create: true });
  const dir = await mine.getDirectoryHandle('loops', { create: true });
  const raw = await read(dir, indexName);
  const doc = raw === null ? { schema, suoni: [] } : object(raw, schema);
  if (!Array.isArray(doc.suoni)) throw new Error('Indice dei suoni non valido.');
  const rollback = [];
  const handle = await dir.getFileHandle(indexName, { create: true });
  // Web Locks serialize same-origin tabs. The exclusive writer also covers
  // a standalone tab editing alongside localhost. Check external CLI writes.
  let stream, row;
  const unchanged = async () => {
    if (await read(dir, indexName) !== (raw ?? '')) throw conflict();
  };
  try {
    stream = await handle.createWritable({ mode: 'exclusive' });
    await unchanged();
    row = await change(dir, doc.suoni, rollback);
    await stream.write(JSON.stringify(doc, null, 1));
    await unchanged();
    await stream.close();
    return row;
  } catch (err) {
    try { await stream?.abort(); } catch { /* already closed */ }
    // A concurrent CLI rebuild might already have picked up these files.
    // In that case the new row is live and rollback would orphan a reference.
    const current = await read(dir, indexName);
    if (row && current !== raw) {
      let published;
      try { published = JSON.parse(current)?.suoni?.find(s => s.ref === row.ref); } catch { /* unreadable */ }
      if (published?.file === row.file && published.name === row.name && published.category === row.category &&
          published.root_midi === row.root_midi && published.pitch_choice === row.pitch_choice) return published;
    }
    for (const undo of rollback.reverse()) {
      try { await undo(); } catch { /* keep reporting the original failure */ }
    }
    if (raw === null && current === '' && err.name !== 'NoModificationAllowedError') await dir.removeEntry(indexName);
    throw err;
  }
}

export function importMethods(ready, directory, refresh, slugify) {
  const publish = async change => {
    const root = await directory();
    return serialize(async () => {
      const row = await update(root, change);
      // A failure to redraw must not encourage a duplicate import. The periodic
      // catalog check will retry the read without rewriting any files.
      try { await refresh(); } catch { /* saved */ }
      return row;
    });
  };
  return {
    canImport: ready,
    async prepareImport() { await directory(); },
    importSound: sample => publish((dir, rows, rollback) => add(dir, rows, sample, slugify, rollback)),
    renameSound: (ref, value, previous) => publish((dir, rows, rollback) => rename(dir, rows, ref, rollback, value, previous)),
    tuneSound: (ref, pitch) => publish((dir, rows, rollback) => reclassify(dir, rows, ref, null, rollback, pitch)),
    recategorizeSound: (ref, category) => publish((dir, rows, rollback) => reclassify(dir, rows, ref, category, rollback)),
  };
}
