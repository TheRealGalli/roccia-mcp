// Optional project score in compose/notes.mid. Only named, unambiguous,
// song-relative parts in 4/4 are useful here. Never read or analyse the WAV.
const key = name => name.trim().normalize('NFC').toLowerCase();
function check(ok) {
  if (!ok) throw new Error('Partitura MIDI non compatibile');
}

export function readScore(buffer) {
  const b = new Uint8Array(buffer);
  check(b.length >= 14 && b.length <= 2 * 1024 * 1024);
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const decoder = new TextDecoder();
  let i = 0, end = b.length, count = 0;
  function byte() {
    check(i < end);
    return b[i++];
  }
  function variable() {
    let n = 0;
    for (let k = 0; k < 4; k++) {
      const x = byte();
      n = n * 128 + (x & 127);
      if (x < 128) return n;
    }
    check(false);
  }
  function chunk(type) {
    check(i + 8 <= b.length && decoder.decode(b.subarray(i,i+4)) === type);
    end = i + 8 + view.getUint32(i+4);
    check(end <= b.length);
    i += 8;
  }
  chunk('MThd');
  check(end >= 14);
  const format = view.getUint16(8), tracks = view.getUint16(10), ppq = view.getUint16(12);
  check((format === 1 || (format === 0 && tracks === 1)) && tracks <= 256 && ppq > 0 && ppq < 32768);
  i = end;
  const score = new Map();
  for (let t = 0; t < tracks; t++) {
    chunk('MTrk');
    let tick = 0, running = 0, name = '', ambiguous = false;
    const notes = [], held = new Map();
    while (i < end) {
      tick += variable();
      if (b[i] >= 128) running = byte();
      check(running >= 128);
      if (running >= 240) {
        check([240,247,255].includes(running));
        const type = running === 255 ? byte() : -1;
        running = 0;
        const length = variable();
        check(i + length <= end);
        if (type === 3 && length <= 256) name = key(decoder.decode(b.subarray(i,i+length)));
        if (type === 88) check(length === 4 && b[i] === 4 && b[i+1] === 2);
        i += length;
        if (type === 47) break;
        continue;
      }
      const cmd = running >> 4;
      const note = byte(), velocity = cmd === 12 || cmd === 13 ? 0 : byte();
      check(note < 128 && velocity < 128);
      if (cmd !== 8 && cmd !== 9) continue;
      const id = (running & 15) * 128 + note;
      if (cmd === 9 && velocity > 0) {
        check(++count <= 65536);
        if (held.has(id)) ambiguous = true;
        const event = { start: tick, note, velocity, stop: null };
        held.set(id, event);
        notes.push(event);
      } else if (held.has(id)) {
        held.get(id).stop = tick;
        held.delete(id);
      }
    }
    i = end;
    if (!name || !notes.length) continue;
    if (held.size || ambiguous || score.has(name)) score.set(name,null);
    else score.set(name, { notes, ppq });
  }
  return score;
}

// A generated score is named by arrangement track ID. Legacy manual scores
// can have a different naming scheme, so keep both namespaces separate.
export function combineScores(manual, version) {
  function parse(bytes) {
    try { return bytes ? readScore(bytes) : null; } catch { return null; }
  }
  const project = parse(manual), saved = parse(version);
  if (!saved) return project;
  const score = project || new Map();
  score.version = saved;
  return score;
}

export async function projectScore(api, project, model) {
  if (!api?.readFile || !project) return null;
  const file = model?.arr?.meta?.roccia_score?.file;
  const load = async path => {
    try { return await api.readFile(path, project); } catch { return null; }
  };
  const [manual, version] = await Promise.all([
    load('compose/notes.mid'),
    typeof file === 'string' && /^compose\/notes-v[1-9]\d*\.mid$/.test(file) ? load(file) : null,
  ]);
  return combineScores(manual, version);
}

export function scoreEvents(score, track, model, from, to) {
  if (track?.kind !== 'stem' || !track.ref) return [];
  const live = model?.arr?.meta?.roccia_live?.stem_notes?.[track.id];
  if (Array.isArray(live)) {
    const events = [];
    for (const row of live) {
      if (!Array.isArray(row) || !row.every(Number.isFinite)) continue;
      const [t,note,max_s,vel] = row, pos = t / model.barS, bar = Math.floor(pos);
      if (pos >= from && pos < to && vel > 0 && max_s > 0)
        events.push({bar, step:(pos - bar) * 16, t, vel:Math.min(1,vel), note, max_s});
    }
    return events;
  }
  if (!score) return [];
  const stem = key(track.ref.split('/').pop().replace(/\.[^.]+$/, ''));
  // The composer renders e.g. Lead into lead_h1.wav, lead_h2.wav and
  // their distorted doubles. The MIDI covers the whole song, not the clip.
  const exact = model?.arr?.meta?.roccia_score?.stems?.[track.id] === track.ref;
  const id = key(track.id || '');
  const part = exact && score.version?.has(id) ? score.version.get(id)
    : score.has(stem) ? score.get(stem) : score.get(stem.replace(/_h\d+d?$/, ''));
  if (!part) return [];
  const events = [];
  for (const {start, stop, note, velocity} of part.notes) {
    const pos = start / (4 * part.ppq);
    if (pos < from || pos >= to || stop <= start) continue;
    const loop = track.loops.find(l => l.bar <= pos && pos < l.toBar && l.gain > 0);
    if (!loop) continue;
    const bar = Math.floor(pos);
    const length = Math.min((stop - start) / (4 * part.ppq), loop.toBar - pos);
    events.push({bar, step:(pos - bar) * 16, t:pos * model.barS, vel:velocity / 127,
      note, max_s:length * model.barS});
  }
  return events;
}
