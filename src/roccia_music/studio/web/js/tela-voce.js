// Vocal lanes share the grid's horizontal camera. Audio stays in file time until drawn.
import { TOKENS as T } from './store.js';
import { SPB, stepToX, ppsOf } from './vista-geo.js';
import { pyRound } from './model-split.js';

import { voiceSpectrum, voiceInk, monitorVoice } from './spettro-voce.js';

const RED = '#FF454F';

async function loadWave({ api, audio }, ref, project) {
  let buf;
  try { if (audio?.sample) buf = await audio.sample(ref,project); }
  catch (err) { if (!api?.wave || api.mode==='cartella') throw err; }
  if (!buf && api?.wave && api.mode !== 'cartella') {
    const { durata_s, hop_s, db } = await api.wave(ref, project);
    const bytes = atob(db);
    if (!bytes.length || !(hop_s > 0 && durata_s > 0)) throw new Error('Onda vuota');
    // Half the dB range for display, so quiet syllables remain visible.
    const peaks = Float32Array.from(bytes, c => c.charCodeAt(0) ? 10 ** (1.5 * (c.charCodeAt(0) / 255 - 1)) : 0);
    return { peaks, hop: hop_s, seconds: durata_s };
  }

  const stride = Math.max(1, Math.round(buf.sampleRate / 100));
  const peaks = new Float32Array(Math.ceil(buf.length / stride));
  const analysis = voiceSpectrum(peaks,buf.sampleRate,stride/buf.sampleRate);
  let deadline = performance.now() + 4;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    let data = buf.getChannelData(ch);
    for (let col = 0, i = 0; col < peaks.length; col++) {
      const end = Math.min(buf.length, i + stride);
      analysis.add(ch,data,i,end,col);
      i=end;
      // Check the budget in blocks of 32 columns instead of timing every sample.
      if ((col & 31) === 31 && performance.now() >= deadline && (i < buf.length || ch + 1 < buf.numberOfChannels)) {
        await (globalThis.scheduler?.yield?.() ?? new Promise(resolve => setTimeout(resolve, 0)));
        // Starting playback during a yield may detach the previous channel view.
        if (!data.length && i < buf.length) data = buf.getChannelData(ch);
        deadline = performance.now() + 4;
      }
    }
  }
  return { peaks, bands:analysis.bands, hop: stride / buf.sampleRate, seconds: buf.duration };
}

// One solid column per visible pixel. Take the peak over its entire interval at low zoom.
function waveform(G, peaks, dx, origin, left, right, y, height, bands, alpha) {
  const end = Math.min(right, origin + peaks.length * dx);
  for (let x = left; x < end; x++) {
    const w = Math.min(1, end - x);
    const first = Math.max(0, Math.floor((x - origin) / dx));
    const last = Math.min(peaks.length, Math.ceil((x + w - origin) / dx));
    let peak = 0, k = first;
    for (let i = first; i < last; i++) if (peaks[i]>peak) { peak=peaks[i]; k=i; }
    // The centre line already represents silence and unwritten input.
    if (!peak) continue;
    const h = Math.max(1, Math.min(1, peak) * height);
    G.rect(x, y - h / 2, w, h, voiceInk(bands,k,peak), alpha);
  }
}

// Move every part of this take together. Use the same fractional bars in
// preview and in the arrangement, including when a lane has several clips.
export function voiceShift(model, track, dx, barWidth, fine) {
  const start = Math.min(...track.parts.map(p => p.from));
  const stop = Math.max(...track.parts.map(p => p.to));
  const grid = fine ? model.barS * 1000 : SPB;
  const delta = fine ? Math.round(dx) / grid : Math.round(dx / barWidth * grid) / grid;
  return Math.max(-start, Math.min(model.bars - stop, delta));
}

