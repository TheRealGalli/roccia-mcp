// Match a library sound to one playable line without decoding the entire bank.
import { trackAudible, planSound, rateFor, eventRules, automationAt, songEndOf, hitsInSpan, CHASE } from './audio.js';
import { inRegion } from './montaggio.js';
import { guessRole } from './costellazione-geo.js';
import { layerTonic } from './frase.js';
import { scoreEvents } from './spartito.js';
import { soundPlan } from './selezione-suono.js';
import { splitTrackId, splitHits, trackHitCells, volumeDip } from './model-split.js';
import { barSeconds, trackEvents, edit } from './model.js';

export function profile(item, track) {
  const ref = item.ref || track?.ref;
  const guess = guessRole(ref, item, item);
  const hint = guessRole(track?.id);
  const category = guess.categoria || hint.categoria;
  let raw = item.role || item.subcategory || guess.ruolo || hint.ruolo || category || '';
  if (['drums','perc','music','fx','synth'].includes(raw)) {
    const path = guessRole(ref);
    raw = item.subcategory || hint.ruolo || path.ruolo || raw;
  }
  const role = raw.toLowerCase().replaceAll('-', '_').replace(/^(piatt[io]|cymbals?)(?=_|$)/, 'cymbal');
  const name = [role, item.subcategory, item.name, item.description, ref?.split('/').pop()].join(' ')
    .toLowerCase().replaceAll('_', ' ');
  let family;
  // 'Scream Lead' is still a synth. Respect a corrected category on an
  // upload even when its original filename contains a vocal cue.
  if (item.kind==='loop') return {family:'accent',category,role,group:'loop',rooted:false};
  const shout = /\b(shouts?|screams?|yells?|url[ioa]|grid[ioa])\b/.test(name);
  if ((category === 'vocal' && (shout || !Number.isFinite(item.root_midi))) ||
      (!category && shout)) family = 'accent';
  else if (/^(kick|snare|clap|hat|hihat|hi_hat|shaker|rim|tom|cymbal|crash|ride|perc|drums)(_|$)/.test(role) ||
      category === 'drums' || category === 'perc') family = 'drums';
  else if (['fx','ambience','foley'].includes(category) || track?.bus === 'fx') family = 'fx';
  else if (/^(808|bass|sub)(_|$)/.test(role) || category === 'bass' || ['bass','basso'].includes(track?.bus)) family = 'bass';
  else if (category || Number.isFinite(item.root_midi) || ['music','musica'].includes(track?.bus)) family = 'music';
  else if (track?.bus === 'drums') family = 'drums';
  const group = role.replace(/^(hi_?hat|hat)(_|$).*/, 'hat').replace(/^hit$/, 'impact').split('_')[0];
  return { family, category, role, group, rooted:Number.isFinite(item.root_midi) };
}

// Same units as the local similarity index: 12 dB RMS across the seven
// measured bands and a factor of four in length each count as one unit.
// The map's brightness and duration axes are a fallback for older packs.
function geometry(a, b) {
  let color = 1, duration = 1;
  if (a.bands?.length === 7 && b.bands?.length === 7) {
    let sum = 0;
    for (let i = 0; i < 7; ++i) sum += ((a.bands[i] ?? -60) - (b.bands[i] ?? -60)) ** 2;
    if (Number.isFinite(sum)) color = Math.sqrt(sum / 7) / 12;
  } else if (Number.isFinite(a.x) && Number.isFinite(b.x)) color = 3 * Math.abs(a.x - b.x);
  if (a.duration_s > 0 && b.duration_s > 0) duration = Math.abs(Math.log2(a.duration_s / b.duration_s)) / 2;
  else if (Number.isFinite(a.y) && Number.isFinite(b.y)) duration = 3 * Math.abs(a.y - b.y);
  return Math.hypot(color, duration);
}

// Count attacks, not notes: a chord is one placement. Also measure occupied
// bars separately so that a dense roll in one bar isn't mistaken for a rare hit.
function rhythm(events, from, to, cursor = null) {
  let wait = Infinity;
  let count = 0, bars = 0, last = -Infinity, lastBar = -1;
  let written = false, reverse = false;
  for (const e of events) {
    const at = e.bar + e.step / 16;
    if (!(e.vel > 0) || (e.align_end ? at <= from || at > to : at < from || at >= to)) continue;
    written ||= e.note != null;
    reverse ||= e.align_end;
    if (at === last) continue;
    last = at;
    // While playing, favour an upcoming accent over a long wait. Allow
    // for the sampler's lookahead and count the attack across a loop seam.
    if (Number.isFinite(cursor)) {
      const delta = at - cursor;
      wait = Math.min(wait,delta >= .0625 ? delta : delta + (to-from));
    }
    count++;
    const bar = Math.floor(at);
    if (bar !== lastBar) { bars++; lastBar = bar; }
  }
  return { count, reverse, written, wait, density: count / (to - from), busy: count / Math.max(1, bars) };
}

