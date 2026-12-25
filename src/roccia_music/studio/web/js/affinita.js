// Match a library sound to one playable line without decoding the entire bank.
import { trackAudible, planSound, eventRules, automationAt, songEndOf, hitsInSpan, CHASE } from './audio.js';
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
export function melodicParts(score,model) {
  const notes=new Map();
  if (score) for (const t of model?.tracks || []) {
    if (t.kind!=='stem' || !['music','bass','musica','basso'].includes(t.bus)) continue;
    const events=scoreEvents(score,t,model,0,model.bars);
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
  const volume=(track.automation || []).filter(a=>a.type==='volume' && a.points?.length);
  const bars=new Map();
  // The transport can resume a long swell already under way at the loop
  // boundary. A short tail that the scheduler drops is not a playable cue.
  for (const {hit:h,offset} of hitsInSpan(hits,startS,endS,CHASE)) {
    const stop=Math.min(endS,h.start+h.dur);
    if (h.gain<=0 || (stop-h.start)*h.rate<=onset) continue;
    const start=h.start+offset, bar=Math.floor(start/B);
    const pos=(h.start+Math.max(offset,onset/h.rate))/B;
    const db=volume.reduce((db,a)=>db+automationAt(a.points,pos),0);
    if (db<=-60) continue;
    if (!bars.has(bar)) bars.set(bar,{start,end:0,weight:0,notes:new Set()});
    const bucket=bars.get(bar);
    bucket.weight+=h.gain*Math.min(1,10**(db/20));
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
