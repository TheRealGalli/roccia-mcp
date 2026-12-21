// Commit only on explicit Render Auto. All inserts and monitor trims belong
// to the new revision. The offline master measures loudness on the actual mix.
import { voiceSlot } from './vista-geo.js';
import { bakedMix, mixChanges } from './mix-auto.js';
import { musicBus } from './auto-voce.js';

function leadChain(cfg,plugins) {
  const steps=[];
  const add=(effect,params)=>steps.push({effect,params});
  const vst=(name,params)=>add('plugin',{name,...params});
  const {gate,room,delay,compressor,eq}=cfg;
  add('highpass',{hz:cfg.hp_hz});
  add('gate',{threshold_db:gate.threshold_db,ratio:1.8,attack_ms:2,release_ms:130});
  steps.at(-1).mix=1-10**(-gate.depth_db/20);
  add('vocal_level',cfg.leveler);
  const bands=eq.map(([hz,db,q])=>({hz,db,q}));
  if (plugins && bands.length) vst('ZL Equalizer 2',{bands});
  else for (const band of bands) add('eq',band);
  const {threshold_db,ratio,attack_ms,release_ms,knee_db}=compressor;
  const dynamics={threshold_db,ratio,attack_ms,release_ms};
  if (plugins) vst('ZL Compressor',{...dynamics,knee_db,makeup_db:1});
  else add('compressor',dynamics);
  add('deess',cfg.deess);
  if (cfg.drive>1) add('saturate',{drive:cfg.drive});
  if (delay.mix) add('delay',{beats:delay.beats,mix:delay.mix,feedback:delay.feedback});
  if (room.wet) {
    if (plugins) vst('DragonflyPlateReverb',{predelay_ms:room.predelay_ms,decay_s:room.decay_s,
      wet_level:100*room.wet,dry_level:100,low_cut_hz:180,high_cut_hz:6000});
    else add('reverb',{room:room.room,wet:room.wet,hp:220,damping:.55});
  }
  return steps;
}

export function buildAutoMaster(source,state,plugins=true,from) {
  if (!state?.auto || !state.first_mix?.settings?.master) throw new Error('Attiva Auto sulla voce principale.');
  const {first_mix:report,gain_db:gain}=structuredClone(state);
  const cfg=report.settings;
  const arr=structuredClone(source);
  if (bakedMix(arr)) throw new Error('Riparti dalla versione precedente ad Auto.');
  const lead=arr.tracks.find(t=>t.id===report.id && t.stem===report.stem && voiceSlot(t)===1);
  if (!lead || lead.mute) throw new Error('La presa analizzata non è attiva.');
  const chain=leadChain(cfg,plugins);
  if (gain.voce) chain.push({effect:'gain',params:{db:gain.voce}});
  lead.inserts=[...chain,...(lead.inserts || [])];
  for (const t of arr.tracks) {
    if (t===lead) continue;
    const trim=[gain.base,gain.voce,gain.doppie][voiceSlot(t)];
    if (trim) t.gain_db=(t.gain_db || 0)+trim;
  }
  // The offline bus accepts static bells. Use half the live maximum cut.
  if (cfg.duck_db) for (const [name,bus] of Object.entries(arr.buses || {})) {
    if (bus && musicBus(name)) bus.eq=[...(bus.eq || []),[2000,-cfg.duck_db/2,.8]];
  }
  const {glue,lufs,ceiling_db}=cfg.master;
  arr.master={...arr.master,glue,lufs,ceiling_db};
  arr.meta={...arr.meta,auto_master:{from,changes:mixChanges(source,arr),first_mix:report,id:lead.id,stem:lead.stem,family:cfg.family,plugins,gain_db:gain}};
  return arr;
}
