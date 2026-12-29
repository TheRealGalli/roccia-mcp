import { t as ui } from './lingua.js';
// The session's headphone balance never edits track gains or recorded PCM.
import { isVoice, voiceSlot } from './vista-geo.js';

import { bakedMix, mixLayer } from './mix-auto.js';

const instances = new WeakMap();

export function initKnobs(store) {
  if (instances.has(store)) return instances.get(store);
  const el = (parent, tag, cls, text) => {
    const node = document.createElement(tag);
    node.className = cls;
    if (text) node.textContent = text;
    return parent.appendChild(node);
  };
  const strip = document.getElementById('basso').querySelector('.hud-manopole');
  strip.hidden = true;
  const monitor = el(strip,'canvas','voice-monitor');
  const recStrip = document.getElementById('basso').querySelector('.presa-voce');
  const liveMonitor = recStrip && el(recStrip,'canvas','voice-monitor');
  for (const canvas of [monitor,liveMonitor]) if (canvas) {
    canvas.title = ui('Voce rossa · base blu · doppie verdi · livelli dopo il gain', 'Voice in red · backing in blue · doubles in green · post-gain levels');
    canvas.setAttribute?.('aria-label',canvas.title);
  }
  store.services.voiceMonitor = recording => recording ? liveMonitor : monitor;
  const levels = [0,0,0];
  const balance = el(strip,'div','gain-ascolto');
  balance.setAttribute?.('role','group');
  balance.setAttribute?.('aria-label',ui('Gain di ascolto in cuffia', 'Headphone monitoring gain'));
  const controls = [];
  function fader(parent,slot,name) {
    const box=el(parent,'div','gain-corsa gain-'+slot);
    const label=el(box,'label','',name);
    const number=el(box,'button','gain-db');
    number.type='button';
    number.title=ui('Riporta ', 'Reset ')+name+ui(' a 0 dB', ' to 0 dB');
    const slider=el(box,'input','');
    slider.type='range';
    slider.id='ascolto-'+(parent===balance ? slot : 'rec');
    label.htmlFor=slider.id;
    slider.min='-36';
    slider.max=slot ? '12' : '6';
    slider.step='0.5';
    slider.title='Gain '+name+ui(' · solo ascolto · doppio clic per azzerare', ' · monitoring only · double-click to reset');
    function change(value) {
      pending?.abort();
      pending=null;
      if (levels[slot]!==value) markChanged();
      levels[slot]=value;
      update();
    }
    slider.addEventListener('input',()=>change(Number(slider.value)));
    slider.addEventListener('dblclick',()=>change(0));
    number.addEventListener('click',()=>change(0));
    const control={box,slider,number,slot,name};
    controls.push(control);
    return control;
  }
  fader(balance,0,ui('Base', 'Backing'));
  const lead=fader(balance,1,ui('Voce', 'Voice'));
  const doubles=fader(balance,2,ui('Doppie', 'Doubles'));
  const recBase=recStrip && fader(recStrip,0,ui('Base', 'Backing'));
  const auto=el(balance,'button','gain-auto','Auto');
  auto.type='button';
  let report=null, enabled=false, prior=[0,0,0], pending=null, layer=null, wet=null;
  function restorePrint() {
    report=layer.preview;
    enabled=true;
    levels.splice(0,3,...(wet || layer.levels));
    update();
  }
  function paint() {
    auto.disabled=false;
    auto.textContent=pending ? '…' : 'Auto';
    auto.setAttribute?.('aria-pressed',String(enabled));
    auto.title=enabled ? ui('Disattiva Auto e mix AI · conserva le modifiche di Suono', 'Disable Auto and AI mix · keep Sound edits') :
      layer ? ui('Riattiva mix e master della versione', 'Restore this version’s mix and master') : ui('Auto · mix voce e master', 'Auto · vocal mix and master');
    if (enabled && layer) auto.title+=ui(' · livelli di riferimento già inclusi nel mix', ' · reference levels already included in the mix');
    if (pending) auto.title=ui('Calcolo il primo mix · clic per annullare', 'Preparing the first mix · click to cancel');
    if (enabled && !layer && report?.settings) {
      const s=report.settings;
      if (s.family) auto.title+=' · '+s.family+ui(' · de-esser, saturazione e spazio', ' · de-esser, saturation and space');
      auto.title+=ui(' · passa-alto ', ' · high-pass ')+s.hp_hz+ui(' Hz · compressore ', ' Hz · compressor ')+s.compressor.ratio+':1 · master '+s.master_trim_db+' dB';
    }
    for (const {box,slider,number,slot,name} of controls) {
      const value=levels[slot];
      slider.value=String(value);
      const db=(value>0 ? '+' : '')+String(value).replace('.',',')+' dB';
      number.textContent=db;
      number.setAttribute?.('aria-label',name+' '+db+ui(' · azzera', ' · reset'));
      slider.setAttribute?.('aria-valuetext',db);
      const pos=100*(value-slider.min)/(slider.max-slider.min);
      const zero=-100*slider.min/(slider.max-slider.min);
      box.style.setProperty?.('--p',pos+'%');
      box.style.setProperty?.('--zero',zero+'%');
    }

  }
  function update() {
    paint();
    if (layer) store.services.audio?.setMonitorMix?.([...levels],null,layer,enabled);
    else store.services.audio?.setMonitorMix?.([...levels],enabled ? report : null);
    store.emit('monitorChanged');
  }
  function markChanged() {
    // The AI owns the live file. Faders are listening controls until commit.
    if (store.state.model && store.state.version!=='live') { store.emit('monitorEdited'); store.set({dirty:true}); }
  }
  store.services.restoreMonitor=saved=>{
    if (!saved?.gain_db || !!layer!==!!saved.incorporato || (layer && layer.from!==saved.sorgente)) return;
    const db=saved.gain_db;
    const gains=[db.base,db.voce,db.doppie];
    if (!gains.every(Number.isFinite)) return;
    const mix=saved.first_mix;
    if (!layer && saved.auto) {
      const t=store.state.model?.byId.get(mix?.id);
      if (!t || t.ref!==mix.stem || !mix.settings?.compressor || voiceSlot(t)!==1) return;
      report=mix;
    }
    enabled=!!saved.auto;
    levels.splice(0,3,...gains.map((v,i)=>Math.max(-36,Math.min(i?12:6,v))));
    prior=saved.prior_db?.length===3 && saved.prior_db.every(Number.isFinite) ? [...saved.prior_db] : [0,0,0];
    wet=enabled ? [...levels] : null;
    update();
  };
  store.services.monitorState=()=>({
    solo_ascolto:true, gain_db:{base:levels[0],voce:levels[1],doppie:levels[2]},
    auto:enabled, first_mix:enabled ? report : null, ...(enabled ? {prior_db:[...prior]} : {}),
    ...(layer ? {incorporato:true, sorgente:layer.from, riferimento_db:layer.levels,
      modifica_db:levels.map((v,i)=>v-(enabled?layer.levels[i]:0))} : {}),
  });
  let resets=0;
  function clear(detach=false) {
    resets++;
    report=null;
    pending?.abort();
    pending=null;
    enabled=false;
    prior=[0,0,0];
    wet=null;
    if (detach) { layer=null; previous=['','','']; }
    else if (layer) return restorePrint();
    levels.fill(0);
    update();
  }
  function use(result) {
    if (layer) return;
    const t=store.state.model?.byId?.get(result.id);
    if (!t || t.ref!==result.stem || voiceSlot(t)!==1) return;
    report=result;
    if (report.settings) {
      prior=[...levels];
      enabled=true;
      levels[0]=report.base_db==null ? prior[0] : report.settings.base_trim_db;
      levels[1]=report.settings.voice_trim_db;
    }
    update();
  }
  auto.addEventListener('click',async()=>{
    if (pending) { pending.abort(); pending=null; paint(); return; }
    if (store.state.voiceRec) return;
    if (enabled) {
      markChanged();
      wet=[...levels];
      enabled=false;
      levels.splice(0,3,...prior);
      update();
      return;
    }
    if (layer) {
      markChanged();
      prior=[...levels];
      return restorePrint();
    }
    if (report?.settings && store.state.model?.byId.get(report.id)?.mute!==true) { markChanged(); return use(report); }
    const {model,project,selection}=store.state;
    const leads=model.tracks.filter(t=>voiceSlot(t)===1 && !t.mute);
    const t=leads.find(t=>selection?.tracks?.includes(t.id)) || leads[0];
    const toast=testo=>store.emit('toast',{testo,tipo:'info'});
    if (!t) return toast('Attiva la voce principale per il primo mix.');
    const job=pending=new AbortController();
    paint();
    try {
      const {analyzeSong}=await import('./bilancia.js');
      job.signal.throwIfAborted();
      const stats=await analyzeSong(model,store.services.audio,project?.p,job.signal,f=>{ if (pending===job) auto.textContent=Math.round(90*f)+'%'; },t.id);
      if (job.signal.aborted || model!==store.state.model) return;
      if (stats.settings) markChanged();
      use({...stats,id:t.id,stem:t.ref,source:'offline'});
      if (!stats.settings) toast('Segnale troppo breve o debole per Auto.');
      else if (stats.clipped) toast('Picchi a fondo scala · controlla il gain in ingresso.');
      else if (stats.base_db==null) toast('Base assente nelle frasi · EQ e compressione attivi.');
    } catch (e) {
      if (!job.signal.aborted) toast('Primo mix non disponibile · '+e.message);
    } finally {
      if (pending===job) pending=null;
      paint();
    }
  });
  store.services.syncMonitorMix=update;
  store.services.resetMonitorMix=clear;
  store.services.pauseMonitorMix=()=>{
    const saved=[...levels], wasEnabled=enabled, current=report;
    pending?.abort();
    pending=null;
    enabled=false;
    report=null;
    levels.fill(0);
    update();
    const paused=resets;
    return ()=>{
      if (resets!==paused || report || enabled || levels.some(Boolean)) return;
      report=current;
      enabled=wasEnabled;
      levels.splice(0,3,...saved);
      update();
    };
  };

  let rows=[];
  let previous=['','',''];
  function syncModel() {
    const {model,folder,project}=store.state;
    const tracks=model?.tracks || [];
    const spec=bakedMix(model?.arr);
    const key=JSON.stringify([folder,project?.p,spec?.from,spec?.print?.version,spec?.voice,spec?.stem,spec?.monitor_reference_db,spec?.gain_db,spec?.first_mix,spec && model?.bpm,spec && tracks.find(t=>t.ref===(spec.voice || spec.stem))?.inserts?.filter(s=>s.effect==='edit_audio')]);
    const groups=[[],[],[]];
    for (const t of tracks) if (isVoice(t)) groups[voiceSlot(t)].push([t.id,t.ref]);
    const next=[key,...groups.slice(1).map(group=>JSON.stringify(group))];
    const changedProject=previous[0]!==key;
    let changed=false;
    if (changedProject || next[1]!==previous[1]) {
      pending?.abort();
      pending=null;
      if (enabled && !changedProject) levels[0]=prior[0];
      enabled=false;
      changed=!!report || !!layer;
      layer=mixLayer(model);
      wet=null;
      prior=[0,0,0];
      report=null;
    }
    for (let i=0;i<levels.length;i++) {
      if (levels[i] && (changedProject || next[i]!==previous[i] || !groups[1].length && !groups[2].length && !store.state.voiceDrafts?.length)) {
        levels[i]=0;
        changed=true;
      }
    }
    const previousLead=previous[1];
    previous=next;
    auto.hidden=lead.box.hidden=!groups[1].length;
    doubles.box.hidden=!groups[2].length;
    if (layer && (changedProject || next[1]!==previousLead)) restorePrint();
    else if (changed) update();
    else paint();
    refresh();
  }
  function refresh() {
    const {model,view,voiceRec,voiceDrafts}=store.state;
    const recorded=rows.some(r=>r.trackId && model?.byId.has(r.trackId) && isVoice(model.byId.get(r.trackId)));
    const backingOnly=model?.tracks?.length && !model.tracks.some(isVoice);
    strip.hidden=view!=='tela' || !!voiceRec || !(recorded || voiceDrafts?.length || backingOnly);
    monitor.hidden=!recorded && !backingOnly;
  }
  const off = [
    store.on('firstMix',use),
    store.on('voiceRec',rec=>{ if (rec) pending?.abort(); }),
    store.on('model',()=>{ pending?.abort(); if (!enabled) report=null; }),
    store.on('voiceRows', value=>{ rows=value || []; refresh(); }),
    ...['model','folder','project','voiceDrafts'].map(k=>store.on(k,syncModel)),
    ...['view','voiceRec'].map(k=>store.on(k,refresh)),
  ];
  syncModel();
  paint();
  const stop = () => {
    off.forEach(f => f());
    clear(true);
    delete store.services.syncMonitorMix;
    delete store.services.pauseMonitorMix;
    delete store.services.monitorState;
    delete store.services.restoreMonitor;
    delete store.services.resetMonitorMix;
    delete store.services.voiceMonitor;
    liveMonitor?.remove();
    recBase?.box.remove();
    strip.hidden = true;
    strip.innerHTML = '';
    instances.delete(store);
  };
  instances.set(store,stop);
  return stop;
}
