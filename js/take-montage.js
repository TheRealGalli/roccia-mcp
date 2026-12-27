import { clone } from './model.js';
import { setVoiceTake } from './linee-voce.js';
import { pyRound } from './model-split.js';
import { planStem, stemPlacements, stemWindow, stemFadeAt } from './audio.js';

// Existing montage recipes follow the same source offsets as live playback.
export function takePCM(take, buffer, model, from, to) {
  const sr = buffer.sampleRate;
  const start = pyRound(from * sr);
  const length = pyRound(to * sr) - start;
  if (!(length > 0) || !take.parts?.length) throw new Error('Intervallo della take non valido.');
  const pcm = Array.from({length:Math.min(2, buffer.numberOfChannels)}, () => new Float32Array(length));
  if (take.parts.some(p=>!(p.from>=0 && p.from<p.to && p.to<=model.bars) ||
      (p.length_bars!=null && !(p.length_bars>0)))) throw new Error('Parti vocali non valide.');
  const loops = stemPlacements(take.parts, model.barS, buffer.duration);
  for (const hit of planStem(loops, buffer.duration, model.bars * model.barS)) {
    const placement = stemWindow(hit, sr, buffer.length);
    const at = placement.start - start;
    const { skip, length: n } = placement;
    for (let c = 0; c < pcm.length; c++) {
      const samples = buffer.getChannelData(c);
      for (let i = Math.max(0, -at); i < Math.min(n, length-at); i++) {
        const gain = stemFadeAt(placement, i);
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

// A unique placement may be edited directly in source coordinates, keeping
// its trims, gain and unplayed tail. For loops / comps, expand the exact
// performance once. Otherwise changing one word would change every repeat.
export function voiceTimeline(take,buffer,model) {
  const {sampleRate:rate,length,numberOfChannels:count}=buffer;
  if (count<1 || count>2) throw new Error('Serve una voce mono o stereo.');
  if (!take.parts?.length || take.parts.some(p=>!(p.from>=0 && p.from<p.to && p.to<=model.bars) ||
      (p.length_bars!=null && !(p.length_bars>0)))) throw new Error('Parti vocali non valide.');
  const placements=stemPlacements(take.parts,model.barS,buffer.duration);
  const hits=planStem(placements,buffer.duration,model.bars*model.barS);
  if (!hits.length) throw new Error('La take non contiene audio in questo brano.');
  const windows=hits.map(h=>stemWindow(h,rate,length));
  const start=windows[0].start, end=Math.max(...windows.map(w=>w.start+w.length));
  if (end<=start || (end-start)*count>60e6) throw new Error('Durata della take non supportata.');
  const flat=hits.length!==1;
  const pcm=flat ? takePCM(take,buffer,model,start/rate,end/rate) :
    Array.from({length:count},(_,i)=>buffer.getChannelData(i));
  const origin=flat ? start : start-windows[0].skip;
  const first=placements[hits[0].i].bar;
  const last=take.parts.reduce((n,p)=>Math.max(n,p.to),first);
  const parts=flat ? [{from:first,to:last,length_bars:last-first}] : take.parts;
  function range(from,to) {
    const a=pyRound(from*rate), b=pyRound(to*rate);
    if (!(a>=start && b<=end && a<b)) throw new Error('Controlla inizio e fine della frase.');
    const dry=pcm.map(ch=>ch.subarray(a-origin,b-origin));
    return {
      dry,
      replace(wet) {
        if (wet.length!==count || wet.some(ch=>ch.length!==b-a)) throw new Error('Durata della correzione non valida.');
        return pcm.map((ch,c)=>{
          const copy=ch.slice();
          copy.set(wet[c],a-origin);
          return copy;
        });
      },
    };
  }
  return {rate,flat,parts,range,from:start/rate,to:end/rate};
}