function compatibility(a, b, r, distance) {
  if (a.category==='ir') return !b.scored && !r.reverse && b.family!=='bass' ? (['clap','snare'].includes(b.group) ? 96 : 45) : 0;
  if (b.scored) return a.family===b.family && a.rooted ? 99 : 0;
  if (r.reverse && a.role !== b.role && !['build','riser','reverse','whoosh'].includes(a.group)) return 0;
  if (a.family === 'accent') {
    if (r.busy > 3 || r.density > 2 || r.written) return 0;
    if (b.family === 'accent') return 85;
    if (['clap','impact','cymbal','crash','ride'].includes(b.group)) return 65;
    if (b.family === 'fx' || ['snare','rim','perc'].includes(b.group)) return 45;
    return 0;
  }
  if (a.role && a.role === b.role) return 90;
  if (a.group && a.group === b.group) return 78;
  if (a.family && a.family === b.family) {
    if (a.family === 'drums' && (a.group === 'kick' || b.group === 'kick')) return 0;
    return a.category && a.category === b.category ? 59 : 46;
  }
  // A sparse accent can carry the song tonic. Never overwrite a bass
  // melody, a busy hi-hat or a pitched kick to make room for a keyboard.
  if (['music','fx'].includes(a.family) && !r.written && r.busy <= 3 && r.density <= 2 &&
      (b.family === 'fx' || ['clap','rim','perc','snare'].includes(b.group))) return 32;
  return !a.family && distance < .75 ? 25 : 0;
}

function scoreRole(a,b,r,distance,opts) {
  const fit = compatibility(a,b,r,distance);
  if (!fit || !opts.restrict) return fit;
  // A melody can borrow a clap in Auto. In an isolated rhythm section
  // keep it a rhythm section, including sparse vocal accents and effects.
  if (fit===32 && a.family==='music') return 0;
  if (a.family==='drums' && b.family==='drums' && fit<78) {
    const group = g => ['snare','clap','rim'].includes(g) ? 'backbeat' :
      ['hat','shaker','cymbal','crash','ride'].includes(g) ? 'high' : g;
    if (group(a.group)!==group(b.group) && ![a.group,b.group].some(g=>['perc','drums'].includes(g))) return 0;
  }
  return fit;
}

function playbackBars(model,loop) {
  const end=songEndOf(model)/model?.barS;
  return loop ? [loop[0],Math.min(loop[1],end)] : [0,end];
}

// Piecewise linear volume can peak only on a breakpoint or a window edge.
function silentWindow(track,from,to) {
  const lanes=(track.automation || []).filter(a=>a.type==='volume' && a.points?.length);
  if (!lanes.length) return false;
  const muted=bar=>lanes.reduce((db,a)=>db+automationAt(a.points,bar),0)<=-60;
  return muted(from) && muted(to) && lanes.every(a=>a.points.every(([bar])=>
    bar<=from || bar>=to || muted(bar)));
}

// Build once for a whole cloud. The bank filter only needs an eligible
// destination, not a complete distance ranking for every sound at each key.
export function matchRows(model, opts={}) {
  const [from,to] = playbackBars(model,opts.loop);
  const info = ref => ({ ...opts.catalog?.get(ref), ...opts.soundInfo?.(ref) });
  const rows=[];
  if (to>from) for (const t of model?.tracks || []) {
    if (!t.ref || (opts.ids && !opts.ids.has(t.id)) ||
        !trackAudible(t,opts.mute,opts.solo) || silentWindow(t,from,to)) continue;
    if (t.kind==='stem') {
      const events=opts.notes?.get(t.id);
      if (!events?.length) continue;
      const r=rhythm(events,from,to);
      if (r.count) rows.push({t,r,events,other:{},b:{family:['bass','basso'].includes(t.bus)?'bass':'music',scored:true}});
      continue;
    }
    if (t.kind!=='sound') continue;
    const r=rhythm(t.events,from,to);
    if (!r.count) continue;
    const entry=model.arr?.sounds?.[t.soundKey];
    const other={role:t.role,root_midi:t.root_midi,...entry,...info(t.ref),ref:t.ref};
    rows.push({t,r,other,b:profile(other,t)});
  }
  const accepts = item => {
    if (!item?.ref) return false;
    // Outside automatic routing an ambiguous tie requires an explicit choice.
    // Search results can also carry less metadata than their catalog entry.
    if (!opts.inContext) return !!choose(item);
    const sample={...info(item.ref),...item};
    const a=profile(sample);
    return a.category!=='loop' && rows.some(({b,r,other})=>
      scoreRole(a,b,r,a.family ? Infinity : geometry(sample,other),opts)>0);
  };
  function choose(item,time=opts.time) {
    if (!item?.ref) return null;
    const sample={...info(item.ref), ...item};
    const a=profile(sample);
    if (a.category==='loop') return null;
    const cursor=Number.isFinite(time) && model?.barS>0 ? time/model.barS : null;
    const inRange=cursor!==null && cursor>=from && cursor<to;
    let best=null, score=-Infinity, tied=false;
    for (const {t,r:base,b,other,events} of rows) {
      const r=inRange ? rhythm(events || t.events,from,to,cursor) : base;
      const distance = geometry(sample, other);
      const fit = scoreRole(a, b, r, distance, opts);
      if (!fit) continue;
      const accent = a.family === 'accent' || fit === 32;
      // Favour a recurring part over a one-bar fill with the same sample.
      // Shouts and auxiliary accents need the opposite: room between entries.
      const rhythmFit = accent ? -6 * r.density - 2 * (r.busy - 1) : 6 * r.density / r.busy;
      const length = Math.min(sample.duration_s ?? 0, t.max_s ?? Infinity);
      const overlap = Math.max(0, length * r.busy / model.barS - 1);
      const upcoming = accent ? 24 * Math.max(0, Math.min(1, 2-r.wait)) : 0;
      // A scored drone may be tens of bars away. Prefer a bass or melody
      // actually due in this section when comparing compatible instruments.
      const imminent = opts.inContext && r.wait <= .55 ? 40 : 0;
      const silence = opts.inContext && inRange && !accent && r.wait>1
        ? Math.min(95,(r.wait-1)*35) : 0;
      // Keep pitched sounds on written melodies even when a clap is nearer.
      const melody = a.rooted && a.family==='music' && r.written && b.family==='music';
      const affinity = melody ? 90 + (/lead|pluck|solo|counter/.test(t.id) ? 16 : 0) +
        (a.group && t.id.startsWith(a.group) ? 12 : 0) + (r.wait<1.5 ? 12 : 0) : 0;
      // A long build must reach the downbeat, not a short gated hiss.
      const sweep = a.family==='fx' && ['build','riser','reverse'].includes(a.group);
      const align = sweep && r.reverse ? 110 : 0;
      const value = align + affinity + imminent - silence + fit + 24 / (1 + distance) + rhythmFit + upcoming - Math.min(20, 6 * overlap);
      if (value > score) { best = t; score = value; tied = false; }
      else if (value === score && t.ref === best.ref) tied = true;
    }
    return tied && !opts.inContext ? null : best;
  }

  // An explicit choice can cross families. Keep the clock, note and reverse
  // constraints even when the automatic timbre match would have scored zero.
  function alternatives(item,time) {
    if (!item?.ref) return [];
    const a=profile({...info(item.ref),...item});
    const cursor=Number.isFinite(time) && model?.barS>0 ? time/model.barS : null;
    const result=[];
    for (const {t,r,b,events} of rows) {
      if (a.category==='ir' || r.reverse) {
        if (!compatibility(a,b,r,Infinity)) continue;
      } else if (b.scored || r.written) {
        if (!a.rooted || (b.scored || b.family==='music' || b.family==='bass') &&
            ['drums','fx','accent'].includes(a.family)) continue;
      }
      const wait=cursor==null ? 0 : rhythm(events || t.events,from,to,cursor).wait;
      result.push({id:t.id,wait});
    }
    return result;
  }

  return {accepts,choose,alternatives};
}

