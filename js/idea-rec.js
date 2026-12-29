import { t as txt } from './lingua.js';
// The microphone of "Idea a voce": raw input, optional click, one mono take in memory. The page above draws and decides.
import { captureNode, enableCapture, click } from './registra.js';
import { inputConstraints, inputError, monoOnly } from './ingressi.js';
import { captureGaps } from './voce-rec.js';
import { RawRecording, encodeRecording } from './wav.js';
import { MAX_SECONDS } from './idea-testo.js';

export const HOP = 0.02;
const COUNT = 4;
const RATE = 48000;

/** The whole take as one mono channel, for listening back. */
export function takeSamples(raw, start, length) {
  const out = new Float32Array(length);
  for (let at = 0; at < length; at += 65536) {
    const n = Math.min(65536, length - at);
    const [mono] = raw.slice(start + at, n);
    if (mono) out.set(mono, at);
  }
  return out;
}

/** The file is always mono 48 kHz. A sound card running at another rate is converted by the browser itself. */
export async function encodeIdea(samples, rate) {
  let data = samples;
  let sr = rate;
  if (rate !== RATE && globalThis.OfflineAudioContext) {
    try {
      const off = new OfflineAudioContext(1, Math.max(1, Math.round(samples.length * RATE / rate)), RATE);
      const buffer = off.createBuffer(1, samples.length, rate);
      buffer.copyToChannel(samples, 0);
      const source = off.createBufferSource();
      source.buffer = buffer;
      source.connect(off.destination);
      source.start();
      data = (await off.startRendering()).getChannelData(0);
      sr = RATE;
    } catch { /* keep the native rate, the header says which one it is */ }
  }
  const raw = new RawRecording({ maxChannels: 1 });
  raw.push(0, [data]);
  return encodeRecording(raw, 0, data.length, sr);
}

/**
 * start({ input, bpm, onPhase, onEnd }) opens the microphone. onPhase('conto', beat) and onPhase('registro') follow the
 * clock. `peaks` grows every HOP seconds. stop() → { samples, rate, seconds, peaks, head, click, gaps, clipped, max }.
 */
