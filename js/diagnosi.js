import { requests } from './azioni-mcp.js';
import { studioRows, rowLabel } from './row-refs.js';
import { selRows, selZone, songGrid } from './vista-geo.js';

const versionOK=v=>typeof v==='string' && /^v[1-9]\d*$/.test(v);
const validText=(s,max=600)=>typeof s==='string' && s.length<=max;
const span=x=>Array.isArray(x) && x.length===2 && x.every(Number.isFinite) && x[0]>=0 && x[1]>x[0];
const count=x=>Number.isSafeInteger(x) && x>=0;
const decimal=n=>n.toFixed(1).replace('.',',');
const clock=s=>{
  const ds=Math.round(s*10);
  return Math.floor(ds/600)+':'+String(Math.floor(ds/10)%60).padStart(2,'0')+','+ds%10;
};

// The backend verifies the score digest. Resolve navigation against the
// current model, never a path, command or URL supplied by a project file.
export function checkReview(report,model,version) {
  const {schema,sha256,issues,render,coverage:c,summary}=report || {};
  const invalid=()=>new Error('La diagnosi non corrisponde a questa versione.');
  if (schema!=='roccia.mix-review/1' || !versionOK(version) || report.version!==version ||
      !validText(sha256,64) || !/^[a-f0-9]{64}$/.test(sha256) || !validText(summary) ||
      !Array.isArray(issues) || issues.length>512 || ![c?.measured,c?.active,c?.windows].every(count) ||
      c.measured>c.active || !validText(render?.status,64)) throw invalid();
  const end=model.end.bar*model.barS;
  for (const i of issues) {
    if (!Array.isArray(i?.tracks) || !i.tracks.every(id=>typeof id==='string' && model.byId.has(id)) ||
        !['review','warning'].includes(i.severity) || !validText(i.title) ||
        !validText(i.reason) || !validText(i.action) || (i.section!=null && !validText(i.section)) ||
        (i.band_hz!=null && !span(i.band_hz)) || (i.overlap_ms!=null && !(Number.isFinite(i.overlap_ms) && i.overlap_ms>=0)) ||
        (i.bars!=null && (!span(i.bars) || i.bars[1]>model.end.bar+.001)) ||
        (i.seconds!=null && (!span(i.seconds) || i.seconds[1]>end+.01))) throw invalid();
  }
  if (render.status==='matched_score' &&
      ![render.lufs,render.true_peak_db,render.target_lufs,render.ceiling_db].every(Number.isFinite)) throw invalid();
  return report;
}

// Tela selects whole bars. Listening includes some context on either side
// and keeps the full mix. An untimed source finding starts at the entrance,
// without claiming that the reported peak is at that particular instant.
export function reviewTarget(issue,model) {
  const ids=issue.tracks;
  if (!ids.length) return null;
  const {barS}=model;
  const times=issue.seconds || issue.bars?.map(b=>b*barS);
  const bars=issue.bars || times?.map(s=>s/barS);
  const entry=ids.map(id=>{
    const t=model.byId.get(id);
    return t.kind==='stem' ? t.loops.reduce((s,p)=>Math.min(s,p.t),Infinity) : t.events[0]?.t??Infinity;
  }).reduce((a,b)=>Math.min(a,b),Infinity);
  const start=times?.[0]??entry;
  const end=times?.[1]??(entry+2*barS);
  const zone=bars && [Math.floor(bars[0]),Math.min(model.bars,Math.ceil(bars[1]))];
  const loop=Number.isFinite(start) && start<model.end.bar*barS ?
    [Math.max(0,Math.floor((start-.35)/barS)),Math.min(model.end.bar,Math.ceil((end+.35)/barS))] : null;
  return {ids,zone,loop,times};
}

function node(parent,tag,text='',cls='') {
  const el=document.createElement(tag);
  if (cls) el.className=cls;
  if (text) el.textContent=text;
  parent.appendChild(el);
  return el;
}
function button(parent,label,cls,run) {
  const el=node(parent,'button',label,cls);
  el.type='button';
  el.onclick=run;
  return el;
}

function overview(parent,{render,coverage}) {
  const grid=node(parent,'div','','dg-metrics');
  function metric(label,value,context) {
    const cell=node(grid,'div');
    node(cell,'span',label);
    node(cell,'strong',value);
    node(cell,'small',context);
  }
  metric('Tracce attive',coverage.measured+' / '+coverage.active,'analizzate');
  if (render.status==='matched_score') {
    metric('Loudness',decimal(render.lufs)+' LUFS','obiettivo '+decimal(render.target_lufs));
    metric('Picco reale',decimal(render.true_peak_db)+' dBTP','limite '+decimal(render.ceiling_db));
  } else {
    const empty=node(grid,'div','','dg-noprint');
    node(empty,'span','Master');
    node(empty,'p',render.status==='missing' ? 'Manca il render. Puoi già verificare le sorgenti.' :
      'Il render non è verificato per questa versione. Mostro solo le sorgenti.');
  }
  const lines=[];
  if (coverage.windows) lines.push(coverage.windows===1 ? '1 finestra analizzata.' : coverage.windows+' finestre analizzate.');
  if (coverage.limited) lines.push('Analisi parziale.');
  lines.push('Le stime precedono gli insert.');
  if (render.status==='matched_score') lines.push('LUFS e picco provengono dal render salvato.');
  node(parent,'p',lines.join(' '),'dg-scope');
}

