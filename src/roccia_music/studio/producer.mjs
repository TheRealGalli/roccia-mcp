// Stateless Studio planner. Only return the fields owned by the requested edit.
// The original score, including unrelated metadata, stays in Python.
import { readFileSync } from 'node:fs';
import { checkMovement, changeMovement } from './web/js/automazione-curve.js';
import { controls } from './web/js/forma.js';
import { adaptGesture, groupTraits, measuredTraits } from './web/js/adatta-gesto.js';
import { appendBells, appliedReport, equal, gesture, protectSteps, saveSculpt, sculptBlock } from './web/js/gesto.js';
import { profile } from './web/js/macros.js';
import { buildModel } from './web/js/model.js';
import { bandBalance } from './web/js/profilo.js';
import { changesPitch } from './web/js/protezioni.js';
import { voiceSlot } from './web/js/vista-geo.js';

function check(value, message) {
  if (!value) throw new Error(message);
}

function decode(buffer) {
  if (!buffer) return null;
  const {rate, channels, data} = buffer;
  const samples = new Float32Array(Uint8Array.from(Buffer.from(data, 'base64')).buffer);
  const length = samples.length / channels;
  return {length, sampleRate:rate, numberOfChannels:channels,
    getChannelData:i => samples.subarray(i*length, (i+1)*length)};
}

function guardBlock(arr, id) {
  const block = sculptBlock(arr, id);
  check(block || !arr.meta?.roccia_sculpt?.[id]?.length, 'Forma block missing or ambiguous on '+id);
  return block;
}

function shape(arr, row, track, options, scope, buffer, context, measurement, locks, locked) {
  const {id} = row;
  const {band, x, y, width, energy, eq_only, bars} = options;
  check(!locks.includes('eq'), 'EQ locked on '+id);
  const family = profile(track);
  const measured = context?.traits.bands ?? (buffer ? bandBalance(buffer) : null);
  const fx = gesture({family, band, x, y, width, energy, scope, balance:measured, lane:voiceSlot(track)});
  const adapted = adaptGesture(fx,context?.traits,{band,overlap:context?.overlap[band],rack:!eq_only});
  const steps = eq_only ? [] : fx.steps;
  const eq = fx.eq.filter(([,db]) => db);
  const info = {family, scope, label:eq_only ? 'EQ' : fx.label, strength:fx.strength, balance:measured};
  if (measurement) {
    const {status,source_seconds,source_windows,peak_at_s}=measurement;
    info.measurement={status,source_seconds,source_windows,peak_at_s};
  }
  if (bars || steps.length) {
    check(!locks.includes('inserts'), 'Inserts locked on '+id+'. For full rows use eq_only=true.');
    guardBlock(arr, id);
  }
  if (bars) {
    // One bounded instance per stage. Never reapply the locked global stages.
    const extra = [
      ...eq.map(([hz,db,q]) => ({effect:'eq', params:{hz,db,q}})),
      ...steps.filter(s => !locked.includes(s.effect) && !(s.effect==='gain' && locks.includes('gain'))),
    ];
    row.inserts = [...(row.inserts || []), ...extra.map(s => ({...s, bars}))];
    info.native_only = true;
  } else {
    if (eq.length) row.eq=appendBells(arr,id,row.eq || [],eq);
    if (steps.length) {
      check(!locks.includes('gain') || locked.includes('gain'), 'Gain locked on '+id+'. Use eq_only=true.');
      const protectedSteps = protectSteps(arr, id, steps);
      saveSculpt(arr, id, protectedSteps, {replace:true});
    }
  }
  const block = bars || steps.length ? guardBlock(arr, id) : null;
  if (adapted) {
    const report=appliedReport(arr,id,bars ? steps : block?.steps,adapted.report);
    if (context.overlapMode) {
      report.overlapMode=context.overlapMode;
      report.overlap=+context.overlap[band].toFixed(4);
      if (context.sharedEnergy!==undefined) report.sharedEnergy=+context.sharedEnergy.toFixed(4);
    }
    info.adaptive={...report,source_seconds:measurement?.source_seconds ?? buffer.length/buffer.sampleRate};
  }
  return info;
}

