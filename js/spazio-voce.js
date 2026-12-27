import { buildModel } from './model.js';
import { analyzeSpace, spaceDraft } from './spazio-misura.js';
import { equal } from './gesto.js';

const decimal=n=>Number(n.toFixed(2)).toString().replace('.',',');

function chart(canvas,row,range,barS) {
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#322e2b';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  const x=s=>canvas.width*(s/barS-range[0])/(range[1]-range[0]);
  ctx.fillStyle='#ff9152';
  for (const {start,end,strength} of row.runs) {
    ctx.fillRect(x(start),0,Math.max(1,x(end)-x(start)),canvas.height*strength);
  }
}

// Both sides borrow live playback so a rendered, louder master cannot bias A/B.
// The source model is immutable until the single confirmation at the end.
export async function openSpace(store) {
  const {model,version,folder,project,selection,voiceRec,loop}=store.state;
  const {actions,audio,ascolta,monitorState}=store.services;
  if (!model || !project?.p || voiceRec || document.querySelector('dialog[open]')) return;
  if (version==='live') return actions.toast('Attendi la pubblicazione della versione.');
  if (actions.placingSound?.()) return actions.toast('Conferma o scarta il suono in prova.');
  if (!audio?.sample || !audio.update) return actions.toast('Attiva l’audio per misurare la voce.');
  ascolta?.stop();
  if (store.state.solo?.length || store.state.mute?.length) return actions.toast('Disattiva Solo e Muto per confrontare la base completa.');
  const monitor=monitorState?.() || {};
  const range=[...(selection?.bars || loop || [0,model.bars])];
  range[1]=Math.min(range[1],model.end.bar);
  const dialog=document.createElement('dialog');
  dialog.className='voce-chain spazio-voce';
  dialog.setAttribute('aria-labelledby','spazio-title');
  dialog.innerHTML=`
    <header><h2 id="spazio-title">Spazio voce</h2><button class="vc-close" aria-label="Chiudi">×</button></header>
    <p class="sv-scope"></p>
    <p class="vc-status" role="status">Misuro le frasi della voce…</p>
    <section hidden>
      <p>In arancione vedi dove voce e strumenti si sovrappongono tra 1 e 3 kHz. Prova ad abbassare la base in quei punti.</p>
      <div class="sv-rows"></div>
      <label class="sv-amount">Intensità <input type="range" min="1" max="100" value="70"><output>70%</output></label>
      <p class="sv-auto"></p>
      <footer>
        <div class="sv-ab">
          <button class="sv-before" aria-pressed="false">A · Originale</button>
          <button class="sv-after" aria-pressed="true">B · Prova</button>
          <button class="sv-play">▶ Ascolta</button>
        </div>
        <button class="sv-save pieno">Applica</button>
      </footer>
      <p>Stima sulle sorgenti prima degli insert. Puoi ritoccare le curve di volume in Movimento.</p>
    </section>
    <p class="sv-note"></p>`;
  const el=sel=>dialog.querySelector(sel);
  const status=el('.vc-status'), note=el('.sv-note'), scope=el('.sv-scope');
  const before=el('.sv-before'), after=el('.sv-after'), save=el('.sv-save');
  const slider=el('input[type=range]'), play=el('.sv-play');
  const controller=new AbortController(), {signal}=controller;
  const same=()=>store.state.model===model && store.state.project?.p===project.p &&
    store.state.folder===folder && store.state.version===version && !store.state.voiceRec;
  let borrowed=null;
  const off=store.on('change',()=>{ if (!same()) close(); });
  const unmix=store.on('monitorChanged',()=>{ if (!equal(monitorState?.() || {},monitor)) close(); });
  function close() {
    if (signal.aborted) return;
    controller.abort();
    off();
    unmix();
    if (borrowed && same()) {
      audio.stop();
      audio.setLoop(loop);
      audio.update(model);
      audio.seek(borrowed.position);
      if (borrowed.playing) audio.play(borrowed.position);
    } else if (borrowed && store.state.folder===folder && store.state.project?.p===project.p &&
               store.state.model && !store.state.voiceRec && equal(store.state.loop,range)) {
      // A newer revision owns its own audio model. Return just the temporary
      // loop if it still belongs to this trial, never revive old sources.
      audio.setLoop(loop && loop[1]<=store.state.model.bars ? loop : null);
    }
    dialog.close();
    dialog.remove();
  }
  el('.vc-close').onclick=close;
  dialog.oncancel=e=>{ e.preventDefault(); close(); };
  dialog.onclose=close;
  scope.textContent='Battute '+range.join('–')+' · '+(selection?.bars ? 'selezione' : loop ? 'loop' : 'brano');
  document.body.appendChild(dialog);
  dialog.showModal();
  try {
    const report=await analyzeSpace({model,selection,range,monitor,audio,project:project.p,signal,
      progress:(id,i,n)=>{status.textContent='Misuro '+id+' · '+(i+1)+' di '+n;}});
    if (signal.aborted || !same()) return;
    scope.textContent=report.lead+' · '+scope.textContent;
    note.textContent=report.skipped.length ? 'Escluse · '+report.skipped.join(' · ') : '';
    if (!report.rows.length) {
      status.textContent='Nessuna sovrapposizione rilevante sulle tracce musicali modificabili. Voce, basso e batteria restano invariati.';
      return dialog;
    }
    if (report.reserve>=2.5) {
      status.textContent='Auto voce ha già riservato tutto lo spazio previsto.';
      return dialog;
    }
    el('section').hidden=false;
    el('.sv-auto').textContent=monitor.auto ? 'Auto attivo · fino a '+decimal(report.reserve)+' dB di attenuazione già previsti.' : '';
    let trial, original=false;
    const boxes=new Map();
    for (const row of report.rows) {
      const line=document.createElement('label');
      const check=document.createElement('input'), name=document.createElement('span');
      const canvas=document.createElement('canvas'), amount=document.createElement('span');
      check.type='checkbox';
      check.checked=true;
      check.onchange=refresh;
      name.textContent=row.id;
      name.title=row.id;
      canvas.width=500;
      canvas.height=46;
      const duration=decimal(row.runs.reduce((sum,r)=>sum+r.duration,0))+' s';
      canvas.setAttribute('aria-label','Sovrapposizione · '+duration);
      chart(canvas,row,range,model.barS);
      line.append(check,name,canvas,amount);
      el('.sv-rows').appendChild(line);
      boxes.set(row.id,{check,amount,duration});
    }
    const selected=()=>new Set([...boxes].filter(([,v])=>v.check.checked).map(([id])=>id));
    function preview() {
      if (!borrowed) return;
      audio.update(buildModel(original ? model.arr : trial.arr,model),null,true);
    }
    function refresh() {
      trial=spaceDraft(model,report,Number(slider.value)/100,selected());
      el('output').textContent=slider.value+'%';
      for (const [id,{check,amount,duration}] of boxes) {
        const change=trial.changed.find(c=>c.id===id);
        amount.textContent=check.checked && change ? duration+' · −'+decimal(change.db)+' dB' : 'Invariata';
      }
      before.setAttribute('aria-pressed',String(original));
      after.setAttribute('aria-pressed',String(!original));
      save.disabled=original || !trial.changed.length;
      status.textContent=!trial.changed.length ? 'Nessuna variazione da applicare.' :
        original ? 'A · Livelli attuali' : 'B · Riduzione massima per traccia';
      preview();
    }
    before.onclick=()=>{ original=true; refresh(); };
    after.onclick=()=>{ original=false; refresh(); };
    slider.oninput=refresh;
    play.onclick=async()=>{
      if (!same() || signal.aborted) return;
      if (borrowed && store.state.playing) {
        audio.stop();
        play.textContent='▶ Ascolta';
        return;
      }
      borrowed??={playing:store.state.playing,position:audio.position()};
      audio.stop();
      audio.setLoop(range);
      preview();
      const start=Math.min(...report.rows.filter(row=>boxes.get(row.id).check.checked).map(r=>r.runs[0].start));
      try {
        await audio.play(Math.max(range[0]*model.barS,Number.isFinite(start) ? start-.35 : 0));
        play.textContent='■ Ferma';
      } catch (e) { status.textContent=e.message; }
    };
    save.onclick=()=>{
      if (!same() || signal.aborted || original || !trial.changed.length) return;
      close();
      const result=actions.apply('Spazio voce · '+report.lead,()=>trial.arr);
      if (result) actions.toast('Spazio voce applicato · puoi ritoccare il volume in Movimento.');
    };
    refresh();
  } catch (e) {
    if (signal.aborted) return;
    el('section').hidden=true;
    status.textContent=e.message;
  }
  return dialog;
}
