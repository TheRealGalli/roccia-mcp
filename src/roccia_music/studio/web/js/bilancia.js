// Rebuild the dry instrumental under the takes, never use a render which may
// already contain vocals. All time arguments are absolute song seconds.
import { planStem, planSound, stemPlacements, eventRules, dbToLin, balance, automationAt } from './audio.js';
import { isVoice, printedVoice } from './vista-geo.js';
import { vocalPlan } from './auto-voce.js';
import { measureExisting } from './primo-mix.js';
import { voiceSpectrum } from './spettro-voce.js';
import { calibrate } from './calibra-voce.js';

const round = n => Math.round(n * 1000) / 1000;
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const rate = 24000;

// Subtract only our own last move. Manual adjustments remain the new reference.
export function reference(model) {
  const prior = model.arr.meta?.voice_mix?.changes;
  return model.tracks.filter(t => !t.mute).map(t => {
    const p = Array.isArray(prior) && prior.find(v => v?.id === t.id);
    if (!p) return t;
    const gain_db = p.after === t.gain_db && Number.isFinite(p.before) ? p.before : t.gain_db;
    const eq = p.band && same(t.eq.at(-1), p.band) ? t.eq.slice(0,-1) : t.eq;
    return { ...t, gain_db, eq };
  });
}

export function proposal(model, report) {
  const trim = round(Math.min(0, Math.max(-6, report.masterDb)));
  if (!Number.isFinite(trim)) throw new Error('Margine non misurabile.');
  const changes = [], params = new Map();
  for (const t of reference(model)) {
    const v = isVoice(t) && report.tracks.find(v => v.id === t.id);
    // A silent or unaccompanied lane keeps its earlier vocal treatment.
    if (isVoice(t) && !v?.pairedSeconds) {
      const previous = model.arr.meta?.voice_mix?.changes;
      const prior = Array.isArray(previous) && previous.find(c => c.id === t.id);
      if (prior) changes.push(prior);
      continue;
    }
    const after = round(t.gain_db + trim + (v ? v.deltaDb : 0));
    if (!Number.isFinite(after)) throw new Error('Livello non misurabile.');
    const band = v && v.eq?.[0]?.[1] ? v.eq[0] : null;
    const eq = band ? [...t.eq,band] : t.eq;
    const now = model.byId.get(t.id);
    if (after !== now.gain_db || !same(eq,now.eq)) params.set(t.id,{ gain_db: after, eq });
    if (after !== t.gain_db || band) changes.push({id:t.id, before:t.gain_db, after, band});
  }
  return {
    params, trim,
    apply(arr) {
      for (const track of arr.tracks) {
        const p = params.get(track.id);
        if (!p) continue;
        track.gain_db = p.gain_db;
        if (p.eq.length) track.eq = p.eq;
        else delete track.eq;
      }
      arr.meta = { ...arr.meta, voice_mix: { trim_db:trim, changes } };
      // Keep quieter mastering choices, including custom genre targets.
      arr.master = { ...arr.master, ceiling_db: Math.min(-1, arr.master?.ceiling_db ?? -1) };
      return arr;
    },
  };
}

export function placements(t, model, buffer) {
  const end = model.end.bar * model.barS;
  if (t.kind === 'stem') return planStem(stemPlacements(t.loops, model.barS, buffer.duration), buffer.duration, end);
  return planSound(t.events, {
    bufDur:buffer.duration, root_midi:t.root_midi, soundGain:dbToLin(t.sound_gain_db), endS:end,
    rules:e => eventRules(t,e,model.arr.tracks[t.index],model.stepS),
  });
}

function trackGraph(ctx,t,from,to,barS) {
  const input = ctx.createGain();
  input.channelCount = 2;
  input.channelCountMode = 'explicit';
  input.gain.value = dbToLin(t.gain_db);
  let head = input;
  for (const [hz,db,q] of t.eq) {
    if (hz >= rate/2) continue;
    const f = ctx.createBiquadFilter();
    f.type = 'peaking';
    f.frequency.value = hz;
    f.gain.value = db;
    f.Q.value = q;
    head = head.connect(f);
  }
  for (const a of t.automation) {
    if (!a.points?.length || a.type !== 'volume') continue;
    const g = ctx.createGain();
    g.gain.setValueAtTime(dbToLin(automationAt(a.points,from/barS)),0);
    for (const [bar,db] of a.points) {
      const time = bar * barS;
      if (time > from && time < to) g.gain.exponentialRampToValueAtTime(dbToLin(db),time-from);
    }
    g.gain.exponentialRampToValueAtTime(dbToLin(automationAt(a.points,to/barS)),to-from);
    head = head.connect(g);
  }
  const split = head.connect(ctx.createChannelSplitter(2));
  const merge = ctx.createChannelMerger(2);
  balance(t.pan).forEach((value,i) => {
    const g = ctx.createGain();
    g.gain.value = value;
    split.connect(g,i);
    g.connect(merge,0,i);
  });
  merge.connect(ctx.destination);
  return input;
}

