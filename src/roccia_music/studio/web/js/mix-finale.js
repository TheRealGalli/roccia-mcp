import { t as txt } from './lingua.js';
// One entry point to review the saved mix, choose a profile and deliver it.
// Preview-only settings are never presented as printed processing.
export function monitorNotice(store) {
  const m=store.services.monitorState?.() || store.state.model?.arr?.meta?.roccia_monitor;
  if (!m) return '';
  const changed=values=>!Array.isArray(values) || values.some(v=>Number.isFinite(v) && Math.abs(v)>.001);
  const differs=m.incorporato ? !m.auto || changed(m.modifica_db || []) :
    m.auto || changed(Object.values(m.gain_db || {}));
  return differs ? txt('Le prove usano il mix scritto. Per includere i livelli di ascolto o Auto, chiedi all’AI di prepararne una versione.','Previews use the saved mix. Ask your AI to make a version that includes your monitor levels or Auto settings.') : '';
}

const profileNames=new Map([['naturale',txt('Naturale','Natural')],['definito',txt('Definito','Defined')],['potente',txt('Potente','Powerful')]]);
const activation=txt('Apri lo Studio locale di Roccia MCP per la cartella già in uso. Verifica la cartella con guide(topic="studio") e doctor. ','Open Roccia MCP Studio locally for the current folder. Check the folder with guide(topic="studio") and doctor. ')+
  txt('Usa il motore già installato. Avvia o riutilizza il server locale autenticato con roccia-mcp studio e apri il suo link in questo browser. ','Use the installed engine. Start or reuse the authenticated local server with roccia-mcp studio and open its link in this browser. ')+
  txt('Mantieni il collegamento sul computer, senza pubblicare URL o chiavi. Lascia intatti i progetti.','Keep the connection on this computer. Never publish URLs or keys. Preserve all projects.');

export function mixOptions(store) {
  const {project,version,dirty,model,jobs,solo,mute}=store.state;
  const {api,midi}=store.services;
  const native=api?.mode==='server' && !!api.prepareMaster;
  const row=project?.versioni?.find(v=>v.nome===version);
  const printed=!!(row?.render?.mix && (row.render.report || project.finale===version));
  const pending=!!dirty || !!midi?.pending?.length;
  const profile=profileNames.get(model?.arr?.meta?.roccia_master_profile?.id);
  const processing=jobs?.some(j=>j.p===project?.p && ['in coda','in corso'].includes(j.stato));
  const notice=monitorNotice(store);
  const muted=!!(solo?.length || mute?.length);
  const ready=!!row && native && !!api.caps?.render && !row?.render && !!profile && !notice && !muted && !pending && !processing;
  return {native,pending,printed,profile,processing,notice,muted,ready};
}