export function createIdeaRecorder(audio, media = globalThis.navigator?.mediaDevices) {
  let live = null;
  const peaks = new Float32Array(Math.ceil(MAX_SECONDS / HOP) + 1);

  function close(r) {
    clearInterval(r.timer);
    for (const o of r.clicks) { try { o.stop(); } catch { /* finished */ } }
    r.clicks = [];
    enableCapture(r.node, false);
    for (const track of r.stream?.getTracks() || []) { track.onended = null; track.stop(); }
    for (const n of [r.node, r.source, r.sink]) n?.disconnect();
    r.node = r.source = r.sink = r.stream = null;
  }

  function receive(r, frame, channels) {
    if (r !== live || r.first == null) return;
    if (r.pair && !channels[1]) return void fail(r, new Error(monoOnly));
    let samples = channels[r.mode === 'second' ? 1 : 0];
    if (r.mode === 'stereo') samples = samples.map((v, i) => (v + channels[1][i]) / 2);
    r.raw.push(frame, [samples]);
    const offset = frame - r.first;
    for (let i = Math.max(0, -offset); i < samples.length;) {
      const k = Math.floor((offset + i) / r.hop);
      if (k >= peaks.length) break;
      const end = Math.min(samples.length, Math.max(i + 1, Math.ceil((k + 1) * r.hop) - offset));
      if (k >= r.head) { peaks[k] = 0; r.head = k + 1; }
      for (; i < end; i++) peaks[k] = Math.max(peaks[k], Math.min(1, Math.abs(samples[i])));
    }
  }

  function fail(r, error) {
    if (r !== live) return;
    live = null;
    close(r);
    r.onEnd?.({ error });
  }

  function tick(r) {
    if (r !== live) return;
    const t = r.ctx.currentTime - r.at;
    // Schedule a little ahead: a busy page must not make the click limp.
    while (r.beat && r.next < t + 0.4) {
      const at = r.at + r.next;
      if (at > r.ctx.currentTime) r.clicks.push(click(r.ctx, at, r.index % 4 === 0, audio));
      if (r.clicks.length > 12) r.clicks.shift();
      r.index += 1;
      r.next += r.beat;
    }
    const heard = t - r.output;
    if (heard < 0) {
      if (!r.beat) return;
      const beat = Math.min(COUNT, Math.ceil(-heard / r.beat));
      if (beat !== r.count) r.onPhase?.('conto', r.count = beat);
    } else if (r.phase !== 'registro') {
      r.phase = 'registro';
      r.onPhase?.('registro');
    }
    if (heard >= MAX_SECONDS) r.onEnd?.({ full: true });
  }

  async function start({ input = {}, bpm = null, onPhase, onEnd } = {}) {
    if (live) return false;
    const mode = input.mode || 'mono';
    const pair = mode === 'second' || mode === 'stereo';
    const r = live = { mode, pair, onPhase, onEnd, clicks: [], phase: 'attesa', head: 0, first: null, index: 0, count: 0 };
    try {
      if (!media?.getUserMedia || !audio || audio.stub) {
        throw new Error(txt('Questo browser non può registrare. Usa Chrome o Edge e consenti il microfono.', 'Recording is unavailable in this browser. Use Chrome or Edge and allow microphone access.'));
      }
      await audio.unlock();
      if (r !== live) return false;
      const ctx = r.ctx = audio.ctx;
      const stream = await media.getUserMedia(inputConstraints(input.id, mode));
      if (r !== live) { for (const t of stream.getTracks()) t.stop(); return false; }
      r.stream = stream;
      const track = stream.getAudioTracks()[0];
      if (!track) throw new Error(txt('Il microfono non manda alcun segnale.', 'No signal from the microphone.'));
      const settings = track.getSettings?.() || {};
      if (input.id && settings.deviceId && settings.deviceId !== input.id) throw new Error(txt('Ingresso selezionato non disponibile.', 'The selected input is unavailable.'));
      if (pair && settings.channelCount < 2) throw new Error(monoOnly);
      track.onended = () => { if (r === live) r.onEnd?.({ unplugged: true }); };
      const node = r.node = await captureNode(ctx, (frame, chans) => receive(r, frame, chans), mode === 'mono');
      if (r !== live) { node.disconnect(); return false; }
      if (mode !== 'mono') {
        node.channelInterpretation = 'discrete';
        if (node.kind === 'worklet') node.channelCountMode = 'clamped-max';
      }
      r.source = ctx.createMediaStreamSource(stream);
      r.sink = ctx.createGain();
      r.sink.gain.value = 0;
      r.source.connect(node);
      node.connect(r.sink);
      r.sink.connect(ctx.destination);
      const rate = r.rate = ctx.sampleRate;
      r.hop = rate * HOP;
      r.raw = new RawRecording({ maxChannels: 1 });
      r.beat = bpm ? 60 / bpm : 0;
      r.bpm = bpm;
      r.at = ctx.currentTime + 0.12 + COUNT * r.beat;
      r.next = -COUNT * r.beat;
      const output = r.beat ? audio.latency?.() : 0;
      r.output = output > 0 ? output : 0;
      const incoming = settings.latency > 0 && settings.latency < 0.5 ? settings.latency : 0;
      r.first = Math.round((r.at + r.output + incoming) * rate);
      enableCapture(node, true);
      r.timer = setInterval(() => tick(r), 40);
      tick(r);
      return true;
    } catch (error) {
      if (r !== live) return false;
      live = null;
      close(r);
      throw new Error(inputError(error));
    }
  }

  function cancel() {
    const r = live;
    if (!r) return;
    live = null;
    close(r);
  }

  async function stop() {
    const r = live;
    if (!r || r.stopping) return null;
    if (r.phase !== 'registro') { cancel(); return null; }
    r.stopping = true;
    clearInterval(r.timer);
    for (const o of r.clicks) { try { o.stop(); } catch { /* finished */ } }
    const limit = r.first + MAX_SECONDS * r.rate;
    const end = Math.min(limit, Math.round(r.ctx.currentTime * r.rate));
    const deadline = Date.now() + 500;
    // Let the block being filled reach the page. An unplugged input never sends it.
    enableCapture(r.node, false);
    while (r === live && (r.raw.endFrame ?? 0) < end - 1024 && Date.now() < deadline) await new Promise((ok) => setTimeout(ok, 12));
    if (r !== live) return null;
    live = null;
    const length = Math.min(limit, r.raw.endFrame ?? 0) - r.first;
    close(r);
    if (length < r.rate * 0.3) return null;
    const samples = takeSamples(r.raw, r.first, length);
    const gaps = captureGaps(r.rate);
    gaps.inspect([samples]);
    let max = 0;
    for (let k = 0; k < r.head; k++) max = Math.max(max, peaks[k]);
    return {
      samples, rate: r.rate, seconds: length / r.rate, peaks: peaks.slice(0, r.head), head: r.head, max, clipped: max >= 0.999,
      gaps: gaps.report.count, click: r.bpm ? { click_bpm: r.bpm, count_in_beats: COUNT, first_beat_s: 0 } : null,
    };
  }

  return {
    start, stop, cancel, peaks,
    get active() { return !!live; },
    get recording() { return live?.phase === 'registro'; },
    get head() { return live?.head || 0; },
    get seconds() {
      const r = live;
      return r?.phase === 'registro' ? Math.max(0, r.ctx.currentTime - r.at - r.output) : 0;
    },
  };
}
