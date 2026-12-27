// Vocal lanes share the grid's horizontal camera. Audio stays in file time until drawn.
import { voiceLabel } from './linee-voce.js';
import { TOKENS as T } from './store.js';
import { SPB, stepToX, ppsOf } from './vista-geo.js';
import { voiceClips, voiceLevels, projectVoice } from './voice-projection.js';

import { voiceSpectrum, voiceInk, monitorMix } from './spettro-voce.js';

const RED = '#FF454F', GREEN = '#63e786';

// Returning from Suono can remount the lanes while a long take is still
// being analysed. Reuse just the dry source analysis, never mix settings
// or clip bounds. Replacing the decoded buffer naturally starts a new scan.
const analyses = new WeakMap();

async function loadWave({ api, audio }, ref, project) {
  let buf;
  try { if (audio?.sample) buf = await audio.sample(ref,project); }
  catch (err) { if (!api?.wave || api.mode==='cartella') throw err; }
  if (!buf && api?.wave && api.mode !== 'cartella') {
    const { durata_s, hop_s, db, sr = 48000 } = await api.wave(ref, project);
    const bytes = atob(db);
    if (!bytes.length || !(hop_s > 0 && durata_s > 0)) throw new Error('Onda vuota');
    // The HTTP fallback is a mono RMS estimate measured from −60 to 0 dB.
    const peaks = Float32Array.from(bytes, c => c.charCodeAt(0) ? 10 ** (3 * (c.charCodeAt(0) / 255 - 1)) : 0);
    return { peaks, estimate:true, channels:[peaks], rate:sr, frames:Math.round(durata_s*sr),
      stride:Math.max(1,Math.round(hop_s*sr)), seconds:durata_s };
  }

  if (!buf) throw new Error('Onda non disponibile');
  let task = analyses.get(buf);
  if (!task) {
    task = analyseWave(buf).catch(error => {
      analyses.delete(buf);
      throw error;
    });
    analyses.set(buf,task);
  }
  return task;
}

async function analyseWave(buf) {
  const stride = Math.max(1, Math.round(buf.sampleRate / 100));
  const peaks = new Float32Array(Math.ceil(buf.length / stride));
  const analysis = voiceSpectrum(peaks,buf.sampleRate,stride/buf.sampleRate);
  const channels = [], detail = [];
  const block = 32;
  let deadline = performance.now() + 4;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const row = new Float32Array(peaks.length);
    channels.push(row);
    const fine = new Float32Array(Math.ceil(buf.length/block));
    detail.push(fine);
    let data = buf.getChannelData(ch);
    for (let col = 0, i = 0; col < peaks.length; col++) {
      const end = Math.min(buf.length, i + stride);
      row[col] = analysis.add(ch,data,i,end,col);
      // A sub-millisecond index keeps moving cameras cheap. At each pixel
      // only the two partially covered blocks need to inspect actual PCM.
      for (let j=i; j<end;) {
        const k=Math.floor(j/block);
        const stop=Math.min(end,(k+1)*block);
        let max=fine[k];
        while (j<stop) max=Math.max(max,Math.abs(data[j++]));
        fine[k]=max;
      }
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
  // Source PCM stays owned by the audio cache. Long takes must be releasable
  // on a project change even if the canvas is mounted for the whole session.
  return { peaks, channels, detail, block, bands:analysis.bands, stride, rate:buf.sampleRate, frames:buf.length,
    source:typeof WeakRef === 'function' ? new WeakRef(buf) : null, seconds:buf.duration };
}

// One solid column per visible pixel. Take the peak over its entire interval at low zoom.
function waveform(G, peaks, dx, origin, left, right, y, height, bands, alpha, slot) {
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
    G.rect(x, y - h / 2, w, h, voiceInk(bands,k,peak,slot), alpha);
  }
}

// The canvas records the very same bounds it paints. A repeated phrase can
// be edited independently without rewriting the other repetitions.
export function voiceHit(regions, x, y) {
  for (let i=regions.length-1;i>=0;i--) {
    const r=regions[i];
    if (y<r.top || y>r.bottom || x<r.left || x>r.right) continue;
    const edge=Math.min(10,(r.end-r.start)*.28);
    const middle=Math.abs(y-(r.top+r.bottom)/2)<=Math.min(14,(r.bottom-r.top)*.35);
    const mode=middle && x-r.start<=edge ? 'left' : middle && r.end-x<=edge ? 'right' : 'move';
    return {...r,mode};
  }
  return null;
}