export function chooseTarget(model,item,opts={}) {
  return matchRows(model,opts).choose(item);
}

/** After edit.setSound: only supply missing pitches on an unpitched accent
 * pattern. A beat and the following attack bound an otherwise ungated note.
 * Existing note lengths, positions, gain, swing and automation are untouched. */
export function adaptReplacement(arr, id, item) {
  const row = arr.tracks.find(t => t.id === id);
  if (!row?.sound || row.stem || !item || !(arr.bpm > 0)) return arr;
  const { family, category } = profile(item);
  if (!['music','bass','accent'].includes(family)) return arr;
  // Shouts still go on rare accents, but a measured pitch can follow the
  // tonic. An unpitched shout keeps its original playback speed.
  const note = layerTonic(arr.key, item.root_midi, family === 'accent' ? 'vocal' : category);
  if (note == null) return arr;
  const r = rhythm(trackEvents(arr, row), 0, arr.bars ?? Infinity);
  if (!r.count || r.written || r.reverse || r.busy > 4) return arr;
  const parts = row.parts.map(part => {
    if ((part.max_s ?? row.max_s) != null || part.hits?.some(h => h[4] > 0)) return part;
    return { ...part, max_s: barSeconds(arr.bpm) / 4, choke: true };
  });
  return { ...arr, tracks: arr.tracks.map(t => t === row ? { ...row, note, parts } : t) };
}

// A stem is only replaceable when the composer supplied its own part.
// Never infer notes from a vocal, an audio loop, or a filename alone.
export function melodicParts(score,model,from=0,to=model?.bars) {
  const notes=new Map();
  if (score || model?.arr?.meta?.roccia_live?.stem_notes) for (const t of model?.tracks || []) {
    if (t.kind!=='stem' || !['music','bass','musica','basso'].includes(t.bus)) continue;
    const events=scoreEvents(score,t,model,from,to);
    if (events.length) notes.set(t.id,events);
  }
  return notes;
}

// The same projected arrangement is auditioned and committed. Other notes,
// buses, automation, and the original WAV on disk stay intact.
export function contextualSwap(model,id,item,options,notes,time,loop) {
  const track=model?.byId?.get(id);
  if (!track) return null;
  if (item.category==='ir' && track.kind==='sound') {
    // Listen through the room, never trigger the impulse as a drum hit.
    const arr=edit.setAutomationConst(model.arr,id,'reverb',.46);
    const send=arr.tracks.find(t=>t.id===id).automation.find(a=>a.type==='reverb');
    send.reverb={ir:item.ref,tail_s:3};
    return {arr,id,events:track.events,ir:true};
  }
  const events=notes?.get(id);
  if (track.kind==='stem') {
    if (!events?.length || !Number.isFinite(item.root_midi)) return null;
    const hits=events.map(e=>[e.bar,e.step,e.vel,e.note,e.max_s/model.stepS]);
    const old=model.arr.tracks.find(t=>t.id===id);
    const {stem, ...row}=old;
    const arr={...model.arr,tracks:model.arr.tracks.map(t=>t!==old ? t :
      {...row,sound:null,parts:[{hits}],gain_db:Math.min(-8,track.gain_db-3)})};
    const next=edit.setSound(arr,id,item.ref,options);
    next.meta={...next.meta,roccia_midi:{...next.meta?.roccia_midi,[id]:{stem,parts:old.parts,score:'compose/notes.mid'}}};
    return {arr:next,id,events};
  }
  if (profile(item).family!=='accent') return null;
  const [from,to]=playbackBars(model,loop);
  const attacks=track.events.filter(e=>e.vel>0 && !e.align_end && e.t>=from*model.barS && e.t<to*model.barS);
  if (!attacks.length) return null;
  const anchor=attacks.find(e=>e.t>=(time || 0)+.08) || attacks[0];
  const spacing=item.kind==='loop' ? Math.max(2,Math.ceil((item.duration_s||0)/model.barS)) : 2;
  const selected=[anchor];
  let edge=anchor.t;
  for (const e of attacks) if (e.t-edge>=spacing*model.barS-.001) { selected.push(e); edge=e.t; }
  edge=anchor.t;
  for (let i=attacks.length-1;i>=0;i--) if (edge-attacks[i].t>=spacing*model.barS-.001) {
    selected.unshift(attacks[i]); edge=attacks[i].t;
  }
  const row=model.arr.tracks.find(t=>t.id===id);
  if (selected.length>=trackHitCells(row).size) return null;
  const child=splitTrackId(model.arr,id);
  const split=splitHits(model.arr,id,selected);
  const next=adaptReplacement(edit.setSound(split,child,item.ref,options),child,item);
  return {arr:next,id:child,events:selected,parents:new Map([[child,id]])};
}

