import { t as txt } from './lingua.js';
// One linear take in TELA. Use the same context and frame stamps as REGISTRA,
// keeping all microphone audio out of the monitor path.
import { captureNode, enableCapture, click, uniqueId } from './registra.js';
import { encodeRecording, RawRecording } from './wav.js';
import { edit } from './model.js';
import { inputConstraints, inputError, monoOnly } from './ingressi.js';
import { isVoice, selRows } from './vista-geo.js';
import { vocalPlan } from './auto-voce.js';
import { firstMeter } from './primo-mix.js';
import { voiceSpectrum } from './spettro-voce.js';
import { setVoiceTake, availableSlots, voiceSlot, voiceLabel } from './linee-voce.js';

const voices = model => (model?.tracks || []).filter(isVoice);
const full = txt('Ci sono già due voci nel brano.', 'This song already has two vocal tracks.');

// Only inherit static mix settings. Build fresh automation for the whole song,
// independent of the first take's position, envelope and audio.
function insertVoice(arr, options, first) {
  let next = edit.addStemTrack(arr, options);
  if (!first) return next;
  const track = next.tracks.at(-1);
  if (Number.isFinite(first.gain_db)) track.gain_db = first.gain_db;
  if (Number.isFinite(first.pan)) track.pan = first.pan;
  for (const key of ['hp', 'lp', 'reverb']) {
    const matches = (first.automation || []).filter(a => a?.type === key);
    if (matches.length !== 1) continue;
    const points = matches[0].points;
    const v = points?.[0]?.[1];
    if (Number.isFinite(v) && points.every(p => p[1] === v)) {
      next = edit.setAutomationConst(next, options.id, key, v);
    }
  }
  return next;
}

// A missing packet can be delivered as literal zeroes, even if the AudioContext
// clock kept running. Look for short, isolated gaps on ALL selected channels.
// Run off the audio thread, after Stop, and never reconstruct or change the PCM.
export function captureGaps(rate) {
  const report = { sample_rate:rate, count:0, gaps:[] };
  let frame=0, silent=0, lastActive=-Infinity, candidate=null;
  function inspect([left,right]) {
    for (let i=0; i<left.length; i++,frame++) {
      const amplitude=right ? Math.max(Math.abs(left[i]),Math.abs(right[i])) : Math.abs(left[i]);
      if (amplitude===0) {
        silent++;
        continue;
      }
      // Allow a zero crossing next to a 128-frame quantum. Ignore the
      // start/end of a take and long, intentionally gated rests.
      if (silent>=128 && silent<=1026 && (silent%128)<=2 && frame-silent-lastActive<=64) {
        candidate={frame:frame-silent,frames:silent};
      }
      silent=0;
      if (amplitude<.0001) continue;
      if (candidate && frame-candidate.frame-candidate.frames<64) {
        report.count++;
        if (report.gaps.length<32) report.gaps.push(candidate);
      }
      candidate=null;
      lastActive=frame;
    }
  }
  return {inspect,report};
}

