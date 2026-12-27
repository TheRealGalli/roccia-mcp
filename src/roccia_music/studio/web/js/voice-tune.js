import { voiceTakes } from './linee-voce.js';
import { assertLocks } from './protezioni.js';
import { buildModel } from './model.js';
import { printedVoice, voiceSlot } from './vista-geo.js';
import { saveMontage, voiceTimeline } from './take-montage.js';
import { keys, tuneKey, tuneVoice } from './voice-pitch.js';
import { encodeWav, parseWav } from './wav.js';

const fields=[
  ['amount','Intonazione',65,100,'%'],
  ['naturalness','Naturalezza',60,100,'%'],
  ['retune_ms','Velocità',60,300,' ms'],
];
const decimal=n=>Number(n.toFixed(3));
const waiting='Ascolta la correzione prima di salvarla.';

// For WAV recordings keep the file's actual sample rate. decodeAudioData
// resamples the complete take to the audio device, including untouched audio.
async function recording(api,audio,ref,p) {
  if (!api.readSound || !/\.wav$/i.test(ref)) return audio.sample(ref,p);
  const {channels,sampleRate,format,bitDepth}=parseWav(await api.readSound(ref,p));
  if (!(format===1 && [8,16,24,32].includes(bitDepth) || format===3 && [32,64].includes(bitDepth))) {
    throw new Error('Serve una registrazione WAV PCM o float.');
  }
  const length=channels[0].length;
  return {sampleRate,length,numberOfChannels:channels.length,duration:length/sampleRate,getChannelData:i=>channels[i]};
}

function audition(audio,channels,rate,button) {
  const ctx=audio.ctx;
  const buffer=ctx.createBuffer(channels.length,channels[0].length,rate);
  channels.forEach((ch,i)=>buffer.copyToChannel(ch,i));
  const src=ctx.createBufferSource(), gain=ctx.createGain(), now=ctx.currentTime;
  const fade=Math.min(.006,buffer.duration/2);
  src.buffer=buffer;
  gain.gain.setValueAtTime(0,now);
  gain.gain.linearRampToValueAtTime(.8,now+fade);
  gain.gain.setValueAtTime(.8,now+buffer.duration-fade);
  gain.gain.linearRampToValueAtTime(0,now+buffer.duration);
  gain.connect(audio.masterIn);
  src.connect(gain);
  src.start(now);
  const label=button.textContent;
  button.textContent=button.classList.contains('vt-before') ? '■ A · Ferma' : '■ B · Ferma';
  const stop=()=>{
    src.onended=null;
    src.stop();
    gain.disconnect();
    button.textContent=label;
  };
  return {src,button,stop};
}

// Re-measure only on explicit request. Auto is an editable monitor mix.
// A/B and the new take contain the pitch edit alone.
async function autoMix(model,id,file,recipe,store,signal) {
  const { analyzeSong }=await import('./bilancia.js');
  const next=buildModel(saveMontage(model.arr,id,file,recipe));
  const stats=await analyzeSong(next,store.services.audio,store.state.project.p,signal,()=>{},id);
  if (!stats.settings) throw new Error('Segnale troppo breve o debole per Auto.');
  return {...stats,id,stem:file,source:'offline'};
}