// A scope chosen in the library always belongs to the auditioned row.
// Bars are half-open. Never change another row sharing the same sample.
export function scopedSound(model,trial,bars=null) {
  const {id,sound,options,swap}=trial;
  const source=model.arr.tracks.find(t=>t.id===id);
  if (!source) return null;
  if (bars && bars[0]===0 && bars[1]>=model.bars) bars=null;
  if (!bars && swap && !swap.parents) return {arr:swap.arr,id};
  if (source.stem) {
    // A rendered part is only replaceable if the project supplied its MIDI.
    if (!bars || !swap) return null;
    const notes=swap.events?.filter(e=>e.bar>=bars[0] && e.bar<bars[1]);
    if (!notes?.length) return null;
    const dest=splitTrackId(model.arr,id);
    const played=swap.arr.tracks.find(t=>t.id===id);
    const hits=notes.map(e=>[e.bar,e.step,e.vel,e.note,
      Math.min(e.max_s/model.stepS,(bars[1]-e.bar)*16-e.step)]);
    const child={...played,id:dest,parts:[{hits}]};
    const original={...source,automation:volumeDip(source.automation,...bars)};
    const arr={...model.arr,sounds:swap.arr.sounds,
      tracks:model.arr.tracks.flatMap(t=>t===source ? [original,child] : [t])};
    return {arr,id:dest};
  }
  const plan=soundPlan(model.arr,id,bars ? {tracks:[id],scope:'zona',bars} : null);
  const dest=plan.ids[0];
  if (!dest) return null;
  if (swap?.ir) {
    const arr=edit.setAutomationConst(plan.arr,dest,'reverb',.46);
    const send=arr.tracks.find(t=>t.id===dest).automation.find(a=>a.type==='reverb');
    send.reverb={ir:sound.ref,tail_s:3};
    return {arr,id:dest};
  }
  const arr=edit.setSound(plan.arr,dest,sound.ref,options);
  return {arr:trial.adapt ? adaptReplacement(arr,dest,sound) : arr,id:dest};
}

// Use actual scheduled starts (including reverse sounds), never the position
// of a convenient bar in the global mix. Score complete musical windows.
export function bestExcerpt(track,model,sound,loop,at=0,duration,onset=0) {
  const B=model.barS;
  if (!track?.events?.length || !(B>0)) return null;
  const startS=loop ? loop[0]*B : 0, songEnd=songEndOf(model);
  const endS=loop ? Math.min(loop[1]*B,songEnd) : songEnd;
  if (!(endS>startS)) return null;
  const family=profile(sound,track).family;
  const melodic=['music','bass'].includes(family) && track.events.some(e=>e.note!=null);
  const hits=planSound(track.events,{bufDur:duration || sound.duration_s || .5,
    root_midi:track.root_midi ?? sound.root_midi, endS:songEnd,
    rules:e=>eventRules(track,e,model.arr?.tracks?.[track.index],model.stepS)});
  const volume=volumeCurve(track,0);
  const bars=new Map();
  // The transport can resume a long swell already under way at the loop
  // boundary. A short tail that the scheduler drops is not a playable cue.
  for (const {hit:h,offset} of hitsInSpan(hits,startS,endS,CHASE)) {
    const stop=Math.min(endS,h.start+h.dur);
    if (h.gain<=0 || (stop-h.start)*h.rate<=onset) continue;
    const start=h.start+offset, bar=Math.floor(start/B);
    const pos=(h.start+Math.max(offset,onset/h.rate))/B;
    const level=volume ? volume(pos,stop/B) : 1;
    if (!(level>0)) continue;
    if (!bars.has(bar)) bars.set(bar,{start,end:0,weight:0,notes:new Set()});
    const bucket=bars.get(bar);
    bucket.weight+=h.gain*Math.min(1,level);
    bucket.end=Math.max(bucket.end,stop);
    bucket.notes.add(track.events[h.i].note);
  }
  const span=melodic ? 8 : family==='drums' ? 2 : 4;
  let best=null, max=-Infinity;
  for (const [bar,first] of bars) {
    let end=0, score=0;
    const notes=new Set();
    for (let b=bar;b<bar+span;b++) {
      const row=bars.get(b);
      if (!row) continue;
      end=Math.max(row.end,end);
      score+=1+Math.sqrt(row.weight);
      for (const note of row.notes) notes.add(note);
    }
    if (melodic) score+=notes.size*.6 + (bar%4===0 ? 1 : 0) + (!bars.has(bar-1) ? 1 : 0);
    score-=Math.min(1,Math.abs(at-first.start)/(B*model.bars))*.1;
    if (score<=max) continue;
    max=score;
    best={start:Math.max(startS,first.start-.10),end:Math.min(endS,Math.max(first.end,(bar+span)*B),end+.25)};
  }
  return best;
}