function pack(buffer) {
  // AudioBuffer data is owned by the cache, never transfer those arrays.
  const channels = Array.from({length:Math.min(2,buffer.numberOfChannels)},(_,i)=>buffer.getChannelData(i).slice());
  return {sampleRate:buffer.sampleRate, channels};
}

function measure(voices,backing,signal) {
  const source = 'const calibrate = '+calibrate.toString()+'; onmessage = e => { try { postMessage({result:calibrate(e.data)}) } catch(e) { postMessage({error:e.message}) } };';
  const url = URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
  let worker, cancel;
  return new Promise((resolve,reject) => {
    worker = new Worker(url);
    cancel = () => reject(new Error('Analisi annullata.'));
    signal.addEventListener('abort',cancel,{once:true});
    worker.onmessage = ({data}) => data.error ? reject(new Error(data.error)) : resolve(data.result);
    worker.onerror = () => reject(new Error('Analisi audio non disponibile.'));
    worker.postMessage({voices,backing},[...voices,...backing].flatMap(t=>t.buffer.channels.map(ch=>ch.buffer)));
  }).finally(()=>{
    worker?.terminate();
    URL.revokeObjectURL(url);
    if (cancel) signal.removeEventListener('abort',cancel);
  });
}

// Skip files definitely outside the vocal range before decoding. A hit
// aligned to its end may begin much earlier than the written note.
export function mayOverlap(t,model,from,to) {
  if (t.kind === 'stem') {
    // An uncut stem may ring beyond its last written loop.
    return t.loops.some(l => l.t < to);
  }
  const raw = model.arr.tracks[t.index];
  return t.events.some(e => {
    const rule = eventRules(t,e,raw,model.stepS);
    if (rule.align_end) return true;
    return e.t < to && (!rule.max_s || e.t + rule.max_s > from);
  });
}

// Quick preview of an existing take. Sample dry stereo at distributed
// instants rather than scheduling thousands of offline Web Audio sources.
// Keep the full offline render for the explicit, persistent Balance command.
export async function sampleBacking(model,tracks,audio,project,from,to,signal,progress) {
  const hz=6000, length=Math.ceil((to-from)*hz);
  const left=new Float32Array(length), right=new Float32Array(length);
  let count=0;
  for (const t of tracks) {
    signal.throwIfAborted();
    const buf=await audio.sample(t.ref,project);
    signal.throwIfAborted();
    const l=buf.getChannelData(0), r=buf.numberOfChannels>1 ? buf.getChannelData(1) : l;
    const [panL,panR]=balance(t.pan);
    const moves=t.automation.filter(a=>a.type==='volume' && a.points?.length);
    for (const h of placements(t,model,buf)) {
      const first=Math.max(0,Math.ceil((h.start-from)*hz));
      const last=Math.min(length,Math.ceil((h.start+h.dur-from)*hz));
      if (first>=last || !h.gain) continue;
      const stride=buf.sampleRate*h.rate/hz;
      let pos=((h.offset_s || 0)+(from+first/hz-h.start)*h.rate)*buf.sampleRate;
      for (let i=first;i<last;) {
        const bar=(from+i/hz)/model.barS;
        let db=t.gain_db;
        for (const a of moves) db+=automationAt(a.points,bar);
        const g=h.gain*dbToLin(db), end=Math.min(last,i+300);
        for (;i<end;i++,pos+=stride) {
          const index=Math.max(0,Math.floor(pos));
          left[i]+=(l[index] || 0)*g*panL;
          right[i]+=(r[index] || 0)*g*panR;
        }
      }
    }
    progress(++count/tracks.length);
    if (count%6===0) await new Promise(resolve=>setTimeout(resolve,0));
  }
  return {length,sampleRate:hz,numberOfChannels:2,duration:to-from,getChannelData:i=>i ? right : left};
}