function automate(arr, row, {parameter, points, bars}) {
  const curve = {type:parameter, points};
  const range = bars || [0, arr.bars];
  checkMovement(arr, [row.id], curve, range);
  const updated = changeMovement(arr, row.id, curve, range);
  row.automation = updated.tracks.find(t => t.id===row.id).automation;
  return {parameter};
}

const fields = {
  append:['step'], insert:['number','step'], replace:['number','step'],
  remove:['number'], move:['number','to'], bypass:['number','value'],
};

function editable(step, locks, locked) {
  const {effect} = step;
  check(!locked.includes(effect), 'Locked Forma effect '+effect);
  if (effect === 'edit_audio') check(!locks.length, 'Audio edit on a protected row');
  if (changesPitch(step)) check(!locks.includes('notes'), 'Notes locked');
  if (effect === 'gain') check(!locks.includes('gain'), 'Gain locked');
  if (['eq','highpass','lowpass'].includes(effect)) check(!locks.includes('eq'), 'EQ locked');
}

function validateRackStep(step) {
  const spec = controls[step.effect];
  check(spec && !('bars' in step || 'mix' in step), 'Use a separate native insert for mix or bars');
  // The browser rack reads each parameter directly, unlike the engine's implicit defaults.
  step.params = {...Object.fromEntries(Object.entries(spec).map(([k,a]) => [k,a[4]])), ...step.params};
  for (const [k,v] of Object.entries(step.params)) {
    check(Object.hasOwn(spec,k) && Number.isFinite(v) && spec[k][1]<=v && v<=spec[k][2],
      'Outside Forma range for '+step.effect+'.'+k);
  }
}

function chain(arr, row, {edits}, locks, locked) {
  const {id} = row;
  check(!locks.includes('inserts'), 'Inserts locked on '+id);
  const block = guardBlock(arr, id);
  const entries = (row.inserts || []).map((step,i) => ({
    step, owned:!!block && i >= block.index && i < block.index+block.steps.length,
  }));
  function index(n, insert=false) {
    check(Number.isInteger(n) && n>0 && n<=entries.length+Number(insert), 'Invalid one-based insert number '+n);
    return n-1;
  }
  let native = false;
  for (const edit of edits) {
    const {action, number, step, value, to} = edit;
    check(Object.hasOwn(fields,action) && equal(Object.keys(edit).sort(), ['action',...fields[action]].sort()),
      'Invalid fields for chain action '+action);
    if (step) editable(step, locks, locked);
    if (action === 'append' || action === 'insert') {
      native = true;
      entries.splice(action==='append' ? entries.length : index(number,true), 0, {step, owned:false});
    } else {
      const i = index(number);
      const entry = entries[i];
      native ||= !entry.owned;
      editable(entry.step, locks, locked);
      if (action === 'bypass') {
        check(typeof value === 'boolean', 'Bypass requires a boolean value');
        if (!value && entry.step.bars) {
          const [a,b] = entry.step.bars;
          check(a>=0 && a<b && b<=(arr.end?.bar ?? arr.bars), 'Insert bars exceed the song');
        }
        entry.step = {...entry.step, bypass:value};
      } else if (action === 'remove') {
        if (entry.owned && !entries.some(e => e !== entry && e.owned) && arr.meta?.roccia_rack?.[id]?.order==='post_eq') {
          check(i === entries.length-1, 'Bypass the last Forma stage to keep following inserts after EQ');
        }
        entries.splice(i,1);
      } else if (action === 'replace') {
        check(!entry.step.bars || equal(entry.step.bars, step.bars),
          'Keep the original bars when replacing a bounded stage. To change scope, remove and insert explicitly.');
        if (entry.owned) {
          check(step.effect===entry.step.effect, 'Replace a Forma stage with the same effect');
          validateRackStep(step);
        }
        entry.step = step;
      } else if (action === 'move') {
        const j = index(to);
        check(!entry.owned || entries[j].owned, 'Move a Forma stage within its block');
        entries.splice(i,1);
        entries.splice(j,0,entry);
      }
    }
    check(entries.length <= 32, 'At most 32 inserts per row');
    const start = entries.findIndex(e => e.owned);
    const rack = entries.filter(e => e.owned);
    check(rack.every((entry,k) => entry === entries[start+k]), 'Cannot split the Forma block');
    check(!rack.slice(0,-1).some(e => e.step.effect==='reverb'), 'Forma reverb must remain last');
  }
  if (entries.length || row.inserts) row.inserts = entries.map(e => e.step);
  const steps = entries.filter(e => e.owned).map(e => e.step);
  if (block && !equal(steps, block.steps)) {
    arr.meta.roccia_sculpt[id] = steps;
    const rack = arr.meta.roccia_rack?.[id];
    if (rack) rack.ids = steps.map(s => 'forma/'+s.effect);
  }
  guardBlock(arr, id);
  return {native_only:native};
}

