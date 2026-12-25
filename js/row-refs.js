// Shared by the browser and the studio_rows MCP tool. Use the actual Tela
// layout, including its grouped lead/double lanes, never the JSON array index.
import {telaLayout} from './vista-geo.js';
import {voiceLabel,voiceTakes} from './linee-voce.js';

export const rowLabel = number => String(number).padStart(2,'0');

export function studioRows(model) {
  if (!model?.tracks?.length) return [];
  return telaLayout(model,1280,800).rows.map((row,i)=>{
    const tracks=(row.members || [row]).map(({ti})=>{
      const t=model.tracks[ti];
      const info={id:t.id, bus:t.bus, kind:t.kind, sound:t.soundKey, ref:t.ref};
      if (row.voice) {
        const takes=voiceTakes(model.arr,t.id);
        const index=takes.findIndex(take=>take.stem===t.ref);
        if(index>=0) Object.assign(info,{take:index+1,takes:takes.length});
      }
      return info;
    });
    return {number:i+1, label:row.voice ? voiceLabel(row.slot) : row.id, tracks};
  });
}

// Use stable ids and version as well as numbers, which can move on insertion.
// Never send local filesystem paths, recorded audio or clipboard data to a service.
export function rowText(state,number) {
  const {model,project,version}=state;
  if (!model || !project || !version) return '';
  const rows=studioRows(model).filter(r=>number==null || r.number===number);
  if (!rows.length) return '';
  const revision=version==='live' && model.arr?.meta?.roccia_live?.revision;
  const title=String(project.p || project.titolo || model.arr.title).split(/[\\/]/).pop();
  const lines=rows.map(({number,label,tracks})=>{
    const ids=tracks.map(t=>{
      const sound=t.sound && t.sound!==t.id ? ' · suono '+JSON.stringify(t.sound) : '';
      const take=t.take ? ' · take '+t.take+'/'+t.takes : '';
      return 'ID '+JSON.stringify(t.id)+sound+take;
    });
    return '#'+rowLabel(number)+' '+label+' · '+ids.join(' + ');
  });
  const demo=state.demo;
  const header='Roccia MCP · '+JSON.stringify(title)+' · '+version+(revision?' · revisione '+revision:'');
  return [demo?'Esempio di Studio. Progetto temporaneo della demo. Non modificare progetti reali.':null,
    header,...lines,
    state.dirty?'Ci sono modifiche locali non salvate. Attendi il salvataggio prima di intervenire.':null,
    !demo?'Verifica numero e ID con studio_rows su questa versione prima di modificare. Se non coincidono, avvisami.':null,
  ].filter(Boolean).join('\n');
}

export async function copyRows(store,number) {
  const text=rowText({...store.state,demo:!!store.services.api?.demo},number);
  const notify=msg=>store.services.actions?.toast(msg);
  if (!text) return notify('Apri una versione con almeno una traccia.');
  try {
    await navigator.clipboard.writeText(text);
    notify((number==null?'Righe copiate':'Riga #'+rowLabel(number)+' copiata')+' · Incolla in chat e aggiungi la modifica.');
  } catch {
    // Includes local HTML and browsers where clipboard access is disabled.
    const box=document.createElement('dialog');
    box.className='row-copy';
    box.setAttribute('aria-label','Riferimenti per la chat');
    const field=document.createElement('textarea');
    field.readOnly=true;
    field.setAttribute('aria-label','Copia per l’AI');
    field.value=text;
    const close=document.createElement('button');
    close.textContent='Chiudi';
    close.onclick=()=>box.close();
    box.onclose=()=>box.remove();
    box.append('Copia il testo e incollalo nella chat con l’AI.',field,close);
    document.body.append(box);
    box.showModal();
    field.focus();
    field.select();
  }
}