// V9. These functions rank the playable, licensed descriptors already filtered
// by orchestra. They never broaden automatic eligibility or touch a project.
export const affinityModes = Object.freeze({
  simili:'Simili', compatibili:'Compatibili', inaspettati:'Inaspettati',
});

// A row belongs to one immutable planner. Keep its analysis out of the
// saved arrangement and reuse it across mode changes, searches and hovers.
const affinityContexts = new WeakMap();
const unit = x => Math.max(0, Math.min(1, x));
const positive = n => Number.isFinite(n) && n > 0;
const measured = d => Array.isArray(d?.item.bands) && d.item.bands.length===7 &&
  d.item.bands.every(Number.isFinite) && d.item.bands.some(db=>db>-60);

// A sample played an octave up will occupy different bands. Project each
// geometric centre (sounds/_measure.py) onto its two neighbours in log Hz.
// Tone uses the phrase mean. For overlap the same projection is applied
// separately to each simultaneous note on both sides of the comparison.
const edges=[20,45,70,110,200,500,2000,20000];
const centres=edges.slice(1).map((right,i)=>6*Math.log2(edges[i]*right));
const projections=new WeakMap();
function project(src,offset,out,transpose=false) {
  for (let i=0;i<7;i++) {
    const centre=centres[i]+offset;
    let j=0;
    while (j<6 && centres[j]<centre) j++;
    const left=j ? unit((centres[j]-centre)/(centres[j]-centres[j-1])) : 0;
    if (transpose) {
      out[i]+=(j ? src[j-1]*left : 0)+src[j]*(1-left);
    } else {
      if (j) out[j-1]+=src[i]*left;
      out[j]+=src[i]*(1-left);
    }
  }
}
function profileAt(d,shift) {
  const offset=Math.round(shift);
  if (!offset) return d;
  if (!projections.has(d)) projections.set(d,new Map());
  const cache=projections.get(d);
  if (!cache.has(offset)) {
    const color=new Float64Array(7);
    project(d.color,offset,color);
    cache.set(offset,{color,bright:color.reduce((sum,x,i)=>sum+x*i/6,0)});
  }
  return cache.get(offset);
}

function overlapWith(others,profile) {
  let total=0;
  for (let i=0;i<7;i++) total+=others[i]*profile.color[i];
  return total;
}

// Sum weight * min(limit, sampleSeconds * stretch) over the phrase.
// Each note saturates at limit/stretch. Store the saturated prefix and
// the remaining slope so a full bank needs no per-candidate note scan.
function durationCurve(notes,field,pitched) {
  const knots=notes.map(n=>{
    const stretch=pitched ? 1/rateFor(n.note,60) : 1;
    return {at:n[field]/stretch,seconds:n.weight*n[field],slope:n.weight*stretch};
  }).sort((a,b)=>a.at-b.at);
  let total=0, slope=0;
  for (const k of knots) k.seconds=total+=k.seconds;
  for (let i=knots.length-1;i>=0;i--) knots[i].slope=slope+=knots[i].slope;
  return x=>{
    let lo=0, hi=knots.length;
    while (lo<hi) {
      const mid=(lo+hi)>>>1;
      if (knots[mid].at<=x) lo=mid+1;
      else hi=mid;
    }
    return (lo ? knots[lo-1].seconds : 0)+(lo<knots.length ? knots[lo].slope*x : 0);
  };
}

function durationProfile(notes) {
  const total=notes.reduce((sum,n)=>sum+n.weight,0);
  for (const n of notes) n.weight/=total;
  const held=notes.reduce((sum,n)=>sum+(n.gated ? n.length*n.weight : 0),0);
  function build(group,pitched) {
    const shared=durationCurve(group,'length',pitched);
    const gated=group.filter(n=>n.gated);
    return {
      played:durationCurve(group,'cap',pitched), shared,
      held:gated.length===group.length ? shared : durationCurve(gated,'length',pitched),
    };
  }
  const tuned=notes.filter(n=>Number.isFinite(n.note));
  const keyed=build(tuned,true);
  const plain=build(notes.filter(n=>!Number.isFinite(n.note)),false);
  let unpitched=tuned.length ? null : plain;
  return (len,root,tonic)=>{
    if (!Number.isFinite(root)) {
      unpitched ??= build(notes,false);
      return {played:unpitched.played(len),shared:unpitched.shared(len),held,covered:unpitched.held(len)};
    }
    // At MIDI 60 the duration is independent of the written note.
    const at60=len/rateFor(60,root), raw=len/rateFor(tonic,root);
    return {played:keyed.played(at60)+plain.played(raw),shared:keyed.shared(at60)+plain.shared(raw),
      held,covered:keyed.held(at60)+plain.held(raw)};
  };
}

