// One entry point to review the saved mix, choose a profile and deliver it.
// Preview-only settings are never presented as printed processing.
export function monitorNotice(store) {
  const m=store.services.monitorState?.() || store.state.model?.arr?.meta?.roccia_monitor;
  if (!m) return '';
  const changed=values=>!Array.isArray(values) || values.some(v=>Number.isFinite(v) && Math.abs(v)>.001);
  const differs=m.incorporato ? !m.auto || changed(m.modifica_db || []) :
    m.auto || changed(Object.values(m.gain_db || {}));
  return differs ? 'Le prove usano il mix scritto. Per includere i livelli di ascolto o Auto, chiedi all’AI di prepararne una versione.' : '';
}

const profileNames=new Map([['naturale','Naturale'],['definito','Definito'],['potente','Potente']]);
const activation='Apri lo Studio locale di Roccia MCP per la cartella già in uso. Verifica la cartella con guide(topic="studio") e doctor. '+
  'Usa il motore già installato. Avvia o riutilizza il server locale autenticato con roccia-mcp studio e apri il suo link in questo browser. '+
  'Mantieni il collegamento sul computer, senza pubblicare URL o chiavi. Lascia intatti i progetti.';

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
  exit.setAttribute('aria-label','Chiudi mix e master');
  exit.onclick=close;
  const label=(native?'Motore locale':'Cartella')+'  ·  '+version;
  el(dialog,'div',label+(profile?'  ·  '+profile:''),'mf-eyebrow');
  el(dialog,'h2','Mix e master').id='mf-title';
  const list=el(dialog,'div','','mf-list');
  if (pending) {
    link(list,'Salva e continua','Conserva le modifiche prima di confrontare il mix.',async()=>{
      const saved=await actions.save();
      const s=store.state;
      if(saved && s.project?.p===project.p && s.version===saved.nome && !s.dirty) openMix(store);
    });
  } else {
    if(printed) link(list,'Ascolta il master','Apri il disco di questa versione.',actions.vinyl);
    link(list,'Diagnosi del mix',native?'Trova i punti da riascoltare sul computer.':'Leggi il rapporto o chiedilo all’AI.',actions.diagnose);
    link(list,'Confronta master','Naturale, Definito e Potente allo stesso volume.',actions.masterTrials);
    if (ready) link(list,'Crea WAV, MP3 e stem','Elabora il brano intero con il profilo scelto.',async()=>{
      if(same() && mixOptions(store).ready) return actions.renderSelected();
    });
    if (printed && api?.exportMix) link(list,'Esporta per la DAW','Prepara stem, tracce, MIDI e REAPER.',actions.exportMix);
    if(!printed && !processing) link(list,ready?'Chiedi la revisione all’AI':'Prepara il finale con l’AI',
      'Copia le istruzioni con livelli, Auto e scelte di Suono.',actions.finalRender);
    if(processing) el(dialog,'p','Elaborazione in corso. Puoi chiudere questa finestra.','mf-note');
    if(notice || muted) el(dialog,'p',notice || 'Solo e Muto valgono per l’ascolto. Disattivali per creare il file completo qui.','mf-note');
  }
  const info=el(dialog,'details');
  el(info,'summary',native?'Cosa usa il motore locale?':'Come usare il motore locale');
  el(info,'p',native?'Le prove usano le tracce salvate con gli effetti disponibili sul computer. I livelli sono pareggiati solo per il confronto.':
    'Qui puoi ascoltare i file preparati dall’AI. Per elaborare il mix direttamente, apri la stessa cartella nello Studio avviato dal motore locale.');
  if(!native) {
    const copy=el(info,'button','Copia richiesta di apertura','mf-copy');
    copy.onclick=async()=>{
      try { await navigator.clipboard.writeText(activation); copy.textContent='Copiata · Incolla in chat'; }
      catch { window.prompt('Copia la richiesta e incollala nella chat con l’AI.',activation); }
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
      const desc=group.scope==='pair'?'Due parti insieme':'Sorgente isolata';
      link(list,'Confronta effetti',group.track+' · '+desc+' · A/B',async()=>{
        const {openEffects}=await import('./confronto-effetti.js');
        if(same() && !mixOptions(store).pending && !document.querySelector('dialog[open]')) openEffects(store,group);
      });
    }).catch(error=>{
      if(dialog.open && same()) el(dialog,'p',error.status===409?error.message:'Prova effetti non leggibile. Chiedi un nuovo confronto.','mf-note');
    });
  }
}