export async function openVoiceTune(store,id,bars=null) {
  const {model,project,version,folder,voiceRec}=store.state;
  const {api,audio,actions,ascolta}=store.services;
  const track=model?.byId.get(id);
  const takes=voiceTakes(model?.arr,id);
  const take=takes.find(t=>t.stem===track?.ref);
  const toast=testo=>store.emit('toast',{testo});
  if (document.querySelector?.('dialog[open]')) return;
  if (!project?.p || !take || printedVoice(track)) return toast('Seleziona una take registrata.');
  if (voiceRec || version==='live') return toast('Attendi la fine della registrazione e la pubblicazione della versione.');
  if (actions.placingSound?.()) return toast('Conferma o scarta il suono in prova.');
  if (!api?.saveProcessed || !audio || audio.stub) return toast('Apri il progetto in Studio per intonare la voce.');
  if (track.inserts?.some(s=>s.effect==='pitch_correct' && !s.bypass)) {
    return toast('Disattiva prima pitch_correct sulla traccia per evitare una doppia correzione.');
  }
  ascolta?.stop();
  audio.stop();
  const controller=new AbortController(), {signal}=controller;
  const dialog=document.createElement('dialog');
  dialog.className='voce-chain voice-tune';
  dialog.setAttribute('aria-labelledby','vt-title');
  dialog.innerHTML=`
    <header><h2 id="vt-title">Intona voce</h2><button class="vc-close" aria-label="Chiudi">×</button></header>
    <div class="vt-bounds"><p class="vt-source"></p>
      <button class="vt-all" disabled>Tutta la take</button></div>
    <fieldset disabled>
      <div class="vt-pairs">
        <label>Da (s)<input class="vt-from" type="number" step=".001" required></label>
        <label>A (s)<input class="vt-to" type="number" step=".001" required></label>
        <label>Tonica<select class="vt-key">${keys.map(k=>'<option>'+k+'</option>').join('')}</select></label>
        <label>Scala<select class="vt-scale"><option value="chromatic">Cromatica</option>
          <option value="major">Maggiore</option><option value="minor">Minore</option></select></label>
      </div>
      ${fields.map(([name,label,value,max,unit])=>`
        <label class="vt-row">${label}<input type="range" min="0" max="${max}" class="vt-${name}" value="${value}">
          <output class="vt-${name}-value">${value}${unit}</output></label>`).join('')}
      <p>Per voce singola. Più naturalezza conserva il vibrato. Meno millisecondi rendono la correzione più rapida.</p>
      <div class="vc-listen">
        <button class="vt-before">▶ A · Originale</button>
        <button class="vt-after">▶ B · Intonata</button>
        <span>Solo voce, senza insert</span>
      </div>
      <label class="vt-auto"><input class="vt-mix" type="checkbox"> Auto voce · ricalcola il mix per l’ascolto</label>
    </fieldset>
    <p class="vc-status" role="status">Leggo la take…</p>
    <footer><span>L’originale resta tra le take.</span>
      <button class="vc-apply pieno" disabled>Salva nuova take</button></footer>`;
  const el=selector=>dialog.querySelector(selector);
  const get=name=>el('.vt-'+name);
  const status=el('.vc-status'), save=el('.vc-apply'), controls=el('fieldset');
  const config=tuneKey(model.key);
  get('key').value=config.key;
  get('scale').value=config.scale;
  get('source').textContent=id+' · T'+(takes.indexOf(take)+1)+' · tempo nel brano';
  get('auto').hidden=voiceSlot(track)!==1 || !!track.mute;
  get('mix').checked=!get('auto').hidden && !!store.services.monitorState?.().auto;
  let timeline, playing, rendered, profile, selection, busy=true;
  const stop=()=>{ playing?.stop(); playing=null; };
  const off=store.on('playing',stop);
  dialog.onclose=()=>{ controller.abort(); stop(); off(); dialog.remove(); };
  el('.vc-close').onclick=()=>dialog.close();
  function check() {
    signal.throwIfAborted();
    const st=store.state;
    if (!dialog.open || st.voiceRec || st.model!==model || st.project?.p!==project.p || st.version!==version ||
        st.folder!==folder || store.services.api!==api) throw new Error('Il progetto è cambiato. Riapri Intona voce.');
  }
  function refresh() {
    get('key').disabled=get('scale').value==='chromatic';
    for (const [name,,,,unit] of fields) get(name+'-value').textContent=get(name).value+unit;
    get('all').disabled=controls.disabled=busy || !timeline;
    save.disabled=busy || !rendered?.heard;
  }
  function invalidate(target) {
    if (target===get('mix')) return;
    stop();
    rendered=null;
    if ([get('from'),get('to')].includes(target)) profile=selection=null;
    status.textContent=waiting;
    refresh();
  }
  controls.oninput=e=>invalidate(e.target);
  get('all').onclick=()=>{
    get('from').value=String(decimal(timeline.from));
    get('to').value=String(decimal(timeline.to));
    invalidate(get('from'));
  };
  async function perform(button) {
    if (busy || !timeline) return;
    const same=playing?.button===button;
    stop();
    if (same) return;
    busy=true;
    refresh();
    try {
      check();
      if (button===save) {
        if (!rendered?.heard) return;
        const {channels,step}=rendered;
        const recipe={base:take,steps:[step],parts:timeline.parts,bpm:model.bpm};
        assertLocks(model.arr,saveMontage(model.arr,id,'__nuova_take__',recipe));
        status.textContent='Salvo la nuova take…';
        const wav=encodeWav(selection.replace(channels),timeline.rate,32);
        const {file}=await api.saveProcessed(project.p,'voce-intonata',wav,take.stem,{montaggio:recipe});
        check();
        if (!file || takes.some(t=>t.stem===file)) throw new Error('Impossibile creare la nuova take.');
        let report,warning='';
        if (get('mix').checked) {
          status.textContent='Misuro la nuova take e la base…';
          try { report=await autoMix(model,id,file,recipe,store,signal); }
          catch (e) { warning=' · Auto non disponibile · '+e.message; }
          check();
        }
        const result=actions.apply('Intona voce · '+id,arr=>{
          const next=saveMontage(arr,id,file,recipe);
          if (report) next.meta.first_mix={...next.meta.first_mix,[file]:report};
          return next;
        });
        if (result===null) throw new Error('Take non inserita.');
        if (report) store.emit('firstMix',report);
        dialog.close();
        const write=actions.voiceSaved?.();
        if (write && !await write) return;
        toast('Nuova take intonata · '+id+(report ? ' · Auto voce attivo' : warning));
        return;
      }
      await audio.unlock();
      check();
      const bounds=['from','to'].map(name=>get(name).value==='' ? NaN : Number(get(name).value));
      const [from,to]=bounds.map((v,i)=>{
        const edge=i ? timeline.to : timeline.from;
        return v===decimal(edge) ? edge : v;
      });
      selection??=timeline.range(from,to);
      let channels=selection.dry;
      if (button===get('after')) {
        if (!rendered) {
          status.textContent='Cerco le note tenute…';
          const step={action:'pitch_correct',from,to,key:get('key').value,scale:get('scale').value,
            amount:Number(get('amount').value)/100,naturalness:Number(get('naturalness').value)/100,
            retune_ms:Number(get('retune_ms').value)};
          const result=await tuneVoice(channels,timeline.rate,step,signal,profile);
          check();
          profile=result.runs;
          if (!profile.length) throw new Error('Nessuna nota stabile nella frase. Prova un intervallo più lungo.');
          if (!result.seconds) throw new Error('Nessuna correzione da applicare con questi valori.');
          rendered={step,channels:result.channels,seconds:result.seconds};
        }
        channels=rendered.channels;
        status.textContent=rendered.seconds.toFixed(2).replace('.',',')+' s di note elaborate.';
      } else status.textContent='Ascolto della take originale.';
      if (store.state.playing) audio.stop();
      playing=audition(audio,channels,timeline.rate,button);
      playing.src.onended=stop;
      if (button===get('after')) rendered.heard=true;
    } catch (e) {
      if (!signal.aborted) status.textContent=e.message;
    } finally { busy=false; refresh(); }
  }
  for (const button of [get('before'),get('after'),save]) button.onclick=()=>perform(button);
  document.body.appendChild(dialog);
  dialog.showModal();
  try {
    const buffer=await recording(api,audio,take.stem,project.p);
    check();
    const line=voiceTimeline(take,buffer,model);
    const from=Math.max(line.from,bars ? bars[0]*model.barS : line.from);
    const to=Math.min(line.to,bars ? bars[1]*model.barS : line.to);
    for (const [name,value] of [['from',from],['to',to]]) {
      const field=get(name);
      field.min=String(decimal(line.from));
      field.max=String(decimal(line.to));
      field.value=from<to ? String(decimal(value)) : '';
    }
    timeline=line;
    if (line.flat) get('source').textContent+=' · le ripetizioni diventeranno un’unica take';
    status.textContent=from<to ? waiting : 'La selezione è fuori dalla take. Scegli una frase.';
  } catch (e) {
    if (!signal.aborted) status.textContent=e.message;
  } finally { busy=false; refresh(); }
  return dialog;
}