export async function openDiagnosis(store) {
  const {api,audio,actions,midi,ascolta}=store.services;
  const {project,model,folder,version,dirty,voiceRec,demo,backend}=store.state;
  if (document.querySelector('dialog[open]')) return;
  if (!project?.p || !model || !versionOK(version) || dirty || voiceRec || midi?.pending?.length)
    return actions.toast('Salva una versione del brano prima della diagnosi.');
  if (demo || api?.demo || !api?.reviewMix) return actions.toast('Apri un tuo progetto per leggere la diagnosi.');
  const p=project.p, local=(backend || api.mode)==='server';
  const dialog=node(document.body,'dialog','','diagnosi');
  dialog.setAttribute('aria-label','Diagnosi del mix');
  const top=node(dialog,'header');
  const title=node(top,'div');
  node(title,'small',version+' · '+(model.title || 'Brano'));
  node(title,'h2','Diagnosi del mix');
  button(top,'×','dg-close',close).setAttribute('aria-label','Chiudi diagnosi');
  const status=node(dialog,'p','','dg-status');
  status.setAttribute('role','status');
  const body=node(dialog,'div','','dg-body');
  const footer=node(dialog,'footer');
  const feedback=node(footer,'span');
  feedback.setAttribute('role','status');
  const refresh=button(footer,'Aggiorna','dg-refresh',load);
  let alive=true, borrowed=null, generation=0;
  const sameProject=()=>store.state.project?.p===p && store.state.folder===folder && store.services.api===api;
  const same=()=>sameProject() && store.state.version===version && store.state.model===model &&
    !store.state.voiceRec && !store.state.dirty && !midi?.pending?.length;
  const off=store.on('change',()=>{ if (!same()) close(); });
  function close(jumpTo) {
    if (!alive) return;
    alive=false;
    off();
    restore(jumpTo);
    dialog.close();
    dialog.remove();
  }
  function restore(jumpTo) {
    if (!borrowed) return;
    const prev=borrowed;
    borrowed=null;
    prev.btn.textContent=prev.label;
    prev.btn.setAttribute('aria-pressed','false');
    if (!sameProject() || store.state.voiceRec) return;
    if (store.state.version!==version || store.state.model!==model) {
      if (store.state.loop?.every((v,k)=>v===prev.range[k]))
        audio.setLoop(prev.loop?.[1]<=store.state.model?.bars ? prev.loop : null);
      return;
    }
    audio.stop();
    audio.setLoop(prev.loop);
    const at=Number.isFinite(jumpTo) ? jumpTo : prev.position;
    audio.seek(at);
    if (prev.playing) audio.play(at);
  }
  async function listen(btn,target) {
    if (!alive || !same()) return;
    if (ascolta?.active || store.state.solo?.length || store.state.mute?.length) {
      feedback.textContent='Disattiva Solo e Muto per ascoltare nel mix.';
      return;
    }
    if (borrowed?.btn===btn) { restore(); return; }
    feedback.textContent='';
    const prior=borrowed || {playing:store.state.playing,position:audio.position(),loop:store.state.loop};
    if (borrowed) {
      borrowed.btn.textContent=borrowed.label;
      borrowed.btn.setAttribute('aria-pressed','false');
    }
    const token=borrowed={...prior,btn,label:btn.textContent,range:target.loop};
    try {
      audio.stop();
      audio.setLoop(target.loop);
      btn.textContent='■ Ferma';
      btn.setAttribute('aria-pressed','true');
      await audio.play(target.loop[0]*model.barS);
    } catch {
      if (borrowed!==token) return;
      restore();
      feedback.textContent='Ascolto non disponibile. Verifica le sorgenti.';
    }
  }
  async function jump(target) {
    if (!alive || !same()) return;
    if (ascolta?.active) { feedback.textContent='Torna al mix prima di selezionare altre tracce.'; return; }
    close(target.times?.[0]);
    if (store.state.view!=='tela' && !await actions.openView('tela')) return;
    if (!same()) return;
    actions.select(target.zone ? selZone(songGrid(model),model,target.ids,target.zone) : selRows(target.ids));
    if (target.times) audio?.seek?.(target.times[0]);
  }
  function finding(item,index,labels) {
    const target=reviewTarget(item,model);
    const card=node(body,'details','','dg-issue');
    card.open=index===0;
    const summary=node(card,'summary');
    node(summary,'span',rowLabel(index+1),item.severity==='warning'?'dg-warning':'dg-number');
    const heading=node(summary,'div');
    node(heading,'strong',item.title);
    const tracks=item.tracks.map(id=>labels.get(id) || id).join(' + ');
    node(heading,'small',tracks || 'Master');
    const place=[item.section,target?.times && target.times.map(clock).join('–')].filter(Boolean).join(' · ');
    if (place) node(summary,'small',place,'dg-where');
    const text=node(card,'div','','dg-text');
    const details=[];
    if (item.severity==='warning') details.push('Attenzione');
    if (target?.zone) {
      const [a,b]=target.zone;
      details.push(b===a+1 ? 'Battuta '+a : 'Battute '+a+'–'+(b-1));
    }
    if (item.band_hz) details.push(item.band_hz.join('–')+' Hz');
    if (details.length) node(text,'small',details.join(' · '),'dg-info');
    node(text,'p',item.reason);
    if (item.action) node(text,'p',item.action,'dg-action');
    if (item.protected) {
      const reasons=item.tracks.filter(id=>validText(item.holds?.[id],300)).map(id=>id+' · '+item.holds[id]);
      node(text,'p',reasons.join(' · ') || 'Protezione attiva','dg-protected');
    }
    if (target) {
      const tools=node(text,'div','','dg-tools');
      if (target.loop && item.code!=='unavailable' && audio?.play && !audio.stub) {
        const play=button(tools,target.times ? '▶ Ascolta nel mix' : '▶ Ascolta dall’ingresso','dg-play',()=>listen(play,target));
        play.setAttribute('aria-pressed','false');
      }
      button(tools,'Apri in Tela','dg-jump',()=>jump(target));
    }
    card.ontoggle=()=>{
      if (!card.open && borrowed && card.contains(borrowed.btn)) restore();
    };
  }
  function request() {
    // The prompt is built from the saved version only. Never copy analysis
    // prose, file references, absolute paths or live selection from the report.
    const entry=requests({...store.state,selection:{tracks:[],bars:null}}).find(r=>r.key==='diagnosis');
    if (!entry) return;
    const box=node(body,'section','','dg-request');
    node(box,'h3','Prepara la diagnosi');
    node(box,'p','Copia la richiesta e incollala nella chat con l’AI collegata a Roccia MCP. Quando ha finito, premi Aggiorna.');
    const copy=button(box,'Copia richiesta','dg-copy pieno',async()=>{
      if (!alive || !same()) return;
      try {
        await navigator.clipboard.writeText(entry.text);
        copy.textContent='✓ Copiata';
      } catch {
        field.hidden=false;
        field.focus();
        field.select();
      }
    });
    const field=node(box,'textarea');
    field.hidden=true;
    field.readOnly=true;
    field.setAttribute('aria-label','Richiesta da copiare');
    field.value=entry.text;
    node(box,'small','Il testo contiene il nome del progetto e la versione. L’audio resta sul computer.');
  }
  async function load() {
    if (!alive || !same() || refresh.disabled) return;
    restore();
    const id=++generation;
    refresh.disabled=true;
    feedback.textContent='';
    body.replaceChildren();
    status.textContent=local ? 'Analizzo le tracce sul computer…' : 'Cerco la diagnosi della versione salvata…';
    status.classList.add('dg-busy');
    try {
      const report=await api.reviewMix(p,version);
      if (!alive || !same() || id!==generation) return;
      if (!report) {
        status.textContent='Non c’è ancora una diagnosi per '+version+'.';
        request();
        return;
      }
      checkReview(report,model,version);
      status.textContent=report.summary;
      overview(body,report);
      const labels=new Map(studioRows(model).flatMap(row=>row.tracks.map(t=>[t.id,'#'+rowLabel(row.number)+' '+t.id])));
      report.issues.forEach((issue,i)=>finding(issue,i,labels));
      feedback.textContent='Sola lettura · '+version;
    } catch (e) {
      if (!alive || !same() || id!==generation) return;
      body.replaceChildren();
      status.textContent=e.status===409 ? 'La versione è cambiata. Riaprila prima di ripetere la diagnosi.' :
        e.status===403 ? 'Riapri la cartella di Roccia MCP per consentire la lettura del progetto.' :
        e.status===404 ? 'Diagnosi non trovata per '+version+'.' :
        e.status===422 ? 'Verifica che il progetto e le sorgenti siano leggibili.' :
        e.status===501 ? 'Il browser non può verificare questa versione. Riaprila in Chrome.' :
        'Non riesco a verificare la diagnosi di '+version+'.';
      if (!local && ![403,409,501].includes(e.status)) request();
    } finally {
      if (alive && id===generation) {
        refresh.disabled=false;
        status.classList.remove('dg-busy');
      }
    }
  }
  dialog.oncancel=e=>{e.preventDefault(); close();};
  dialog.onclose=close;
  dialog.showModal();
  await load();
  return dialog;
}