export function openMix(store) {
  const {project,version,model,voiceRec,demo}=store.state;
  const {api,actions}=store.services;
  if(!project || !model || voiceRec || demo || api?.demo || !/^v[1-9]\d*$/.test(version) || document.querySelector('dialog[open]')) return;
  const {native,pending,printed,profile,processing,notice,muted,ready}=mixOptions(store);
  const dialog=document.createElement('dialog');
  dialog.className='mix-finale';
  dialog.setAttribute('aria-labelledby','mf-title');
  const el=(parent,tag,text='',css='')=>{
    const item=document.createElement(tag);
    if(css) item.className=css;
    item.textContent=text;
    parent.append(item);
    return item;
  };
  function close() { dialog.close(); }
  function same() {
    const s=store.state;
    return s.project?.p===project.p && s.model===model && s.version===version && !s.voiceRec;
  }
  function link(parent,title,sub,action) {
    const button=el(parent,'button','','mf-action');
    el(button,'strong',title);
    el(button,'span',sub);
    button.onclick=async()=>{
      if(!same()) return close();
      close();
      try { await action(); } catch(error) { actions.toast(error.message,'errore'); }
    };
  }
  const exit=el(dialog,'button','×');
  exit.setAttribute('aria-label',txt('Chiudi mix e master','Close mix and master'));
  exit.onclick=close;
  const label=(native?txt('Motore locale','Local engine'):txt('Cartella','Folder'))+'  ·  '+version;
  el(dialog,'div',label+(profile?'  ·  '+profile:''),'mf-eyebrow');
  el(dialog,'h2',txt('Mix e master','Mix and master')).id='mf-title';
  const list=el(dialog,'div','','mf-list');
  if (pending) {
    link(list,txt('Salva e continua','Save and continue'),txt('Conserva le modifiche prima di confrontare il mix.','Save your changes before comparing the mix.'),async()=>{
      const saved=await actions.save();
      const s=store.state;
      if(saved && s.project?.p===project.p && s.version===saved.nome && !s.dirty) openMix(store);
    });
  } else {
    link(list,txt('Diagnosi del mix','Mix diagnosis'),native?txt('Trova i punti da riascoltare sul computer.','Find passages to review on your computer.'):txt('Leggi il rapporto o chiedilo all’AI.','Read the report or ask your AI for one.'),actions.diagnose);
    link(list,txt('Confronta master','Compare masters'),txt('Naturale, Definito e Potente allo stesso volume.','Natural, Defined and Powerful at matched levels.'),actions.masterTrials);
    if (ready) link(list,txt('Crea WAV, MP3 e stem','Create WAV, MP3 and stems'),txt('Elabora il brano intero con il profilo scelto.','Process the whole song with the selected profile.'),async()=>{
      if(same() && mixOptions(store).ready) return actions.renderSelected();
    });
    if (printed && api?.exportMix) link(list,txt('Esporta per la DAW','Export to a DAW'),txt('Prepara stem, tracce, MIDI e REAPER.','Prepare stems, tracks, MIDI and a REAPER session.'),actions.exportMix);
    if(!printed && !processing) link(list,ready?txt('Chiedi la revisione all’AI','Ask your AI for a review'):txt('Prepara il finale con l’AI','Finish with your AI'),
      txt('Copia le istruzioni con livelli, Auto e scelte di Suono.','Copy instructions with levels, Auto and Sound settings.'),actions.finalRender);
    if(processing) el(dialog,'p',txt('Elaborazione in corso. Puoi chiudere questa finestra.','Processing. You can close this window.'),'mf-note');
    if(notice || muted) el(dialog,'p',notice || txt('Solo e Muto valgono per l’ascolto. Disattivali per creare il file completo qui.','Solo and Mute affect playback only. Turn them off to create the full file here.'),'mf-note');
  }
  const info=el(dialog,'details');
  el(info,'summary',native?txt('Cosa usa il motore locale?','What does the local engine use?'):txt('Come usare il motore locale','How to use the local engine'));
  el(info,'p',native?txt('Le prove usano le tracce salvate con gli effetti disponibili sul computer. I livelli sono pareggiati solo per il confronto.','Previews use saved tracks and the effects available on your computer. Levels are matched for comparison only.'):
    txt('Qui puoi ascoltare i file preparati dall’AI. Per elaborare il mix direttamente, apri la stessa cartella nello Studio avviato dal motore locale.','Listen to the files your AI prepared here. To process the mix directly, open the same folder in Studio running on the local engine.'));
  if(!native) {
    const copy=el(info,'button',txt('Copia richiesta di apertura','Copy launch prompt'),'mf-copy');
    copy.onclick=async()=>{
      try { await navigator.clipboard.writeText(activation); copy.textContent=txt('Copiata · Incolla in chat','Copied · Paste into chat'); }
      catch { window.prompt(txt('Copia la richiesta e incollala nella chat con l’AI.','Copy the prompt and paste it into your AI chat.'),activation); }
    };
  }
  const off=store.on?.('change',()=>{
    if(!same() || (!pending && mixOptions(store).pending)) close();
  });
  dialog.addEventListener('close',()=>{off?.();dialog.remove();},{once:true});
  dialog.addEventListener('click',e=>{
    if(e.target!==dialog) return;
    const r=dialog.getBoundingClientRect();
    if(e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom) close();
  });
  document.body.append(dialog);
  dialog.showModal();
  list.querySelector('button')?.focus({preventScroll:true});
  // No extra controls on songs with no A/B files. Append after the main
  // actions so a delayed file read doesn't move them under the pointer.
  const row=project.versioni?.find(v=>v.nome===version);
  if(!pending && api.latestEffects && (!native || row?.prove_effetti)) {
    api.latestEffects(project.p,version).then(group=>{
      if(!group || !dialog.open || !same() || !model.arr.tracks?.some(t=>t.id===group.track)) return;
      const desc=group.scope==='pair'?txt('Due parti insieme','Two parts together'):txt('Sorgente isolata','Isolated source');
      link(list,txt('Confronta effetti','Compare effects'),group.track+' · '+desc+' · A/B',async()=>{
        const {openEffects}=await import('./confronto-effetti.js');
        if(same() && !mixOptions(store).pending && !document.querySelector('dialog[open]')) openEffects(store,group);
      });
    }).catch(error=>{
      if(dialog.open && same()) el(dialog,'p',error.status===409?error.message:txt('Prova effetti non leggibile. Chiedi un nuovo confronto.','Cannot read the effects preview. Ask for a new comparison.'),'mf-note');
    });
  }
}