// Printed returns contribute to the bed under the singer. Do not treat
// a quiet echo as a dry take to expand or boost to the level of the lead.
const performanceTrack = t => isVoice(t) && !printedVoice(t);

export async function analyzeSong(model, audio, project, signal, progress, leadId=null) {
  const tracks = leadId ? model.tracks.filter(t=>!t.mute && (!performanceTrack(t) || t.id===leadId)) : reference(model);
  const voices = [];
  let from = Infinity, to = 0;
  let frames = 0;
  for (const t of tracks.filter(performanceTrack)) {
    const buffer = await audio.sample(t.ref, project);
    signal.throwIfAborted();
    const clips = placements(t,model,buffer).map(h => {
      from = Math.min(from,h.start);
      to = Math.max(to,h.start+h.dur);
      return { start:h.start, end:h.start+h.dur, offset:h.offset_s || 0, gain:h.gain };
    });
    if (!clips.length) continue;
    frames += buffer.length * Math.min(2,buffer.numberOfChannels);
    if (frames > 120e6 || to-from > 600) throw new Error('Registrazione troppo lunga per l’analisi locale. Prova con una take più corta.');
    voices.push({id:t.id,db:t.gain_db,pan:t.pan,buffer:leadId ? buffer : pack(buffer),clips});
  }
  if (!voices.length) throw new Error('Registra prima una frase nella Tela.');
  if (voices.length > 2) throw new Error('Sono supportate due linee vocali.');
  const base = tracks.filter(t=>!performanceTrack(t) && mayOverlap(t,model,from,to));
  if (leadId) {
    const beat=await sampleBacking(model,base,audio,project,from,to,signal,progress);
    return vocalPlan(await measureExisting(voices[0],beat,from,signal,voiceSpectrum),model);
  }
  const ctx = new OfflineAudioContext(2,Math.ceil((to-from)*rate),rate);
  let count = 0;
  for (const t of base) {
    signal.throwIfAborted();
    progress(++count / base.length);
    const buffer = await audio.sample(t.ref,project);
    signal.throwIfAborted();
    let input;
    for (const hit of placements(t,model,buffer)) {
      const start = Math.max(hit.start,from), end = Math.min(hit.start+hit.dur,to);
      if (start >= end || !hit.gain) continue;
      input ??= trackGraph(ctx,t,from,to,model.barS);
      const src = ctx.createBufferSource(), gain = ctx.createGain();
      src.buffer = buffer;
      src.playbackRate.value = hit.rate;
      gain.gain.value = hit.gain;
      src.connect(gain).connect(input);
      src.start(start-from,(hit.offset_s || 0)+(start-hit.start)*hit.rate);
      src.stop(end-from);
    }
  }
  const buffer = await ctx.startRendering();
  signal.throwIfAborted();
  const backing = [{id:'base', db:0, buffer:pack(buffer), clips:[{start:from, end:to, offset:0}]}];
  return measure(voices,backing,signal);
}

const fmt = n => (n>0?'+':'')+n.toFixed(1).replace('.',',')+' dB';