export function createVoiceRecorder(store) {
  let live = null;
  let destroyed = false;
  const toast = (testo, tipo = 'info') => store.emit('toast', { testo, tipo });
  const state = () => store.state;
  const project = () => state().project?.p || state().model?.project?.p || state().model?.project;
  const same = r => r.p === project() && r.version === state().version && r.folder === state().folder;
  function show(r, phase, extra = {}) {
    r.phase = phase;
    store.set({ voiceRec: { phase, slot: r.slot, trackId: r.target?.id, from: r.from, to: r.to, peaks: r.peaks, spectrum:r.spectrum, ...extra } });
  }

  function release(r) {
    clearInterval(r.timer);
    r.tap?.close();
    r.tap=null;
    for (const o of r.clicks) { try { o.stop(); } catch { /* finished */ } }
    if (r.ownsTransport) {
      r.ownsTransport = false;
      r.a.stop();
      if (same(r) && r.loop && !state().loop) r.a.setLoop(r.loop);
    }
    if (r.backing) {
      r.backing = null;
      r.a.update(state().model);
    }
  }

  function disconnect(r) {
    enableCapture(r.node, false);
    for (const track of r.stream?.getTracks() || []) {
      track.onended = null;
      track.stop();
    }
    for (const n of [r.node, r.source, r.sink]) n?.disconnect();
    r.node = r.source = r.sink = r.stream = null;
  }

  function cancel() {
    const r = live;
    if (!r) return;
    live = null;
    release(r);
    disconnect(r);
    store.set({ voiceRec: null });
  }

  function receive(r, frame, channels) {
    if (r !== live || !r.raw || r.length != null) return;
    if (r.needsPair && !channels[1]) {
      cancel();
      toast(monoOnly, 'errore');
      return;
    }
    const samples = channels[r.mode === 'second' ? 1 : 0];
    const right = r.mode === 'stereo' ? channels[1] : null;
    const offset = frame - r.first;
    if (offset + samples.length <= 0) return;
    r.raw.push(frame, right ? channels : [samples]);
    // One division and one write per visible bucket, including split blocks
    // and fractional frames per bar. Never scan pre-roll or the next bar.
    for (let i = Math.max(0, -offset); i < samples.length;) {
      const k = Math.floor((offset + i) * 64 / r.framesPerBar);
      if (k >= r.peaks.length) break;
      const end = Math.min(samples.length, Math.max(i + 1, Math.ceil((k + 1) * r.framesPerBar / 64) - offset));
      r.spectrum.add(0,samples,i,end,k);
      r.meter?.add(0,samples,i,end,k);
      if (right) r.meter?.add(1,right,i,end,k);
      if (right) r.spectrum.add(1,right,i,end,k);
      i = end;
    }
    if (r.raw.endFrame >= r.last) stop();
  }

  function update(r) {
    if (live !== r || !r.ownsTransport) return;
    const t = r.ctx.currentTime - r.output - r.at;
    r.tap?.read(r.meter,t+r.output);
    if (t >= (r.to - r.from) * r.barS) return void stop();
    if (t >= 0) {
      if (r.phase !== 'recording') show(r, 'recording');
    } else {
      const count = Math.min(4, Math.ceil(-4 * t / r.barS));
      if (state().voiceRec?.count !== count) show(r, 'count', { count });
    }
  }

  async function start(draft) {
    if (destroyed || live) return;
    const { audio: a, api, actions, ascolta, midi } = store.services;
    // MIDI commit replaces the model. Finish it before resolving the backing
    // and before the browser is asked for microphone permission.
    if (midi?.pending?.length && !midi.commit()) return;
    if (midi?.armed) midi.arm(false);
    const { model: m, selection, version, folder } = state();
    const existing = voices(m);
    const target = draft?.trackId && existing.find(t => t.id === draft.trackId);
    if (draft?.trackId && !target) return toast(txt('Linea vocale non disponibile.', 'Vocal track unavailable.'), 'errore');
    const slot = target ? voiceSlot(target) : draft?.slot ?? availableSlots(m)[0];
    if (!target && !availableSlots(m).includes(slot)) return toast(full, 'errore');
    const p = project();
    if (!m || !p || !a || a.stub || !api?.saveRecording || !actions || !globalThis.navigator?.mediaDevices?.getUserMedia) {
      toast(txt('Per registrare apri un brano e abilita l’audio e il microfono nel browser.', 'To record, open a song and enable audio and microphone access in your browser.'), 'errore');
      return;
    }
    const barS = m.barS;
    const startBar = draft?.from ?? target?.parts?.[0]?.from ?? selection?.bars?.[0] ?? selection?.cell?.bar ?? a.position() / barS;
    const to = Math.min(m.bars, Math.ceil(m.end?.bar || m.bars));
    const from = target && startBar >= 0 && startBar < to ? startBar : Math.max(0, Math.min(to - 1, Math.floor(startBar || 0)));
    const { id, mode = 'mono' } = store.services.voiceInputs?.get(slot) || {};
    const needsPair = mode === 'second' || mode === 'stereo';
    const r = live = { a, api, actions, p, version, folder, slot, draft, target, from, to, barS, mode, needsPair, clicks: [],
      peaks: new Float32Array((to - from) * 64) };
    show(r, 'waiting');
    try {
      await a.unlock();
      if (r !== live) return;
      if (!same(r) || m !== state().model || (!target && !availableSlots(state().model).includes(slot))) return cancel();
      const ctx = r.ctx = a.ctx;
      const stream = await navigator.mediaDevices.getUserMedia(inputConstraints(id, mode));
      if (r !== live) {
        for (const t of stream.getTracks()) t.stop();
        return;
      }
      r.stream = stream;
      const track = stream.getAudioTracks()[0];
      if (!track) throw new Error(txt('Nessun segnale audio disponibile.', 'No audio signal detected.'));
      const settings = track.getSettings?.() || {};
      if (id && settings.deviceId && settings.deviceId !== id) throw new Error(txt('Ingresso selezionato non disponibile.', 'The selected input is unavailable.'));
      if (needsPair && settings.channelCount < 2) throw new Error(monoOnly);
      track.onended = () => {
        if (r !== live) return;
        toast(r.phase === 'recording' ? txt('Microfono scollegato. Conservo la parte già ricevuta.', 'Microphone disconnected. Keeping the audio recorded so far.') :
          txt('Microfono scollegato. Controlla l’ingresso con ↓ prima di riprovare.', 'Microphone disconnected. Use ↓ to check your input before trying again.'));
        stop();
      };
      const node = await captureNode(ctx, (frame, chans) => receive(r, frame, chans), mode === 'mono');
      if (r !== live) { node.disconnect(); return; }
      r.node = node;
      if (mode !== 'mono') {
        // Preserve the actual channels. Speaker downmixing would blend both
        // jacks into one, or duplicate the first on a mono interface.
        node.channelInterpretation = 'discrete';
        if (node.kind === 'worklet') node.channelCountMode = 'clamped-max';
        else if (needsPair && !settings.channelCount) throw new Error(monoOnly);
      }
      r.source = ctx.createMediaStreamSource(stream);
      r.sink = ctx.createGain();
      r.sink.gain.value = 0;
      r.source.connect(node);
      node.connect(r.sink);
      r.sink.connect(ctx.destination);
      if (!same(r) || m !== state().model) return cancel();
      ascolta?.stop();
      if (target || (slot===1 && a.engine==='render' && a.backingMeter)) {
        // A rendered mix includes the old take. Borrow preview playback for the
        // backing only, preserving both the arrangement and the user's mute/solo.
        if (state().playing) a.stop();
        const tracks = m.tracks.map(t => t === target ? { ...t, mute: true } : t);
        r.backing = { ...m, tracks, byId: new Map(tracks.map(t => [t.id, t])) };
        a.update(r.backing, null, true);
      }
      await a.load(r.backing || m);
      if (r !== live) return;
      if (!same(r) || m !== state().model) return cancel();
      if (state().playing) a.stop();
      r.loop = state().loop;
      r.ownsTransport = true;
      if (r.loop) a.setLoop(null);
      const at = ctx.currentTime + 0.12;
      await a.play(Math.max(0, from - 1) * barS, { at: from ? at : at + barS });
      if (r !== live) return;
      if (!a.transport?.playing) throw new Error(txt('Riproduzione non avviata', 'Playback could not start'));
      r.at = a.transport.startCtx + Math.min(1, from) * barS;
      if (!from) {
        for (let i = 0; i < 4; i++) r.clicks.push(click(ctx, r.at - barS + i * barS / 4, !i, a));
      }
      const input = settings.latency;
      const output = a.latency?.();
      r.output = Number.isFinite(output) && output >= 0 ? output : 0;
      // Preserve the estimate used for this recording, never an input/device identifier.
      r.compensation = {
        input_ms: Number.isFinite(input) && input > 0 && input < .5 ? Math.round(input * 1000) : null,
        output_ms: r.output > 0 ? Math.round(r.output * 1000) : null,
      };
      r.framesPerBar = barS * ctx.sampleRate;
      r.spectrum = voiceSpectrum(r.peaks,ctx.sampleRate,barS/64);
      if (slot===1) {
        r.meter=firstMeter(r.peaks.length,ctx.sampleRate,r.spectrum.hop);
        try { r.tap=a.backingMeter?.(); } catch { /* vocal-only analysis */ }
      }
      r.first = Math.round((r.at + r.output + (r.compensation.input_ms != null ? input : 0)) * ctx.sampleRate);
      r.last = r.first + Math.round((to - from) * r.framesPerBar);
      r.raw = new RawRecording({ maxChannels: mode === 'stereo' ? 2 : 1 });
      enableCapture(node, true);
      r.timer = setInterval(() => update(r), 25);
      update(r);
    } catch (e) {
      if (r !== live) return;
      cancel();
      toast(inputError(e), 'errore');
    }
  }

  async function stop() {
    const r = live;
    if (!r || r.busy) return;
    if (r.phase === 'waiting' || (r.phase === 'count' && r.ctx.currentTime < r.at + r.output)) return cancel();
    r.busy = true;
    show(r, 'saving');
    release(r);
    try {
      if (r.length == null) {
        // Let the last block and any outstanding input latency reach the main thread.
        const end = Math.min(r.last, r.first + Math.round((r.ctx.currentTime - r.at - r.output) * r.ctx.sampleRate));
        const deadline = Date.now() + 650;
        while (r === live && (r.raw.endFrame ?? 0) < end && Date.now() < deadline) {
          await new Promise(resolve => setTimeout(resolve, 12));
        }
        if (r !== live) return;
        disconnect(r);
        const length = Math.min(end, r.raw.endFrame ?? 0) - r.first;
        if (length <= 0) {
          toast(txt('Nessun audio ricevuto. Usa ↓ per provare il microfono e verificare il canale.', 'No audio received. Use ↓ to test your microphone and check the input channel.'), 'errore');
          return cancel();
        }
        // The last frame of an exact bar can round up by half a sample.
        r.to = Math.min(r.to, r.from + Math.ceil((length - .5) / r.framesPerBar));
        r.length = length;
      }
      if (!r.wav) {
        const gaps=captureGaps(r.ctx.sampleRate);
        r.wav = await encodeRecording(r.raw, r.first, r.length, r.ctx.sampleRate, {
          cancelled: () => r !== live || !same(r),
          inspect: gaps.inspect,
        });
        if (r !== live) return;
        if (!r.wav) return cancel();
        if (gaps.report.count) r.gaps=gaps.report;
        r.raw = null;
      }
      if (!same(r)) return cancel();
      if (!r.target && !availableSlots(state().model).includes(r.slot)) throw new Error(full);
      if (!r.file) r.file = (await r.api.saveRecording(r.p, 'voce', r.wav, {
        version: r.version, bpm: state().model.bpm, from: r.from, to: r.to,
        start_s: r.from * r.barS, frames: r.length, sample_rate: r.ctx.sampleRate,
      })).file;
      if (!r.file) throw new Error(txt('File della presa mancante', 'Take file missing'));
      const m = state().model;
      if (r !== live || !same(r) || !m || m.barS !== r.barS || m.bars < r.to) {
        toast(txt(`Voce salvata in ${r.p}/${r.file} · brano cambiato`, `Vocals saved to ${r.p}/${r.file} · song changed`));
        if (r === live) cancel();
        return;
      }
      // A take can finish uploading after another voice has been inserted.
      const current = voices(m);
      if (!r.target && !availableSlots(m).includes(r.slot)) throw new Error(full);
      if (r.target && !current.some(t => t.id === r.target.id && t.ref === r.target.ref)) {
        throw new Error(txt('La linea vocale è cambiata.', 'The vocal track has changed.'));
      }
      const base = r.slot === 2 ? 'voce-2' : m.tracks?.some(t=>t.id==='voce') ? 'voce-lead' : 'voce';
      const id = r.target?.id ?? uniqueId(m, base);
      const options = { id, bus: 'voce', stem: r.file, from: r.from, to: r.to, lengthBars: r.to - r.from };
      let analysis;
      const saved = r.actions.apply(r.target ? txt('nuova take · ', 'new take · ') + id : txt('registrata la voce', 'vocals recorded'), arr => {
        const next=r.target ? setVoiceTake(arr,id,null,{
          stem:r.file, parts:[{from:r.from,to:r.to,length_bars:r.to-r.from}],
        }) : insertVoice(arr,options,current[0]);
        // Frame offsets refer to the untrimmed source, so moving a take
        // does not invalidate the evidence available to the next MCP pass.
        next.meta={...next.meta,capture_latency:{...next.meta?.capture_latency,[r.file]:r.compensation}};
        if (r.gaps) next.meta={...next.meta,capture_gaps:{...next.meta?.capture_gaps,[r.file]:r.gaps}};
        if (r.meter) {
          const track=next.tracks.find(t=>t.id===id);
          const stats=r.meter.finish(r.spectrum,track.gain_db || 0,r.length/r.ctx.sampleRate);
          analysis=vocalPlan({id,stem:r.file,from:r.from,source:'rec',...stats},m);
          next.meta={...next.meta,first_mix:{...next.meta?.first_mix,[r.file]:analysis}};
        }
        return next;
      });
      if (saved === null) {
        throw new Error(txt('Traccia non inserita', 'Could not add the track'));
      }
      if (!r.target && r.draft && state().voiceDrafts) {
        store.set({ voiceDrafts: state().voiceDrafts.filter(d => d.slot !== r.slot || d.from !== r.draft.from) });
      }
      cancel();
      // A take has its own bounds in parts. Selecting it must not arm a passage loop.
      r.actions.select(selRows([id]));
      if (analysis) store.emit('firstMix',analysis);
      const write = r.actions.voiceSaved?.();
      if (write && !await write) return;
      if (r.gaps) {
        const centis=Math.round(100*(r.from*r.barS+r.gaps.gaps[0].frame/r.gaps.sample_rate));
        const time=Math.floor(centis/6000)+':'+(centis%6000/100).toFixed(2).padStart(5,'0');
        const label=r.gaps.count===1 ? txt('Possibile interruzione', 'Possible dropout') : r.gaps.count+txt(' possibili interruzioni', ' possible dropouts');
        return toast(txt('Take salvata · ', 'Take saved · ')+label+txt(' in ingresso · riascolta da ', ' at the input · listen from ')+time+
          (analysis?.clipped ? txt(' · anche picchi a fondo scala', ' · peaks also reached full scale') : ''));
      }
      if (analysis?.clipped) return toast(txt('Take salvata · Picchi a fondo scala. Abbassa il gain in ingresso prima della prossima REC.', 'Take saved · Peaks reached full scale. Lower the input gain before recording again.'));
      if (analysis?.reason==='weak' || !r.peaks.some(value=>value>=.004)) {
        return toast(txt('Take salvata · Segnale molto basso. Controlla ingresso, canale e gain della scheda con ↓.', 'Take saved · Very low signal. Use ↓ to check the input, channel and gain on your audio interface.'));
      }
      if (analysis?.settings) return toast(analysis.base_db==null ? txt('Take salvata · Auto voce · base non rilevata', 'Take saved · Auto vocals · no backing track detected') :
        txt('Take salvata · Auto attivo · clic su Auto per confrontare', 'Take saved · Auto on · click Auto to compare'),'ok');
      toast(r.target ? txt(`Nuova take · ${id} · le precedenti restano nel menu Take`,
        `New take · ${id} · earlier takes are in the Take menu`) :
        voiceLabel(r.slot) + txt(' · registrazione salvata', ' · recording saved'), 'ok');
    } catch (e) {
      if (r !== live) return;
      r.busy = false;
      show(r, 'saving', { error: true });
      toast(txt(`Presa in memoria · ${e.message || e} · Premi Riprova prima di chiudere lo Studio.`,
        `Take in memory · ${e.message || e} · Press Retry before closing Studio.`), 'errore');
    }
  }

  const off = store.on('playing', playing => {
    if (!playing && live?.ownsTransport && live.phase !== 'waiting') stop();
  });
  return { start, stop, cancel, destroy() { destroyed = true; off(); cancel(); } };
}
