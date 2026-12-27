import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import * as T from '../../../src/roccia_music/studio/web/js/idea-testo.js';
import { createIdeaRecorder, encodeIdea, takeSamples } from '../../../src/roccia_music/studio/web/js/idea-rec.js';
import { RawRecording, encodeWav } from '../../../src/roccia_music/studio/web/js/wav.js';
import { folderApi, serverApi, takeIdea } from '../../../src/roccia_music/studio/web/js/api.js';

const genres = new URL('../../../skill/roccia-music/references/genres/', import.meta.url);

test('every style offered by hand has a template in the engine, and none is missing', () => {
  const ids = readdirSync(genres).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(new URL(f, genres))).id);
  assert.deepEqual(T.STYLES.map(([id]) => id).sort(), ids.sort());
});

test('the drawing fills from the left and doubles, up to five minutes', () => {
  assert.deepEqual([0, 15, 16, 61, 290, 300].map(T.visibleSpan), [15, 15, 30, 120, 300, 300]);
  const peaks = new Float32Array(500);
  peaks[499] = .8;
  peaks[0] = .5;
  const row = T.columns(peaks, 500, .02, 20, 100);
  assert.ok(Math.abs(row[0] - .5) < 1e-6);
  assert.ok(Math.abs(row[49] - .8) < 1e-6, 'a single loud moment is never skipped');
  assert.equal(Math.max(...row.subarray(50)), 0);
  assert.equal(T.clock(61.9), '1:01');
});

test('tempo: half, double and tapping stay in the range of the engine', () => {
  assert.equal(T.scaleTempo(92, 2), 184);
  assert.equal(T.scaleTempo(92.5, .5), 46.3);
  assert.equal(T.scaleTempo(62, .5), 62);
  assert.equal(T.scaleTempo(150, 2), 150);
  const tap = T.tapTempo();
  assert.equal(tap(0), null);
  assert.equal(tap(500), null);
  assert.equal(tap(1000), 120);
  assert.equal(tap(1510), 120, 'one late tap does not move it');
  assert.equal(tap(9000), null, 'a pause starts again');
});

test('the report becomes keys, styles, a drum grid and notes placed on the recording', () => {
  const report = {
    segments: [{ id: 1, kind: 'speech', start_s: 0, end_s: 1 }, { id: 2, kind: 'melody', start_s: 2, end_s: 4 }],
    quality: { snr_db: 30 }, tempo: { bpm: 120, confidence: .8, beat1_s: 1 }, key: { key: 'D dorian', alternatives: ['A minor'] },
    melodies: [{ segment: 2, role: 'bass', start_beat: 2, notes: [[0, 45, 1, .8], [1, 45, 1, .8], [2, 48, 9, .8]] }],
    drums: [{ bars: 1, pattern16: { kick: ['x...............'] } }, { bars: 2, pattern16: { hat: ['x.x.', 'g...'], kick: ['x...', '....'], clap: ['....', '....'] } }],
  };
  assert.deepEqual(T.keyChoices(report).first, [['D dorian', 'RE DORICO'], ['A minor', 'La minore']]);
  assert.equal(T.keyChoices(report).rest.length, 23);
  assert.deepEqual(T.drumGrid(report).rows.map((r) => r.id), ['kick', 'hat']);
  assert.equal(T.drumGrid({ drums: [] }), null);
  assert.deepEqual(T.noteMarks(report), [{ from: 2, to: 2.5, midi: 45 }, { from: 2.5, to: 3, midi: 45 }, { from: 3, to: 4, midi: 48 }]);
  assert.deepEqual(T.melodyLines(report), [{ segment: 2, role: 'bass', notes: 'La Do' }]);
  assert.deepEqual([T.roleName('bass'), T.roleName(null)], ['basso', 'melodia']);
  const { first, rest } = T.styleChoices({ candidates: [{ genre: 'g-funk', name: 'West Coast G-funk' }, { genre: 'g-funk' }, { genre: 'nuovo', name: 'Nuovo' }] });
  assert.deepEqual(first, [['g-funk', 'G-funk'], ['nuovo', 'Nuovo']]);
  assert.equal(rest.length, T.STYLES.length - 1);
  assert.deepEqual(T.styleChoices({ candidates: [{ genre: 'lofi-hip-hop', score: .05 }] }).first, [], 'silence suggests no style');
  assert.equal(T.doubt(report), null);
  assert.match(T.doubt({ ...report, tempo: { bpm: null } }), /tempo/);
  assert.match(T.doubt({ segments: [] }), /microfono/);
  // An empty report must not break the page.
  assert.deepEqual([T.noteMarks({}), T.melodyLines({}), T.drumGrid({}), T.styleChoices(null).first], [[], [], null, []]);
});