export function previewClip(v, model, dx, fine) {
  const {barS,bars}=model;
  const delta=fine ? Math.round(dx)/(barS*1000)
    : v.mode==='move' ? Math.round(dx/v.width*SPB)/SPB : dx/v.width;
  const min=Math.min(.025/barS,v.to-v.from);
  const limit=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
  if (v.mode==='left') {
    const from=limit(v.from+delta,Math.max(0,v.from-v.skip/barS),v.to-min);
    return {from,to:v.to,skip:Math.max(0,v.skip+(from-v.from)*barS)};
  }
  if (v.mode==='right') {
    const max=Math.min(bars,v.from+(v.seconds-v.skip)/barS);
    return {from:v.from,to:limit(v.to+delta,v.from+min,max),skip:v.skip};
  }
  const shift=limit(delta,-v.from,bars-v.to);
  return {from:v.from+shift,to:v.to+shift,skip:v.skip};
}

export function changeClip(arr,v,next) {
  const lane=arr.tracks.find(t=>t.id===v.id);
  const p=lane?.parts?.[v.index];
  if (!p || lane.stem!==v.track.ref || v.from<p.from || v.from>=p.to) throw new Error('Take cambiata');
  const parts=[];
  if (v.from>p.from+1e-9) {
    // When offset_s is written the engine cuts *every* repeat at p.to.
    // Splitting that part at the grab point would truncate ringing tails.
    if (p.offset_s!=null && v.period && v.seconds-v.skip>v.period*v.barS) {
      for (let b=p.from;b<v.from-1e-9;b+=v.period) {
        const to=Math.min(p.to,b+(v.seconds-v.skip)/v.barS);
        parts.push({...p,from:b,to,length_bars:to-b});
      }
    } else parts.push({...p,to:v.from});
  }
  if (next) {
    const edited={...p,from:next.from,to:next.to};
    if (v.mode!=='move' || p.offset_s!=null || v.to>v.until+1e-9) {
      // Explicit bounds also keep an overlapping tail a single occurrence.
      edited.length_bars=next.to-next.from;
      edited.offset_s=next.skip;
    } else if (p.from===v.from && p.to===v.until) {
      // Keep any end padding on a plain move, unless it would cross the song end.
      edited.to=Math.min(arr.bars,next.from+(p.to-p.from));
    }
    parts.push(edited);
  }
  if (v.until<p.to-1e-9) parts.push({...p,from:v.until});
  lane.parts.splice(v.index,1,...parts);
  return arr;
}