// The two envelopes share timestamps. Gaps are rests, never compress them
// away when using the drawing to jump back into a phrase.
function chart(canvas,frames,audio,signal,after,listen) {
  const ctx = canvas.getContext('2d');
  const start = frames[0].time, end = frames.at(-1).end;
  const span = Math.max(.05,end-start);
  const x = t=>(t-start)/span*canvas.width;
  const mid = canvas.height/2;
  let raf, last, lastMode;
  function paint() {
    if (signal.aborted) return;
    raf = requestAnimationFrame(paint);
    const head = Math.round(x(audio.position()));
    const showMix = after();
    if (head === last && lastMode === showMix) return;
    lastMode = showMix;
    last = head;
    ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.fillStyle = '#514940';
    ctx.fillRect(0,mid,canvas.width,1);
    const width = Math.min(7,canvas.width/frames.length*.8);
    for (const f of frames) {
      for (const [dry,wet,sign,color] of [[f.voiceDb,f.afterVoiceDb,-1,'#ff616c'],[f.baseDb,f.afterBaseDb,1,'#fff3c4']]) {
        const height = v => sign*(mid-4)*Math.max(0,Math.min(1,(v+55)/55));
        const left = Math.min(canvas.width-width,x(f.time));
        ctx.fillStyle = color;
        if (showMix) {
          ctx.globalAlpha = .32;
          ctx.fillRect(left,mid,width,height(dry));
          ctx.globalAlpha = 1;
        }
        ctx.fillRect(left,mid,width,height(showMix ? wet : dry));
      }
    }
    // A dot belongs at the first simultaneous hit within a bin. Use its
    // real time even when a long take groups several windows per bar.
    ctx.fillStyle = '#ff9374';
    for (const f of frames) {
      if (f.overlapTime == null) continue;
      ctx.beginPath();
      ctx.arc(Math.max(5,Math.min(canvas.width-5,x(f.overlapTime))),7,4,0,2*Math.PI);
      ctx.fill();
    }
    ctx.fillStyle = '#62b8f2';
    ctx.fillRect(head,0,3,canvas.height);
  }
  signal.addEventListener('abort',()=>cancelAnimationFrame(raf),{once:true});
  canvas.onclick = e => {
    const rect = canvas.getBoundingClientRect();
    const at = start + (e.clientX-rect.left)/rect.width*span;
    if ((e.clientY-rect.top)/rect.height < .25) {
      let nearest = null, distance = 10 / rect.width * span;
      for (const {overlapTime} of frames) {
        if (overlapTime == null || Math.abs(at-overlapTime) > distance) continue;
        distance = Math.abs(at-overlapTime);
        nearest = overlapTime;
      }
      if (nearest != null) return listen(nearest);
    }
    listen(at);
  };
  paint();
}