// A chord occupies one rhythmic slot, but contributes all its pitches.
function phraseStats(row, ranges, model, levels) {
  const {t, source} = row;
  let mass=0, duration=0, pitches=0, mean=0, variance=0;
  let previous=-Infinity, lastRange=null;
  const gaps=[], notes=[], events=row.events || t.events, endS=songEndOf(model);
  for (const [i,e] of events.entries()) {
    if (!(e.vel>0)) continue;
    const at=e.bar+(e.step ?? 0)/16;
    const window=ranges.find(([lo,hi])=>inRegion(at,e.align_end,lo,hi));
    if (!window) continue;
    const weight=e.vel*(levels?.[i] ?? amplitude(t.gain_db+t.sound_gain_db));
    if (!(weight>0)) continue;
    const gate=positive(e.max_s) ? e.max_s : Infinity;
    const next=e.choke ? events[i+1]?.t : null;
    const cap=e.align_end ? gate : Math.min(gate,endS-e.t,(next ?? Infinity)-e.t);
    if (cap<=1e-6) continue;
    // A scored stem supplies MIDI gates, not one whole stem per note.
    const length=positive(source.len) && t.kind!=='stem'
      ? Math.min(cap,source.len/rateFor(e.note,t.root_midi)) : positive(gate) ? cap : null;
    if (at>previous && window===lastRange) gaps.push((at-previous)*model.barS);
    previous=at;
    lastRange=window;
    if (Number.isFinite(e.note)) {
      const w=weight*(positive(length) ? length : model.stepS);
      const delta=e.note-mean;
      pitches+=w;
      mean+=delta*w/pitches;
      variance+=w*delta*(e.note-mean);
    }
    if (positive(length)) {
      mass+=weight;
      duration+=length*weight;
      notes.push({note:e.note,cap,length,weight,gated:positive(e.max_s)});
    }
  }
  gaps.sort((a,b)=>a-b);
  return {
    pitch:pitches ? mean : null,
    variance:pitches ? variance/pitches : 0,
    duration:mass ? duration/mass : null,
    compareDuration:notes.length ? durationProfile(notes) : null,
    gap:gaps.length ? gaps[Math.floor(gaps.length/2)] : Infinity,
    bpm:model.bpm,
  };
}

const amplitude=db=>db<=-60 ? 0 : 10**(Math.min(12,db)/20);
const lnGain=Math.LN10/20;

// Average linear gain of a straight dB ramp, with the same silence floor
// and ceiling as the ranking. A falling ramp has the same area in reverse.
function ramp(a,b) {
  if (a===b) return amplitude(a);
  const lo=Math.min(a,b),hi=Math.max(a,b);
  if (hi<=-60 || lo>=12) return amplitude(lo);
  const x=Math.max(-60,lo),y=Math.min(12,hi);
  return (Math.exp(x*lnGain)*Math.expm1((y-x)*lnGain)/lnGain+
    Math.max(0,hi-12)*amplitude(12))/(hi-lo);
}

// Sum lanes in dB first. A prefix integral gives the average for any
// subrange in two binary searches, even with breakpoints inside a cell.
function volumeCurve(t,base=t.gain_db+t.sound_gain_db) {
  const lanes=(t.automation || []).filter(a=>a.type==='volume' && a.points?.length)
    .map(a=>a.points.slice().sort((x,y)=>x[0]-y[0]));
  if (!lanes.length) return null;
  const times=[...new Set(lanes.flatMap(points=>points.map(p=>p[0])))].sort((a,b)=>a-b);
  const db=times.map(at=>lanes.reduce((v,points)=>v+automationAt(points,at),base));
  const area=[0],last=times.length-1;
  for (let i=1;i<=last;i++) area.push(area[i-1]+(times[i]-times[i-1])*ramp(db[i-1],db[i]));
  function integral(x) {
    if (x<=times[0]) return (x-times[0])*amplitude(db[0]);
    if (x>=times[last]) return area[last]+(x-times[last])*amplitude(db[last]);
    let i=0, j=last;
    while (j>i+1) {
      const m=(i+j)>>>1;
      if (times[m]<=x) i=m;
      else j=m;
    }
    const width=x-times[i];
    return area[i]+width*ramp(db[i],db[i]+(db[j]-db[i])*width/(times[j]-times[i]));
  }
  return (a,b)=>b>a ? Math.max(0,(integral(b)-integral(a))/(b-a)) : 0;
}

// Keep gate, transposition, choke, reverse and song boundaries in sync
// with playback. Scored stems supply MIDI durations, not one stem per note.
function spans(t,events,d,model,visit) {
  if (t.kind!=='stem' && positive(d?.len)) {
    const hits=planSound(events,{bufDur:d.len,root_midi:t.root_midi,endS:songEndOf(model)});
    for (const h of hits) if (h.gain>0) visit(h.start/model.barS,(h.start+h.dur)/model.barS,h.gain,h.i);
  } else {
    for (const [i,e] of events.entries()) {
      if (!(e.vel>0)) continue;
      const at=e.bar+(e.step ?? 0)/16;
      const dur=positive(e.max_s) ? e.max_s/model.barS : 1/16;
      visit(e.align_end ? at-dur : at,e.align_end ? at : at+dur,e.vel,i);
    }
  }
}

export function automatedLevels(t,events,d,model,ranges) {
  const mean=volumeCurve(t);
  if (!mean) return null;
  const levels=new Float64Array(events.length);
  spans(t,events,d,model,(a,b,vel,i)=>{
    const e=events[i],at=e.bar+(e.step ?? 0)/16;
    const window=ranges.find(([lo,hi])=>inRegion(at,e.align_end,lo,hi));
    if (window) levels[i]=mean(Math.max(a,window[0]),Math.min(b,window[1]));
  });
  return levels;
}

function shiftOf(note,root) {
  return Number.isFinite(note) && Number.isFinite(root) ? Math.round(note-root) : 0;
}

