// The print owns only the changes made between the manual mix and the
// production pass. Keep these deltas stable across edits and working saves.
import {voiceSlot} from './vista-geo.js';
import {savedSculpt,sculptBlock} from './gesto.js';
import {vocalPlan} from './auto-voce.js';
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function bakedMix(arr) {
  const meta=arr?.meta;
  return meta?.production?.monitor_reference_db ? meta.production : meta?.auto_master;
}

export function mixChanges(dry,wet) {
  const before=new Map(dry.tracks.map(t=>[t.id,t]));
  const changes=[];
  for (const t of wet.tracks) {
    const orig=before.get(t.id);
    if (!orig) continue;
    const gain=(t.gain_db || 0)-(orig.gain_db || 0);
    const diff={id:t.id,gain};
    for (const k of ['automation','eq']) {
      const a=orig[k] || [], b=t[k] || [];
      if (!same(a,b)) diff[k]=structuredClone({before:a,after:b});
    }
    if (gain || diff.eq || diff.automation) changes.push(diff);
  }
  return changes;
}

// Remove exact additions only. Preserve hand-edited points and new bands.
export function manualOnly(list,change) {
  if (!change) return list;
  const result=[...(list || [])], missing=[...change.before];
  for (const value of change.after) {
    const old=missing.findIndex(x=>same(x,value));
    if (old>=0) { missing.splice(old,1); continue; }
    const at=result.findIndex(x=>same(x,value));
    if (at>=0) result.splice(at,1);
  }
  return [...result,...missing];
}

export function mixLayer(model) {
  const arr=model?.arr, spec=bakedMix(arr);
  if (!spec) return null;
  const lead=arr.tracks.find(t=>voiceSlot(t)===1 && t.stem===(spec.voice || spec.stem) && (!spec.id || t.id===spec.id));
  if (!lead) return null;
  const ref=spec.monitor_reference_db || spec.gain_db || {};
  const levels=[ref.base,ref.voce,ref.doppie].map(v=>Number.isFinite(v)?v:0);
  // Older Render Auto revisions applied the lead trim in an insert.
  const changes=spec.changes || arr.tracks.map(t=>({id:t.id,gain:t===lead?0:levels[voiceSlot(t)]}));
  const saved=spec.first_mix || arr.meta.first_mix?.[lead.stem];
  let preview=saved?.settings && saved.stem===lead.stem && saved.id===lead.id ?
    saved : previewPlan(lead,model,levels);
  // The edits use song seconds, independent of the take's file offset.
  const edits=(lead.inserts || []).filter(i=>!i.bypass && i.effect==='edit_audio')
    .flatMap(i=>i.params?.edits || []).filter(e=>e.op==='throw' || e.op==='gain');
  if (preview?.settings && edits.length) preview={...preview,settings:{...preview.settings,edits,bpm:model.bpm}};
  return {levels,id:lead.id,stem:lead.stem,from:spec.from,preview,
    changes:new Map(changes.map(c=>[c.id,c])),print:spec.print};
}

// Native inserts are offline. Approximate a previous AI chain for live
// edits to the recording itself when no matching printed vocal is usable.
function previewPlan(t,model,levels) {
  const params=name=>t.inserts?.find(s=>!s.bypass && (s.effect===name || s.params?.name===name))?.params;
  const comp=params('ZL Compressor') || params('compressor'), level=params('vocal_level');
  if (!level || !comp) return null;
  const eq=(params('ZL Equalizer 2')?.bands || []).map(b=>[b.hz,b.db,b.q]);
  const report=vocalPlan({id:t.id,stem:t.stem,source:'insert_preview',voice_db:level.target_db,track_db:0,
    settings:{eq,hp_hz:params('highpass')?.hz || 65}},model);
  const c=report.settings,plate=params('DragonflyPlateReverb');
  Object.assign(c,{eq,leveler:level,drive:params('saturate')?.drive || 1,master_trim_db:0,
    hp_hz:params('highpass')?.hz || c.hp_hz,base_trim_db:levels[0],voice_trim_db:levels[1]});
  Object.assign(c.compressor,comp,{compensation_db:.6*comp.threshold_db*(1-1/comp.ratio)+(comp.makeup_db || 0)});
  Object.assign(c.deess,params('deess'));
  if (params('gate')) c.gate.threshold_db=params('gate').threshold_db;
  if (plate) Object.assign(c.room,{decay_s:plate.decay_s,wet:plate.wet_level/100});
  const delay=params('delay');
  if (delay?.beats) Object.assign(c.delay,delay,{seconds:delay.beats*60/model.bpm});
  else c.delay.mix=0;
  if (plate?.predelay_ms!=null) c.room.predelay_ms=plate.predelay_ms;
  if (!plate && params('reverb')) Object.assign(c.room,params('reverb'));
  delete report.voice_db;
  return report;
}

// A bus print is safe only while it represents exactly one unchanged take.
// Routing edits, new doubles, trimming and comping always use the source.
export function matchingPrint(model,layer) {
  const ref=layer?.print?.track;
  if (!ref || model.bpm!==layer.print.bpm || ref.pan || ref.eq?.length) return null;
  const rows=model.arr.tracks.filter(t=>t.bus===layer.print.track.bus);
  if (rows.length!==1 || rows[0].id!==layer.id) return null;
  const row=rows[0];
  const source=({gain_db,pan,eq,inserts,...rest})=>rest;
  if (!same(source(row),source(ref))) return null;
  // A new manual strip can follow this print. Its original inputs and
  // all inserts present at render time must still match exactly.
  const block=sculptBlock(model.arr,row.id);
  if (block && block.index+block.steps.length!==row.inserts.length) return null;
  const n=block?.steps.length || 0;
  const chain=row.inserts || [];
  return same(chain.slice(0,chain.length-n),ref.inserts || []) ? row : null;
}

// Only a complete, isolated lead bus can stand in for its source. Capture
// the original score once, before a gesture or a take edit can change it.
export function versionPrint(model,render) {
  const arr=model?.arr, spec=bakedMix(arr);
  if (!spec || !render?.stems || !model.version) return null;
  const track=arr.tracks.find(t=>t.stem===(spec.voice || spec.stem) && voiceSlot(t)===1 && (!spec.id || t.id===spec.id));
  if (!track || track.mute || !render.stems[track.bus] || savedSculpt(arr,track.id)) return null;
  if (arr.buses?.[track.bus]?.compressor) return null;
  const print={track,bpm:model.bpm,version:model.version};
  return matchingPrint(model,{id:track.id,print}) ? print : null;
}
