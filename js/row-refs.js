import { t } from './lingua.js';
// Shared by the browser and the studio_rows MCP tool. Use the actual Tela
// layout, including its grouped lead/double lanes, never the JSON array index.
import {telaLayout} from './vista-geo.js';
import {voiceLabel,voiceTakes} from './linee-voce.js';

export const rowLabel = number => String(number).padStart(2,'0');

export function studioRows(model) {
  if (!model?.tracks?.length) return [];
  return telaLayout(model,1280,800).rows.map((row,i)=>{
    const tracks=(row.members || [row]).map(({ti})=>{
      const track=model.tracks[ti];
      const info={id:track.id, bus:track.bus, kind:track.kind, sound:track.soundKey, ref:track.ref};
      if (row.voice) {
        const takes=voiceTakes(model.arr,track.id);
        const index=takes.findIndex(take=>take.stem===track.ref);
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
    const ids=tracks.map(track=>{
      const sound=track.sound && track.sound!==track.id ? t(' · suono ',' · sound ')+JSON.stringify(track.sound) : '';
      const take=track.take ? ' · take '+track.take+'/'+track.takes : '';
      return 'ID '+JSON.stringify(track.id)+sound+take;
    });
    return '#'+rowLabel(number)+' '+label+' · '+ids.join(' + ');
  });
  const demo=state.demo;
  const header='Roccia MCP · '+JSON.stringify(title)+' · '+version+(revision?t(' · revisione ',' · revision ')+revision:'');
  return [demo?t('Esempio di Studio. Progetto temporaneo della demo. Non modificare progetti reali.','Studio example. Temporary demo project. Do not modify real projects.'):null,
    header,...lines,
    state.dirty?t('Ci sono modifiche locali non salvate. Attendi il salvataggio prima di intervenire.','There are unsaved local edits. Wait until they are saved before making changes.'):null,
    !demo?t('Verifica numero e ID con studio_rows su questa versione prima di modificare. Se non coincidono, avvisami.','Check the row number and ID with studio_rows on this version before editing. Tell me if they differ.'):null,
  ].filter(Boolean).join('\n');
}

export async function copyRows(store,number) {
  const text=rowText({...store.state,demo:!!store.services.api?.demo},number);
  const notify=msg=>store.services.actions?.toast(msg);
  if (!text) return notify(t('Apri una versione con almeno una traccia.','Open a version with at least one track.'));
  try {
    await navigator.clipboard.writeText(text);
    notify((number==null?t('Righe copiate','Rows copied'):t('Riga #'+rowLabel(number)+' copiata','Row #'+rowLabel(number)+' copied'))+t(' · Incolla in chat e aggiungi la modifica.',' · Paste in chat and describe the edit.'));
  } catch {
    // Includes local HTML and browsers where clipboard access is disabled.
    const box=document.createElement('dialog');
    box.className='row-copy';
    box.setAttribute('aria-label',t('Riferimenti per la chat','Track references for chat'));
    const field=document.createElement('textarea');
    field.readOnly=true;
    field.setAttribute('aria-label',t('Copia per l’AI','Copy for AI'));
    field.value=text;
    const close=document.createElement('button');
    close.textContent=t('Chiudi','Close');
    close.onclick=()=>box.close();
    box.onclose=()=>box.remove();
    box.append(t('Copia il testo e incollalo nella chat con l’AI.','Copy the text and paste it into your AI chat.'),field,close);
    document.body.append(box);
    box.showModal();
    field.focus();
    field.select();
  }
}