// A bounded 16th-note grid. Keep the target's own spectrum for exact
// subtraction, and its individual note weights for testing replacements.
function activity(t,events,d,ranges,model,resolution,grid,target) {
  const cells=target ? new Map() : null, known=measured(d);
  const mean=volumeCurve(t),fixed=amplitude(t.gain_db+t.sound_gain_db);
  function paint(start,end,vel,index) {
    const note=events[index]?.note ?? null;
    const color=known && profileAt(d,shiftOf(note,t.root_midi)).color;
    for (const [lo,hi] of ranges) {
      const a=Math.max(start,lo),b=Math.min(end,hi);
      if (b<=a) continue;
      for (let i=Math.floor(a*resolution); i<Math.ceil(b*resolution); i++) {
        const left=Math.max(a,i/resolution),right=Math.min(b,(i+1)/resolution);
        const level=vel*(right-left)*resolution*(mean ? mean(left,right) : fixed);
        if (!(level>0)) continue;
        if (target) {
          if (!cells.has(i)) cells.set(i,{bands:new Float64Array(7),level:0,note,chord:null});
          const cell=cells.get(i);
          if (!cell.chord && cell.note!==note) cell.chord=new Map([[cell.note,cell.level]]);
          if (cell.chord) cell.chord.set(note,(cell.chord.get(note) || 0)+level);
          cell.level+=level;
          if (color) for (let j=0;j<7;j++) cell.bands[j]+=color[j]*level;
        } else {
          if (!grid.has(i)) grid.set(i,new Float64Array(7));
          const bands=grid.get(i);
          for (let j=0;j<7;j++) bands[j]+=color[j]*level;
        }
      }
    }
  }
  spans(t,events,d,model,paint);
  if (!events.length && t.kind==='stem') for (const p of t.loops) paint(p.bar,p.toBar,p.gain);
  if (target && known) for (const [i,cell] of cells) {
    if (!grid.has(i)) grid.set(i,new Float64Array(7));
    const bands=grid.get(i);
    for (let j=0;j<7;j++) bands[j]+=cell.bands[j];
  }
  return cells;
}

// A short or quiet rival should not move the ranking as much as a full
// phrase at equal level. Cap its influence separately in each time cell.
function spaceProfile(cells,grid) {
  const byNote=new Map();
  let total=0,shared=0;
  function add(note,weight,bands) {
    if (!byNote.has(note)) byNote.set(note,new Float64Array(7));
    const block=byNote.get(note);
    for (let j=0;j<7;j++) block[j]+=weight*bands[j];
  }
  for (const [i,{level,bands,note,chord}] of cells) {
    total+=level;
    const mix=grid.get(i);
    if (!mix) continue;
    let other=0;
    for (let j=0;j<7;j++) {
      bands[j]=Math.max(0,mix[j]-bands[j]);
      other+=bands[j];
    }
    if (other<=1e-10) continue;
    const norm=Math.max(level,other);
    shared+=level*other/norm;
    if (chord) for (const [pitch,weight] of chord) add(pitch,weight/norm,bands);
    else add(note,level/norm,bands);
  }
  if (!(shared>0)) return null;
  // Transpose the linear projection once per distinct tuning. Each
  // descriptor then costs a single seven-band dot product, chords included.
  const cache=new Map();
  const integral=[...byNote.keys()].every(n=>n==null || Number.isInteger(n));
  return {weight:unit(shared/total),overlap(d,root,tonic=null) {
    // For integer notes round(note-root) == note + round(-root), even
    // at a half step. Keep exact rates for playback and duration.
    const tuning=integral && (tonic==null || Number.isInteger(tonic)) ? -Math.round(-root) : root;
    const key=!Number.isFinite(root) ? null : tonic==null ? tuning : tuning+'/'+tonic;
    if (!cache.has(key)) {
      const bands=new Float64Array(7);
      for (const [note,block] of byNote) project(block,shiftOf(note ?? tonic,root),bands,true);
      cache.set(key,bands);
    }
    return overlapWith(cache.get(key),d)/shared;
  }};
}

export function prepareAffinity(model,bank,rows,loop) {
  if (!rows.length) return;
  const end=songEndOf(model)/model.barS;
  const ranges=(loop?.length ? Array.isArray(loop[0]) ? loop : [loop] : [[0,end]])
    .map(([a,b])=>[Math.max(0,a),Math.min(end,b)]).filter(([a,b])=>a<b);
  const targets=new Map(rows.map(r=>[r.t.id,r]));
  const grid=new Map(), active=new Map();
  const resolution=Math.min(16,8192/Math.max(1,end));
  for (const t of model.tracks) {
    if (t.mute || !t.ref) continue;
    const row=targets.get(t.id),d=bank.byRef.get(t.ref);
    const known=measured(d);
    if (!row && !known) continue;
    const cells=activity(t,row?.events || t.events,d,ranges,model,resolution,grid,!!row);
    if (row) active.set(row,cells);
  }
  for (const [row,cells] of active) {
    const levels=row.levels && loop && !Array.isArray(loop[0])
      ? automatedLevels(row.t,row.events || row.t.events,row.source,model,ranges) : row.levels;
    const stats=phraseStats(row,ranges,model,levels);
    const root=row.t.root_midi;
    stats.original=measured(row.source) ? profileAt(row.source,shiftOf(stats.pitch,root)) : null;
    stats.space=spaceProfile(cells,grid);
    if (stats.original && stats.space) stats.reference=stats.space.overlap(row.source,root);
    affinityContexts.set(row,stats);
    cells.clear();
  }
}