export async function openBalance(store) {
  const { audio,actions,ascolta } = store.services;
  if (document.querySelector('dialog[open]') || store.state.voiceRec || store.state.view !== 'tela') return;
  if (actions.placingSound?.()) return actions.toast('Conferma o scarta il suono in prova.');
  const { model, project, version, folder } = store.state;
  if (!project || !model || !audio?.setLive) return;
  ascolta?.stop();
  if (store.state.solo.length || store.state.mute.length) return actions.toast('Disattiva Solo e Muto per bilanciare il mix completo.');
  let resume;
  const control = new AbortController();
  const { signal } = control;
  const dialog = document.createElement('dialog');
  dialog.className = 'voce-chain bilancia';
  dialog.setAttribute('aria-labelledby','bilancia-titolo');
  dialog.innerHTML = `
    <header><h2 id="bilancia-titolo">Voce e base</h2><button class="vc-close" aria-label="Chiudi e scarta la prova">×</button></header>
    <p role="status">Leggo le take attive…</p>
    <progress max="1" aria-label="Analisi della base"></progress>
    <section hidden>
      <div class="bc-labels"><span>● Voce</span><span>Base ●</span></div>
      <canvas width="960" height="152" title="Clic per ascoltare da qui" aria-label="Livelli di partenza nelle frasi registrate"></canvas>
      <div class="bc-results"></div>
      <p class="bc-info"></p>
      <footer>
        <button class="bc-play">▶ Ascolta</button>
        <button class="bc-compare" aria-pressed="false">Prima</button>
        <button class="bc-keep pieno">Tieni mix</button>
      </footer>
    </section>`;
  document.body.append(dialog);
  const el = s=>dialog.querySelector(s);
  const status = el('[role=status]'), progress = el('progress');
  const play = el('.bc-play'), compare = el('.bc-compare'), keep = el('.bc-keep');
  let trial, applied = false, before = false;
  const unwatch = store.on('change',()=>{
    const s = store.state;
    if (s.model !== model || s.project?.p !== project.p || s.folder !== folder || s.version !== version ||
        s.voiceRec || s.view !== 'tela') close();
    play.textContent = s.playing ? 'Ⅱ Pausa' : '▶ Ascolta';
  });
  function close() {
    if (signal.aborted) return;
    unwatch();
    control.abort();
    if (applied) for (const id of trial.params.keys()) audio.setLive(id,null);
    if (model===store.state.model) resume?.();
    dialog.close();
    dialog.remove();
  }
  el('.vc-close').onclick = close;
  dialog.oncancel = e=>{e.preventDefault(); close();};
  dialog.onclose = close;
  dialog.showModal();
  try {
    const report = await analyzeSong(model,audio,project.p,signal,v=>{
      progress.value = v;
      status.textContent = v<1 ? 'Ricostruisco la base sotto la voce…' : 'Confronto i livelli nelle frasi cantate…';
    });
    if (signal.aborted) return;
    progress.hidden = true;
    const warning = report.warnings.join(' ');
    if (!report.frames.length || !report.tracks.some(t=>t.pairedSeconds>0)) {
      status.textContent = warning || 'Non trovo voce e base insieme. Registra una frase sulla musica.';
      return;
    }
    trial = proposal(model,report);
    const hasChange = trial.params.size > 0;
    el('section').hidden = false;
    status.textContent = 'Livelli stimati nelle frasi cantate · tocca per ascoltare';
    let started = store.state.playing;
    const listen = time => { started = true; audio.play(time); };
    chart(el('canvas'),report.frames,audio,signal,()=>!before,listen);
    if (report.overlapSeconds) {
      const together = document.createElement('span');
      together.className = 'bc-together';
      together.textContent = '● Due voci';
      el('.bc-labels').firstElementChild.after(together);
      el('canvas').setAttribute('aria-label','Voce e base. I puntini indicano dove le due voci cantano insieme.');
    }
    function line(title, text) {
      const row = document.createElement('div'), label = document.createElement('span');
      label.textContent = title;
      row.append(label,document.createTextNode(text));
      el('.bc-results').append(row);
    }
    for (const v of report.tracks) {
      const presence = v.eq[0]?.[1];
      line(v.id.replace(/^voce$/,'Voce 1').replace(/^voce-2$/,'Voce 2'), v.pairedSeconds
        ? fmt(v.deltaDb)+(presence ? '  ·  presenza '+fmt(presence) : '') : 'Invariata');
    }
    if (report.tracks.length === 2 && report.tracks.every(t => t.pairedSeconds)) {
      const together = report.overlapSeconds;
      line('Voci sulla base', together ? (together < .1 ? '< 0,1' : together.toFixed(1).replace('.',','))+' s insieme' : 'Alternate');
    }
    line('Volume comune',trial.trim ? fmt(trial.trim) : 'Invariato');
    el('.bc-info').textContent = [warning, hasChange
      ? 'Prova sul mix intero. Il master finale si calcola al render. Le take restano intatte.'
      : 'La proposta coincide con le impostazioni attuali.'].filter(Boolean).join(' ');
    const first = Math.max(0,(report.firstPaired ?? report.frames[0].time)-.25);
    play.textContent = store.state.playing ? 'Ⅱ Pausa' : '▶ Ascolta';
    play.onclick = ()=>{
      if (store.state.playing) audio.stop();
      else listen(started ? undefined : first);
    };
    dialog.onkeydown = e=>{
      if (e.key===' ' && !e.repeat && e.target.tagName !== 'BUTTON') { e.preventDefault(); play.click(); }
    };
    compare.hidden = keep.hidden = !hasChange;
    if (!hasChange) return;
    resume=store.services.pauseMonitorMix?.();
    function preview() {
      applied = true;
      // Use the same live engine on both sides, otherwise the mastered render
      // would make the comparison depend on playback mode.
      for (const [id,p] of trial.params) {
        const t = model.byId.get(id);
        audio.setLive(id,before ? {gain_db:t.gain_db,eq:t.eq} : p,true);
      }
      compare.setAttribute('aria-pressed',String(before));
      compare.textContent = before ? 'Dopo' : 'Prima';
      keep.disabled = before;
      el('.bc-results').classList.toggle('originale',before);
      status.textContent = (before ? 'Originale' : 'Prova mix')+' · livelli stimati · tocca per ascoltare da lì';
    }
    compare.onclick = ()=>{before = !before; preview();};
    keep.onclick = ()=>{
      if (signal.aborted || before || store.state.model!==model) return;
      unwatch();
      const result = actions.apply('Bilancia voce e base',trial.apply);
      close();
      if (result) actions.toast('Mix applicato · salva la versione per il render e la revisione con l’AI.');
    };
    preview();
  } catch (e) {
    if (signal.aborted) return;
    if (applied) close();
    progress.hidden = true;
    status.textContent = 'Analisi interrotta. '+e.message;
    if (!dialog.open) actions.toast(status.textContent);
  }
}
