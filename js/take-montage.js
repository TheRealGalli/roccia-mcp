import { clone } from './model.js';
import { setVoiceTake } from './linee-voce.js';
import { planStem, stemPlacements } from './audio.js';

// Existing montage recipes follow the same source offsets as live playback.
export function takePCM(take, buffer, model, from, to) {
  const sr = buffer.sampleRate;
  const start = Math.round(from * sr);
  const length = Math.round(to * sr) - start;
  if (!(length > 0) || !take.parts?.length) throw new Error('Intervallo della take non valido.');
  const pcm = Array.from({length:Math.min(2, buffer.numberOfChannels)}, () => new Float32Array(length));
  if (take.parts.some(p=>!(p.from>=0 && p.from<p.to && p.to<=model.bars) ||
      (p.length_bars!=null && !(p.length_bars>0)))) throw new Error('Parti vocali non valide.');
  const loops = stemPlacements(take.parts, model.barS, buffer.duration);
  for (const hit of planStem(loops, buffer.duration, model.bars * model.barS)) {
    const at = Math.round(hit.start * sr) - start;
    const skip = Math.round((hit.offset_s || 0)*sr);
    const n = Math.min(buffer.length-skip, Math.round(hit.dur * sr));
    const fade = Math.round(hit.fade * sr);
    for (let c = 0; c < pcm.length; c++) {
      const samples = buffer.getChannelData(c);
      for (let i = Math.max(0, -at); i < Math.min(n, length-at); i++) {
        const gain = i >= n-fade ? Math.max(0, (n-1-i)/Math.max(1,fade-1)) : 1;
        pcm[c][at+i] += samples[i+skip] * hit.gain * gain;
      }
    }
  }
  return pcm;
}

// Seconds refer to the song, including any silence before the first phrase.
// A short complementary fade avoids a step even for phase-aligned takes.
export function spliceTake(pcm, source, step, sr, origin) {
  const { action, from, to } = step;
  const a = Math.round(from*sr) - Math.round(origin*sr);
  const b = Math.round(to*sr) - Math.round(origin*sr);
  const length = pcm[0].length;
  if (!(a>=0 && b>a && b<=length) || !['cut','keep','replace'].includes(action)) {
    throw new Error('Seleziona un intervallo valido.');
  }
  if (action==='replace' && (!source?.length || source[0].length!==b-a ||
      !source.some(ch=>ch.some(x=>Math.abs(x)>1e-7)))) {
    throw new Error('Nessuna voce in questo punto della take scelta.');
  }
  const fade = Math.max(1, Math.min(Math.round(sr*.006), Math.floor((b-a)/2)));
  const out = pcm.map(ch=>ch.slice());
  if (source?.length===2 && out.length===1) out.push(out[0].slice());
  for (let c=0; c<out.length; c++) {
    const ch=out[c];
    if (action==='keep') {
      ch.fill(0,0,a);
      ch.fill(0,b);
    }
    for (let i=a; i<b; i++) {
      const f=Math.min(1, a===0 ? 1 : (i-a)/fade, b===length ? 1 : (b-1-i)/fade);
      if (action==='keep') ch[i]*=f;
      else ch[i]+=((action==='replace' ? (source[c] || source[0])[i-a] : 0)-ch[i])*f;
    }
  }
  return out;
}

export function saveMontage(arr, id, file, recipe) {
  const take={stem:file, parts:clone(recipe.parts)};
  const next=setVoiceTake(arr,id,null,take);
  next.meta.voice_edits={...next.meta.voice_edits,[file]:clone(recipe)};
  return next;
}