export function createVoiceLanes(onWaveChange = () => {}) {
  const cache = new Map();
  const plans = new WeakMap();
  let activeProject, lastModel;
  function wave(services, ref, project) {
    if (activeProject!==project) {
      cache.clear();
      activeProject=project;
    }
    const key = ref;
    const existing = cache.get(key);
    const decoded = services.audio?.sampleCached?.(ref,project);
    // A live draft may arrive before its stem. Replace a failed read or an
    // RMS fallback as soon as the sampler has the actual decoded recording.
    if (decoded && (existing?.failed || existing?.estimate ||
        (existing?.source && existing.source.deref() !== decoded))) cache.delete(key);
    if (!cache.has(key)) {
      const entry = {};
      cache.set(key, entry);
      loadWave(services, ref, project).then(data => Object.assign(entry, data),
        () => { entry.failed = true; }).then(onWaveChange);
    }
    return cache.get(key);
  }

  return function draw(G, { L, cam, st, sel, state, shift, regions, mouse }, model, services, now, hover, layer = 'all') {
    if (model!==lastModel) {
      // Retain a shared take while its timing changes, release replaced takes.
      const refs = new Set(model.tracks.map(t=>t.ref));
      for (const [ref,entry] of cache) if (!refs.has(ref) || entry.failed) cache.delete(ref);
      lastModel=model;
    }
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
      const ink = (row.slot ?? rec?.slot) === 2 ? GREEN : RED;
      const alpha = track ? state(track).alpha : 1;
      const height = Math.max(1, h - Math.min(6,h*.18));
      const top = y - height / 2;
      const label = rec ? ({ waiting: 'MIC', count: 'CONTO', recording: 'REC', saving: 'SALVO' })[rec.phase] : voiceLabel(row.slot).toUpperCase();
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
      function clip(view,region=null,data=null,plan=null) {
        const {from,to,skip}=view;
        const height = (h - Math.min(6,h*.18)) / (plan?.layers || 1);
        const top = row.y - (h - Math.min(6,h*.18))/2 + (region?.layer || 0)*height;
        const y = top + height/2;
        const start=at(from), end=at(to);
        const left=Math.max(L.gridL,start), right=Math.min(L.gridR,end);
        if (!(right>left)) return;
        const bounds={start,end,left,right,top,bottom:top+height};
        if (region && regions && !st.voiceRec) regions.push({...region,...bounds,slot:row.slot,width:barW});
        const hot=region && (shift ? shift.id===track.id && shift.index===region.index && shift.from===region.from
          : mouse && mouse.x>=left && mouse.x<=right && mouse.y>=top && mouse.y<=top+height);
        G.rect(left,top,right-left,height,ink,(hot ? .27 : .15)*alpha);
        if (!region) {
          waveform(G,rec.peaks,barW/64,start,left,right,y,height*.94,rec.spectrum?.bands,alpha,row.slot);
          return;
        }
        if (data.peaks) {
          const key=[barW,left-start,right-left,from,to,skip].join('/');
          let picture=plan.pictures.get(region);
          if (picture?.key!==key) {
            const hit=view===region ? region.hit : {...region.hit,start:from*model.barS,
              dur:(to-from)*model.barS,offset_s:skip,fade:(to-from)*model.barS+skip<data.seconds ? .004 : 0};
            picture=projectVoice(data,hit,plan.levels,model.barS,barW/model.barS,left-start,right-left);
            picture.key=key;
            plan.pictures.set(region,picture);
          }
          for (let i=0;i<picture.peaks.length;i++) {
            const peak=picture.peaks[i];
            if (!peak) continue;
            const size=Math.max(1,Math.min(1,peak)*height*.94);
            const ink=voiceInk(data.bands,picture.bands[i],peak,row.slot);
            G.rect(left+i,y-size/2,Math.min(1,right-left-i),size,ink,alpha);
          }
        }
        const edge=hot ? T.arancio : ink;
        const opacity=hot ? 1 : .65*alpha;
        const grip=Math.min(18,height*.45);
        for (const [x,dir] of [[start,1],[end,-1]]) if (x>=L.gridL && x<=L.gridR) {
          G.line(x,top,x,top+height,edge,opacity,hot?2:1);
          if (end-start>=8 && !st.voiceRec) {
            const gx=x+dir*Math.min(4,(end-start)*.2);
            // The waveform often fills the entire grip on a short, loud syllable.
            G.line(gx,y-grip/2-1,gx,y+grip/2+1,T.nero,.82,4);
            G.line(gx,y-grip/2,gx,y+grip/2,T.crema,hot ? 1 : .8,hot ? 2 : 1.5);
          }
        }
        if (hot) for (const yy of [top+1,top+height-1]) G.line(left,yy,right,yy,edge,1,2);
      }
      if (draft) {
        const start = at(draft.from);
        const hot = hover?.slot === row.slot;
        const label = `${voiceLabel(row.slot)} · da battuta ${draft.from}`;
        if (height >= 32 && L.gridW >= 160) {
          G.text(L.gridL + 10, y - 11, label, { color: ink, size: 11 });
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
        clip(rec);
      } else {
        const data = wave(services, track.ref, st.project?.p);
        let plan=plans.get(track);
        if (!plan || plan.data!==data || plan.seconds!==data.seconds || plan.model!==model) {
          plan={...voiceClips(track,model,data.seconds),seconds:data.seconds,model,data,
            levels:voiceLevels(track),pictures:new Map()};
          plans.set(track,plan);
        }
        for (const region of plan.clips) {
          const moving=shift?.id===track.id && shift.index===region.index && shift.from===region.from;
          clip(moving ? shift.preview : region,region,data,plan);
        }
        if (!data.peaks && h > 36 && L.gridW > 160) G.text(L.gridL + 10, y - 10, data.failed ? 'Onda non disponibile' : 'Leggo la voce…', { size: 11, color: ink });
      }
      if (layer !== 'backing') cursor(row);
    }

    for (const group of L.rows) if (group.voice) for (const row of group.members || [group]) {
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
      const live=st.voiceRec?.spectrum;
      monitorMix(monitor,st.playing,services.audio?.mixPeaks,live && {data:live,slot:st.voiceRec.slot});
    }
    if (L.live) lane(L.live, null, st.voiceRec);
  };
}