// Use the same family priorities as groupTraits, but compare only peers
// present at this moment. Linear work per time bin, even for large groups.
function timeOverlap(context, analysis, band) {
  if (analysis.size < 2 || !context.size) return;
  const rows=[];
  for (const [id,r] of context) {
    r.overlapMode='source';
    const data=analysis.get(id)?.activity;
    if (!data) continue;
    const bytes=Buffer.from(data,'base64');
    rows.push({r, levels:new Float32Array(bytes.buffer,bytes.byteOffset,bytes.length/4),
      scale:r.scores[band]/r.traits.rms, sum:0, weight:0, present:0});
  }
  if (rows.length!==context.size) return;
  for (let i=0;i<rows[0].levels.length;i++) {
    let first=0, second=0;
    for (const row of rows) {
      const s=row.score=row.levels[i]*row.scale;
      if (s>=first) { second=first; first=s; }
      else if (s>second) second=s;
    }
    for (const row of rows) {
      const s=row.score, peer=s===first ? second : first;
      if (s<=1e-7) continue;
      const weight=s*s;
      row.weight+=weight;
      if (peer<=1e-7) continue;
      row.present+=weight;
      row.sum+=weight*Math.max(0,Math.min(1,peer/(peer+s)*1.6-.35));
    }
  }
  for (const {r,sum,weight,present} of rows) {
    r.overlap[band]=weight ? sum/weight : 0;
    r.overlapMode='dry_10ms';
    r.sharedEnergy=weight ? present/weight : 0;
  }
}

function plan({arr, op, tracks, options, buffers, measurements={}}) {
  const model = op==='shape' ? buildModel(arr) : null;
  const scope = tracks.length===1 ? 'single' : tracks.length===arr.tracks.length ? 'mix' : 'group';
  const decoded = new Map(Object.entries(buffers || {}).map(([ref,data])=>[ref,decode(data)]));
  const analysis = new Map(Object.entries(measurements));
  const context = model && options.adaptive!==false ? groupTraits(tracks.map(id=>{
    const track=model.byId.get(id), m=analysis.get(id);
    const traits=m ? measuredTraits({...m,durationMs:m.source_seconds*1000}) : undefined;
    return {id,family:profile(track),buffer:decoded.get(track.ref),traits};
  })) : null;
  if (context) timeOverlap(context,analysis,options.band);
  return tracks.map(id => {
    const row = arr.tracks.find(t => t.id===id);
    const locks = arr.meta?.roccia_locks?.[id] ?? [];
    const locked = arr.meta?.roccia_rack?.[id]?.locked ?? [];
    check([locks,locked].every(a => Array.isArray(a) && a.every(s => typeof s==='string')), 'Invalid locks on '+id);
    const track = model?.byId.get(id);
    const buffer = decoded.get(track?.ref);
    const info = op==='shape' ? shape(arr,row,track,options,scope,buffer,context?.get(id),analysis.get(id),locks,locked)
      : op==='automate' ? automate(arr,row,options) : chain(arr,row,options,locks,locked);
    const patch = op==='automate' ? {automation:row.automation} : {
      eq:row.eq, inserts:row.inserts,
      roccia_sculpt:arr.meta?.roccia_sculpt?.[id], roccia_rack:arr.meta?.roccia_rack?.[id],
    };
    return {id, info, patch};
  });
}

try {
  process.stdout.write(JSON.stringify(plan(JSON.parse(readFileSync(0,'utf8')))));
} catch (error) {
  process.stderr.write(error.message);
  process.exitCode = 1;
}
