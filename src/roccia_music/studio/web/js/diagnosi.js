import { t as txt } from './lingua.js';
import { requests } from './azioni-mcp.js';
import { studioRows, rowLabel } from './row-refs.js';
import { selRows, selZone, songGrid } from './vista-geo.js';

const versionOK=v=>typeof v==='string' && /^v[1-9]\d*$/.test(v);
const validText=(s,max=600)=>typeof s==='string' && s.length<=max;
const span=x=>Array.isArray(x) && x.length===2 && x.every(Number.isFinite) && x[0]>=0 && x[1]>x[0];
const count=x=>Number.isSafeInteger(x) && x>=0;
const decimal=n=>n.toFixed(1).replace('.',txt(',','.'));
const clock=s=>{
  const ds=Math.round(s*10);
  return Math.floor(ds/600)+':'+String(Math.floor(ds/10)%60).padStart(2,'0')+txt(',','.')+ds%10;
};

// The backend verifies the score digest. Resolve navigation against the
// current model, never a path, command or URL supplied by a project file.
export function checkReview(report,model,version) {
  const {schema,sha256,issues,render,coverage:c,summary}=report || {};
  const invalid=()=>new Error(txt('La diagnosi non corrisponde a questa versione.','The diagnosis does not match this version.'));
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

// Old and new reports share the Italian mix_review.py wire format.
// Match complete engine sentences only. Never rewrite user titles or IDs.
const reportText = new Map([
  ['Un punto da riascoltare.', 'One point to review.'],
  ['Nessuna criticità emersa negli estratti misurati.', 'No issues detected in the measured excerpts.'],
  ['Nessun estratto attivo misurabile.', 'No active excerpts available for measurement.'],
  ['Controlli bloccati', 'Controls locked'],
  ['Auto attivo o già incorporato', 'Auto enabled or already applied'],
  ['Modifiche della sorgente da preservare', 'Preserve source edits'],
  ['Sorgente in parallelo su più tracce', 'Source shared by parallel tracks'],
  ['Sidechain già presente', 'Existing sidechain'],
  ['Trattamento già presente', 'Existing processing'],
  ['Verifica prima la sorgente', 'Check the source first'],
  ['Verifica il trattamento esistente', 'Review existing processing'],
  ['Controlla in mono','Check in mono'],
  ['Alterna stereo e mono. Ascolta se una parte si assottiglia o sparisce.', 'Switch between stereo and mono. Listen for parts that thin out or disappear.'],
  ['Picco oltre il limite','Peak exceeds the ceiling'],
  ['Verifica il livello in uscita sul WAV prima della consegna.','Check the WAV output level before delivery.'],
  ['Master troppo basso','Master too quiet'],
  ['Il volume del master è sotto la soglia di misura.', 'Master loudness is below the measurement threshold.'],
  ['Ascolta il file esportato e controlla i collegamenti al master.', 'Play the exported file and check the routing to the master.'],
  ['Volume del master','Master loudness'],
  ['Controlla se lo scarto è intenzionale e confronta il risultato a pari volume.', 'Check whether the difference is intentional and compare at matched levels.'],
  ['Basse frequenze laterali','Low frequencies in the side channel'],
  ['Confronta le basse in stereo e in mono, ascoltando soprattutto il centro.', 'Compare the low end in stereo and mono. Listen closely to the center.'],
  ['Sorgente non verificata','Unverified source'],
  ['Il file manca o l’estratto non è leggibile.', 'Missing file or unreadable excerpt.'],
  ['Controlla il collegamento al file della traccia.', 'Check the link to the track file.'],
  ['Picchi sulla sorgente','Source peaks'],
  ['Ascolta l’originale e controlla se gli attacchi distorcono.', 'Listen to the original and check for distortion on attacks.'],
  ['Dinamica della voce','Vocal dynamics'],
  ['Verifica insieme alla base se si perdono parole.', 'Listen with the backing track and check for words getting lost.'],
  ['Frequenza in evidenza','Prominent frequency'],
  ['Ascolta se il picco resta anche quando la nota cambia.', 'Listen for the peak as the note changes.'],
  ['Cassa e basso','Kick and bass'],
  ['Voce e accompagnamento','Vocals and backing'],
  ['Ascolta se la cassa perde l’attacco quando entra il basso.', 'Listen for the kick losing its attack when the bass comes in.'],
  ['Ascolta se le parole restano chiare quando suona anche la base.', 'Check whether the words stay clear over the backing track.'],
]);
const measuredText = [
  [/^(\d+) punti da riascoltare\.$/, '$1 points to review.'],
  [/^In mono l’energia scende di ([-+e.\d]+) dB\.$/, 'Energy drops by $1 dB in mono.'],
  [/^I canali sinistro e destro hanno una correlazione bassa \(([-+e.\d]+)\)\.$/, 'Low correlation between left and right channels ($1).'],
  [/^Il master arriva a ([-+e.\d]+) dBTP\. Il limite scelto è ([-+e.\d]+) dBTP\.$/, 'The master reaches $1 dBTP. The selected ceiling is $2 dBTP.'],
  [/^Il mix misura ([-+e.\d]+) LUFS\. L’obiettivo salvato è ([-+e.\d]+) LUFS\.$/, 'The mix measures $1 LUFS. The saved target is $2 LUFS.'],
  [/^Sotto 150 Hz il rapporto fra lati e centro è ([-+e.\d]+) dB\.$/, 'Below 150 Hz the side-to-mid ratio is $1 dB.'],
  [/^L’estratto raggiunge ([-+e.\d]+) dBTP prima degli effetti di mix\.$/, 'The excerpt reaches $1 dBTP before mix processing.'],
  [/^Fra le parti deboli e forti dell’estratto ci sono ([-+e.\d]+) dB\.$/, 'The difference between soft and loud parts of the excerpt is $1 dB.'],
  [/^La voce ha un picco intorno a ([-+e.\d]+) Hz\.$/, 'The vocal peaks around $1 Hz.'],
  [/^Le due parti condividono la zona fra ([-+e.\d]+) e ([-+e.\d]+) Hz per circa ([-+e.\d]+) ms\.$/, 'Both parts occupy $1–$2 Hz for about $3 ms.'],
];
function reportLabel(value) {
  if (reportText.has(value)) return txt(value,reportText.get(value));
  for (const [pattern,translated] of measuredText) {
    if (pattern.test(value)) return txt(value,value.replace(pattern,translated));
  }
  return value;
}

function overview(parent,{render,coverage}) {
  const grid=node(parent,'div','','dg-metrics');
  function metric(label,value,context) {
    const cell=node(grid,'div');
    node(cell,'span',label);
    node(cell,'strong',value);
    node(cell,'small',context);
  }
  metric(txt('Tracce attive','Active tracks'),coverage.measured+' / '+coverage.active,txt('analizzate','analyzed'));
  if (render.status==='matched_score') {
    metric('Loudness',decimal(render.lufs)+' LUFS',txt('obiettivo ','target ')+decimal(render.target_lufs));
    metric(txt('Picco reale','True peak'),decimal(render.true_peak_db)+' dBTP',txt('limite ','ceiling ')+decimal(render.ceiling_db));
  } else {
    const empty=node(grid,'div','','dg-noprint');
    node(empty,'span','Master');
    node(empty,'p',render.status==='missing' ? txt('Manca il render. Puoi già verificare le sorgenti.','No render yet. You can check the sources now.') :
      txt('Il render non è verificato per questa versione. Mostro solo le sorgenti.','The render is unverified for this version. Showing sources only.'));
  }
  const lines=[];
  if (coverage.windows) lines.push(coverage.windows===1 ? txt('1 finestra analizzata.','1 window analyzed.') : coverage.windows+txt(' finestre analizzate.',' windows analyzed.'));
  if (coverage.limited) lines.push(txt('Analisi parziale.','Partial analysis.'));
  lines.push(txt('Le stime precedono gli insert.','Estimates are taken before inserts.'));
  if (render.status==='matched_score') lines.push(txt('LUFS e picco provengono dal render salvato.','Loudness and peak values come from the saved render.'));
  node(parent,'p',lines.join(' '),'dg-scope');
}

export async function openDiagnosis(store) {
  const {api,audio,actions,midi,ascolta}=store.services;
  const {project,model,folder,version,dirty,voiceRec,demo,backend}=store.state;
  if (document.querySelector('dialog[open]')) return;
  if (!project?.p || !model || !versionOK(version) || dirty || voiceRec || midi?.pending?.length)
    return actions.toast(txt('Salva una versione del brano prima della diagnosi.','Save a version of the song before running diagnostics.'));
  if (demo || api?.demo || !api?.reviewMix) return actions.toast(txt('Apri un tuo progetto per leggere la diagnosi.','Open one of your projects to read the diagnosis.'));
  const p=project.p, local=(backend || api.mode)==='server';
  const dialog=node(document.body,'dialog','','diagnosi');
  dialog.setAttribute('aria-label',txt('Diagnosi del mix','Mix diagnosis'));
  const top=node(dialog,'header');
  const title=node(top,'div');
  node(title,'small',version+' · '+(model.title || txt('Brano','Song')));
  node(title,'h2',txt('Diagnosi del mix','Mix diagnosis'));
  button(top,'×','dg-close',close).setAttribute('aria-label',txt('Chiudi diagnosi','Close diagnosis'));
  const status=node(dialog,'p','','dg-status');
  status.setAttribute('role','status');
  const body=node(dialog,'div','','dg-body');
  const footer=node(dialog,'footer');
  const feedback=node(footer,'span');
  feedback.setAttribute('role','status');
  const refresh=button(footer,txt('Aggiorna','Refresh'),'dg-refresh',load);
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
      feedback.textContent=txt('Disattiva Solo e Muto per ascoltare nel mix.','Turn off Solo and Mute to hear the full mix.');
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
      btn.textContent=txt('■ Ferma','■ Stop');
      btn.setAttribute('aria-pressed','true');
      await audio.play(target.loop[0]*model.barS);
    } catch {
      if (borrowed!==token) return;
      restore();
      feedback.textContent=txt('Ascolto non disponibile. Verifica le sorgenti.','Playback unavailable. Check the sources.');
    }
  }
  async function jump(target) {
    if (!alive || !same()) return;
    if (ascolta?.active) { feedback.textContent=txt('Torna al mix prima di selezionare altre tracce.','Return to the mix before selecting other tracks.'); return; }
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
    node(heading,'strong',reportLabel(item.title));
    const tracks=item.tracks.map(id=>labels.get(id) || id).join(' + ');
    node(heading,'small',tracks || 'Master');
    const place=[item.section,target?.times && target.times.map(clock).join('–')].filter(Boolean).join(' · ');
    if (place) node(summary,'small',place,'dg-where');
    const text=node(card,'div','','dg-text');
    const details=[];
    if (item.severity==='warning') details.push(txt('Attenzione','Warning'));
    if (target?.zone) {
      const [a,b]=target.zone;
      details.push(b===a+1 ? txt('Battuta ','Bar ')+a : txt('Battute ','Bars ')+a+'–'+(b-1));
    }
    if (item.band_hz) details.push(item.band_hz.join('–')+' Hz');
    if (details.length) node(text,'small',details.join(' · '),'dg-info');
    node(text,'p',reportLabel(item.reason));
    if (item.action) node(text,'p',reportLabel(item.action),'dg-action');
    if (item.protected) {
      const reasons=item.tracks.filter(id=>validText(item.holds?.[id],300)).map(id=>id+' · '+reportLabel(item.holds[id]));
      node(text,'p',reasons.join(' · ') || txt('Protezione attiva','Protection active'),'dg-protected');
    }
    if (target) {
      const tools=node(text,'div','','dg-tools');
      if (target.loop && item.code!=='unavailable' && audio?.play && !audio.stub) {
        const play=button(tools,target.times ? txt('▶ Ascolta nel mix','▶ Listen in the mix') : txt('▶ Ascolta dall’ingresso','▶ Play from entry'),'dg-play',()=>listen(play,target));
        play.setAttribute('aria-pressed','false');
      }
      button(tools,txt('Apri in Tela','Open in Canvas'),'dg-jump',()=>jump(target));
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
    node(box,'h3',txt('Prepara la diagnosi','Prepare a diagnosis'));
    node(box,'p',txt('Copia la richiesta e incollala nella chat con l’AI collegata a Roccia MCP. Quando ha finito, premi Aggiorna.','Paste the prompt into the AI chat connected to Roccia MCP. When the report is ready, press Refresh.'));
    const copy=button(box,txt('Copia richiesta','Copy prompt'),'dg-copy pieno',async()=>{
      if (!alive || !same()) return;
      try {
        await navigator.clipboard.writeText(entry.text);
        copy.textContent=txt('✓ Copiata','✓ Copied');
      } catch {
        field.hidden=false;
        field.focus();
        field.select();
      }
    });
    const field=node(box,'textarea');
    field.hidden=true;
    field.readOnly=true;
    field.setAttribute('aria-label',txt('Richiesta da copiare','Prompt to copy'));
    field.value=entry.text;
    node(box,'small',txt('Il testo contiene il nome del progetto e la versione. L’audio resta sul computer.','The prompt includes the project name and version. Audio stays on your computer.'));
  }
  async function load() {
    if (!alive || !same() || refresh.disabled) return;
    restore();
    const id=++generation;
    refresh.disabled=true;
    feedback.textContent='';
    body.replaceChildren();
    status.textContent=local ? txt('Analizzo le tracce sul computer…','Analyzing tracks on this computer…') : txt('Cerco la diagnosi della versione salvata…','Looking for the saved version’s diagnosis…');
    status.classList.add('dg-busy');
    try {
      const report=await api.reviewMix(p,version);
      if (!alive || !same() || id!==generation) return;
      if (!report) {
        status.textContent=txt('Non c’è ancora una diagnosi per ','No diagnosis yet for ')+version+'.';
        request();
        return;
      }
      checkReview(report,model,version);
      status.textContent=reportLabel(report.summary);
      overview(body,report);
      const labels=new Map(studioRows(model).flatMap(row=>row.tracks.map(t=>[t.id,'#'+rowLabel(row.number)+' '+t.id])));
      report.issues.forEach((issue,i)=>finding(issue,i,labels));
      feedback.textContent=txt('Sola lettura · ','Read only · ')+version;
    } catch (e) {
      if (!alive || !same() || id!==generation) return;
      body.replaceChildren();
      status.textContent=e.status===409 ? txt('La versione è cambiata. Riaprila prima di ripetere la diagnosi.','This version has changed. Reopen it before running diagnostics again.') :
        e.status===403 ? txt('Riapri la cartella di Roccia MCP per consentire la lettura del progetto.','Reopen the Roccia MCP folder to allow project access.') :
        e.status===404 ? txt('Diagnosi non trovata per ','No diagnosis found for ')+version+'.' :
        e.status===422 ? txt('Verifica che il progetto e le sorgenti siano leggibili.','Check that the project and source files are readable.') :
        e.status===501 ? txt('Il browser non può verificare questa versione. Riaprila in Chrome.','This browser cannot verify this version. Reopen it in Chrome.') :
        txt('Non riesco a verificare la diagnosi di ','Cannot verify the diagnosis for ')+version+'.';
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