function affinity(row,d,mode,explain) {
  const s=row.source;
  const context=affinityContexts.get(row);
  const pitch=context ? context.pitch : row.pitch;
  const root=d.item.root_midi;
  const keyed=Number.isFinite(root) && ['music','bass'].includes(d.family);
  // Mirror the optional tonic supplied by assignment(). A written part is
  // never transposed to "fix" a candidate in order to boost its ranking.
  const tonic=keyed && row.pitch==null && pitch==null && !row.locks?.includes('notes')
    ? layerTonic(row.key, root, d.item.category) : null;
  const note=pitch ?? tonic;
  const shifted=Number.isFinite(note) && Number.isFinite(root);
  const shift=shifted ? note-root : 0;
  const distance=shifted ? Math.sqrt(shift**2+(context?.variance || 0)) : 0;
  const register=shifted ? 1-unit(distance/18) : .5;
  const rate=2**(shift/12);
  const profile=positive(d.len) && context?.compareDuration?.(d.len,root,tonic);
  const played=profile ? profile.played : positive(d.len) ? d.len/rate : 0;
  const length=context ? context.duration : row.duration;
  const comparable=played>0 && positive(length);
  // Extra tail on one note cannot compensate for a missing ending on another.
  const shared=profile ? profile.shared : Math.min(length,played);
  // Missing a written sustain matters more than shortening a free tail.
  const lost=profile && comparable && keyed ? unit((profile.held-profile.covered)/length) : 0;
  const lengthFit=comparable ? (1-lost)*(1-unit(Math.log2((played+length-shared)/shared)/3)) : .5;
  const gap=context?.gap ?? row.spacing;
  const rhythmic=d.family==='drums' || d.family==='bass';
  const crowded=rhythmic && Number.isFinite(gap) && gap>0 ? unit(played/gap-1) : 0;
  const timed=positive(d.item.bpm) && positive(context?.bpm);
  // Half-time and double-time are valid matches at the played sample rate.
  const tempo=timed ? Math.log2(d.item.bpm*rate/context.bpm) : 0;
  const multiple=Math.max(-1,Math.min(1,Math.round(tempo)));
  const beatFit=timed ? 1-unit(Math.abs(tempo-multiple)*4) : .5;
  const role=s.role && s.role===d.role ? 1 : s.group && s.group===d.group ? .8 :
    s.item.category && s.item.category===d.item.category ? .5 : .25;
  const source=context ? context.original : measured(s) ? s : null;
  const candidate=measured(d) ? profileAt(d,shift) : null;
  const spectra=source && candidate;
  const axis=Number.isFinite(s.item.x) && Number.isFinite(d.item.x);
  let color=0;
  if (spectra) {
    // Total variation of normalized band profiles, independent of gain.
    for (let i=0;i<7;i++) color+=.5*Math.abs(source.color[i]-candidate.color[i]);
  } else if (axis) color=Math.abs(s.item.x-d.item.x);
  const tone=spectra || axis ? unit(color*1.6) : .5;
  const scene=context?.space;
  const overlap=scene && candidate && mode!=='simili' ? scene.overlap(d,root,tonic) : null;
  const space=overlap==null ? .5 : .5+scene.weight*(unit(.5+2*(1/7-overlap))-.5);
  if (explain) {
    const reasons=[];
    const delta=spectra ? candidate.bright-source.bright : axis ? d.item.x-s.item.x : 0;
    if (mode==='compatibili' && overlap!=null && source) {
      const change=scene.weight*(overlap-context.reference);
      if (change<-.025) reasons.push('Meno sovrapposizione stimata');
      if (change>.025) reasons.push('Più sovrapposizione stimata');
    }
    if (spectra || axis) {
      if (tone<.3) reasons.push('Colore vicino');
      else if (Math.abs(delta)>.05) reasons.push(delta>0?'Più brillante':'Più scuro');
      else if (spectra) reasons.push('Colore diverso');
    }
    if (mode==='inaspettati' && s.group && d.group && s.group!==d.group) reasons.push('Ruolo diverso');
    if (shifted && distance<5) reasons.push(tonic!=null?'Vicino alla tonica':'Registro vicino');
    if (timed && beatFit>.9) reasons.push('Tempo affine');
    const short=keyed && profile && profile.covered<.75*profile.held;
    const tail=comparable && keyed && !short && shared<.75*length;
    if (comparable && !short && !tail) reasons.push(lengthFit>.83 ? 'Durata simile' : played>length ? 'Più lungo' : 'Più corto');
    if (role===1) reasons.push('Stesso ruolo');
    if (crowded>.6) reasons.unshift('Coda lunga fra i colpi');
    if (tail) reasons.unshift('Coda più breve');
    if (distance>12) reasons.unshift('Trasposizione ampia');
    if (short) reasons.unshift('Durata insufficiente stimata');
    if (!reasons.length) reasons.push('Stessa famiglia');
    return reasons.slice(0,2).join(' · ');
  }
  // These are relative preferences within eligible instruments, not
  // probabilities. Missing attributes receive a neutral vote.
  const timing=.76*lengthFit+.24*beatFit;
  // No metadata is not evidence that a sound is surprising.
  const novelty=.68*(spectra || axis ? tone : 0)+.32*(1-role);
  const score=mode==='simili'
    ? .51*(1-tone)+.27*role+.15*timing+.07*register
    : mode==='inaspettati'
      ? .48*novelty+.15*timing+.17*register+.20*space
      : .32*space+.24*register+.23*timing+.17*role+.04*(1-tone);
  const penalty=(mode==='simili' ? .06 : .16)*crowded+.18*unit((distance-12)/12);
  return Math.round(500000*unit(score-penalty+(d.item.star ? .015 : 0)))/100000;
}

export function scoreCandidate(row,d,mode) {
  return affinity(row,d,mode,false);
}

export function explainCandidate(row,d,mode) {
  return affinity(row,d,mode,true);
}