test('the text for the chat names the project, the idea and only what was confirmed', () => {
  const base = { folder: 'Roccia MCP', p: 'progetti/notte', title: 'Notte', n: 2, seconds: 21 };
  const text = T.chatRequest(base);
  assert.match(text, /“Notte” \(progetti\/notte\).*l’idea 2, 0:21: references\/idea-2\.wav/);
  assert.match(text, /voice_idea, action="listen" e idea=2/);
  assert.doesNotMatch(text, /confermato|!/);
  assert.match(T.chatRequest({ ...base, bpm: 92.5, key: 'A minor', style: 'boom-bap' }), /Ho già confermato: 92,5 BPM, LA MIN, Boom bap\./);
  const tracks = [['kick', 'From your voice: kick'], ['bass', 'From your voice: bass'], ['hat', 'Added: closed hat'], ['crash', 'Added: soft cymbal'], ['x', undefined]];
  assert.equal(T.draftNote({ tracks: tracks.map(([id, description]) => ({ id, description })) }), 'Dalla tua voce: cassa, basso · Aggiunti: hi-hat, piatto');
  assert.equal(T.draftNote(null), '');
});

test('closing before audio unlock never opens a microphone afterwards', async () => {
  let asked = 0;
  let unlock;
  const recorder = createIdeaRecorder({ unlock: () => new Promise(resolve => { unlock = resolve; }) },
    { getUserMedia() { asked++; } });
  const result = recorder.start();
  recorder.cancel();
  unlock();
  assert.equal(await result, false);
  assert.equal(asked, 0);
  assert.equal(recorder.active, false);
});

test('the take is one exact mono channel and a 48 kHz file', async () => {
  const raw = new RawRecording({ maxChannels: 1 });
  raw.push(100, [new Float32Array(70000).fill(.25)]);
  raw.push(70100, [new Float32Array(70000).fill(.5)]);
  const take = takeSamples(raw, 1100, 138000);
  assert.deepEqual([take.length, take[0], take[68999], take[69000], take.at(-1)], [138000, .25, .25, .5, .5]);
  const v = new DataView(await encodeIdea(take, 48000));
  assert.deepEqual([v.getUint16(22, true), v.getUint32(24, true), v.getUint16(34, true), v.byteLength], [1, 48000, 24, 44 + 138000 * 3]);
});

test('the link to the recorder is read once and only accepts a project path', (t) => {
  const old = { window: globalThis.window, location: globalThis.location, history: globalThis.history };
  t.after(() => Object.assign(globalThis, old));
  let shown;
  globalThis.window = {};
  globalThis.history = { state: null, replaceState(_s, _t, url) { shown = url; globalThis.location = { href: `http://127.0.0.1:8787${url}` }; } };
  const visit = (url) => { shown = null; globalThis.location = { href: `http://127.0.0.1:8787${url}` }; return takeIdea(); };
  assert.equal(visit('/?idea=progetti%2Fnotte&x=1'), 'progetti/notte');
  assert.equal(shown, '/?x=1');
  assert.equal(takeIdea(), null);
  assert.equal(visit('/?k=a'), null);
  assert.equal(shown, null);
  for (const bad of ['../x', '/etc', 'progetti/../..', 'progetti/.studio', '']) assert.equal(visit(`/?idea=${encodeURIComponent(bad)}`), null, bad);
});