export function createVoiceLanes(onWaveChange = () => {}) {
  const cache = new Map();
  function wave(services, ref, project) {
    const key = JSON.stringify([project, ref]);
    if (!cache.has(key)) {
      const entry = {};
      cache.set(key, entry);
      loadWave(services, ref, project).then(data => Object.assign(entry, data),
        () => { entry.failed = true; }).then(onWaveChange);
    }
    return cache.get(key);
  }

  return function draw(G, { L, cam, st, sel, state, shift }, model, services, now, hover, layer = 'all') {
    const barW = ppsOf(L, cam) * SPB;
    const at = b => stepToX(L, cam, b * SPB);
    const head = Number.isFinite(now) ? at(now / model.barS) : null;

    function cursor({ y, h }) {
      if (h < 2 || head === null || head < L.gridL || head > L.gridR) return;
      const half = Math.max(1, h - 6) / 2;
      G.line(head, y - half, head, y + half, T.crema, 1, 2);
    }

    function lane(row, track, rec, draft) {
      const { y, h } = row;
      if (h < 2) return;
      const selected = track && sel?.tracks?.includes(track.id) && sel.scope === 'riga';
      const ink = draft ? RED : '#63d9d4';
      const alpha = track ? state(track).alpha : 1;
      const height = Math.max(1, h - 6);
      const top = y - height / 2;
      const label = rec ? ({ waiting: 'MIC', count: 'CONTO', recording: 'REC', saving: 'SALVO' })[rec.phase] : 'VOCE';
      if (st.voiceRec && !draft && h >= 14) G.text(12, h >= 38 ? y - 9 : y, label, { color: ink, size: 10, spacing: 1, alpha });
      if (track && st.voiceRec && h >= 38) {
        const n = Math.max(3, Math.floor((L.gridL - 22) / 6));
        const name = track.id.length > n ? track.id.slice(0, n - 1) + '…' : track.id;
        G.text(12, y + 9, name, { color: T.testo2, size: 10, alpha });
      }
      G.rect(L.gridL, top, L.gridW, height, ink, selected ? 0.13 : 0.055);
      const every = Math.max(1, 2 ** Math.ceil(Math.log2(18 / barW)));
      for (let b = Math.ceil(cam.s0 / SPB / every) * every; b < (cam.s0 + cam.span) / SPB; b += every) {
        G.line(at(b), top, at(b), top + height, ink, b % 4 ? 0.08 : 0.19);
      }
      G.line(L.gridL, y, L.gridR, y, ink, (draft ? 0.85 : 0.65) * alpha, 1.5);
      function clip(from, to, peaks, dx,bands) {
        const delta = track && shift?.id === track.id ? shift.delta : 0;
        const origin = at(from + delta);
        const left = Math.max(L.gridL, origin), right = Math.min(L.gridR, at(to + delta));
        if (!(right > left)) return;
        G.rect(left, top, right - left, height, ink, 0.15 * alpha);
        if (origin === left) G.rect(left, top, 1, height, ink, 0.65 * alpha);
        if (peaks) waveform(G, peaks, dx, origin, left, right, y, height * 0.94, bands, alpha);
      }
      if (draft) {
        const start = at(draft.from);
        const hot = hover?.slot === row.slot;
        const label = `Voce ${row.slot} · da battuta ${draft.from}`;
        if (height >= 32 && L.gridW >= 160) {
          G.text(L.gridL + 10, y - 11, label, { color: T.testo, size: 11 });
        }
        if (start >= L.gridL && start <= L.gridR) {
          G.line(start, y, start, top + height, ink, 1, 2);
          G.glyph(start, y, '●', ink, 14);
        }
        if (hot) {
          const x = Math.max(L.gridL, at(hover.bar));
          G.rect(x, top, Math.min(L.gridR, at(hover.bar + 1)) - x, height, ink, 0.17);
          G.line(x, top, x, top + height, ink, 1, 1);
          if (height >= 36 && L.gridW >= 110) {
            G.text(Math.min(x + 6, L.gridR - 94), y + 11, `Battuta ${hover.bar}`, { color: T.testo, size: 10 });
          }
        }
      } else if (rec) {
        clip(rec.from, rec.to, rec.peaks, barW / 64,rec.spectrum?.bands);
      } else {
        const data = wave(services, track.ref, st.project?.p);
        const delta = shift?.id === track.id ? shift.delta : 0;
        for (const part of track.loops || []) {
          if (!data.peaks) {
            clip(part.bar, part.toBar);
            continue;
          }
          const duration = data.seconds / model.barS;
          const period = part.lengthBars || Math.max(1, pyRound(duration));
          if (!(period > 0)) continue;
          const first = Math.max(0, Math.floor((cam.s0 / SPB - delta - part.bar) / period));
          const end = Math.min(part.toBar, (cam.s0 + cam.span) / SPB - delta);
          for (let b = part.bar + first * period; b < end; b += period) {
            clip(b, Math.min(part.toBar, b + duration, b + period), data.peaks, barW * data.hop / model.barS,data.bands);
          }
        }
        if (!data.peaks && h > 36 && L.gridW > 160) G.text(L.gridL + 10, y - 10, data.failed ? 'Onda non disponibile' : 'Leggo la voce…', { size: 11, color: ink });
      }
      if (layer !== 'backing') cursor(row);
    }

    for (const row of L.rows) if (row.voice) {
      if (st.voiceRec?.trackId === row.id) {
        if (layer !== 'backing') lane(row, null, st.voiceRec);
      } else if (layer === 'live') cursor(row);
      else lane(row, model.tracks[row.ti]);
    }
    if (layer === 'backing') return;
    for (const row of L.drafts) {
      if (row === L.live) continue;
      const draft = st.voiceDrafts.find(d => d.slot === row.slot);
      if (draft) lane(row, null, null, draft);
    }
    const monitor = services.voiceMonitor?.(!!st.voiceRec);
    if (monitor) {
      const streams=[];
      const live=st.voiceRec?.spectrum;
      if (live) streams.push({data:live,head:live.head});
      if (!st.voiceRec && st.playing && Number.isFinite(now)) for (const row of L.rows) {
        if (!row.voice) continue;
        const t=model.tracks[row.ti];
        if (t.mute || st.mute?.includes(t.id) || (st.solo?.length && !st.solo.includes(t.id))) continue;
        const data=wave(services,t.ref,st.project?.p);
        if (!data.peaks) continue;
        const bar=now/model.barS;
        for (const part of t.loops || []) {
          if (bar<part.bar || bar>=part.toBar) continue;
          const period=part.lengthBars || Math.max(1,pyRound(data.seconds/model.barS));
          const elapsed=((bar-part.bar)%period)*model.barS;
          if (elapsed < data.seconds+1.2) streams.push({data,head:Math.floor(elapsed/data.hop)});
          break;
        }
      }
      monitorVoice(monitor,streams);
    }
    if (L.live) lane(L.live, null, st.voiceRec);
  };
}