test('server: raw upload with the click, a polled job, one lost poll is forgiven', async (t) => {
  const old = globalThis.fetch;
  t.after(() => { globalThis.fetch = old; });
  const calls = [];
  const reply = (json, status = 200) => ({ ok: status < 400, status, json: async () => json });
  let polls = 0;
  globalThis.fetch = async (url, o) => {
    calls.push([o.method, url, o.body, o.headers['Content-Type']]);
    if (url.startsWith('/api/idea?')) return reply({ n: 1, file: 'references/idea-1.wav', durata_s: 2 });
    if (url === '/api/idea/ascolta') return reply({ id: 'j-1', stato: 'in coda' });
    if (url === '/api/lavori') {
      if (++polls === 1) throw new TypeError('rete');
      return reply({ lavori: [{ id: 'j-0', stato: 'errore' }, polls === 2 ? { id: 'j-1', stato: 'in corso' } : { id: 'j-1', stato: polls < 9 ? 'fatto' : 'errore', errore: 'Non riesco', risultato: { n: 1, analisi: {}, stile: null } }] });
    }
    return reply({ versione: 'v1', bozza: {} });
  };
  const api = serverApi('k');
  await api.saveIdea('progetti/notte', new ArrayBuffer(8), { click_bpm: 92, count_in_beats: 4, first_beat_s: 0 });
  assert.equal(calls[0][3], 'audio/wav');
  assert.equal(new URL(calls[0][1], 'http://x').searchParams.get('click'), '{"click_bpm":92,"count_in_beats":4,"first_beat_s":0}');
  assert.deepEqual(await api.listenIdea('progetti/notte', 1, { bpm: 92, pause: 1 }), { n: 1, analisi: {}, stile: null });
  assert.deepEqual(JSON.parse(calls[1][2]), { p: 'progetti/notte', n: 1, bpm: 92 });
  polls = 9;
  await assert.rejects(api.listenIdea('progetti/notte', 1, { pause: 1 }), /Non riesco/);
  await api.draftIdea('progetti/notte', 1, { genere: 'boom-bap', tonalita: 'A minor' });
  assert.deepEqual(JSON.parse(calls.at(-1)[2]), { p: 'progetti/notte', n: 1, genere: 'boom-bap', tonalita: 'A minor' });
});

test('folder: numbered files that are never replaced, click beside them, a stale report is ignored', async () => {
  const files = new Map();
  let time = 1700000000000;
  const save = (key, body) => files.set(key, new File([body], key, { lastModified: time++ }));
  const dir = (prefix) => ({
    kind: 'directory',
    async *entries() {
      for (const name of files.keys()) {
        const part = name.startsWith(prefix) && name.slice(prefix.length);
        if (part && !part.includes('/')) yield [part, await this.getFileHandle(part)];
      }
    },
    async getDirectoryHandle(name) { return dir(`${prefix}${name}/`); },
    async getFileHandle(name, { create } = {}) {
      const key = prefix + name;
      if (!files.has(key) && !create) throw new DOMException('missing', 'NotFoundError');
      if (!files.has(key)) save(key, '');
      return { kind: 'file', getFile: async () => files.get(key), async createWritable() {
        let body = '';
        return { async seek() {}, async write(s) { body = s; }, async close() { save(key, body); } };
      } };
    },
  });
  const api = folderApi(dir(''));
  const wav = encodeWav([new Float32Array(24000)], 48000, 24);
  await assert.rejects(api.saveIdea('notte', wav), /progetto non trovato/);
  save('notte/project.json', '{}');
  // A report left behind by a recording removed by hand keeps its number.
  save('notte/references/idea-2.json', '{}');
  const click = { click_bpm: 92, count_in_beats: 4, first_beat_s: 0 };
  assert.deepEqual(await api.saveIdea('notte', wav, click), { n: 3, file: 'references/idea-3.wav', durata_s: .5 });
  assert.equal((await api.saveIdea('notte', wav)).n, 4);
  assert.deepEqual(JSON.parse(await files.get('notte/references/idea-3.click.json').text()), click);
  assert.equal(files.has('notte/references/idea-4.click.json'), false);
  assert.match(await files.get('.studio/registro.jsonl').text(), /"azione":"idea","progetto":"notte"/);

  const f = files.get('notte/references/idea-3.wav');
  const sidecar = (bytes) => save('notte/references/idea-3.json', JSON.stringify({ file: 'idea-3.wav', bytes, mtime_ns: f.lastModified * 1e6 + 400000,
    analisi: { schema: 'roccia.voice-idea/1' }, stile: { candidates: [] } }));
  assert.equal(await api.listenIdea('notte', 3), null);
  sidecar(f.size);
  const { idee } = await api.listIdeas('notte');
  assert.deepEqual(idee.map((i) => [i.n, i.durata_s, !!i.analisi, i.click?.click_bpm]), [[3, .5, true, 92], [4, .5, false, undefined]]);
  assert.deepEqual(await api.listenIdea('notte', 3), { n: 3, analisi: { schema: 'roccia.voice-idea/1' }, stile: { candidates: [] } });
  sidecar(f.size + 1);
  assert.equal(await api.listenIdea('notte', 3), null);
  await assert.rejects(async () => api.draftIdea('notte', 3), (e) => e.codice === 'senza_mcp');
});
