// The browser knows the user's selection, not the native plugin inventory.
// Resolve effects and render the two local files only in the connected MCP.
import { printedVoice, voiceSlot } from './vista-geo.js';
import { studioRows, rowLabel } from './row-refs.js';

const recipes = {
  intimate_lead:['Intima','Avvicina la voce mantenendo il respiro naturale.'],
  pop_forward:['Pop in primo piano','Porta le parole davanti alla base senza indurire le esse.'],
  trap_bright:['Trap brillante','Dai luce alle sillabe tenendo a bada le sibilanti.'],
  phone_adlib:['Effetto telefono','Stringi la banda per far risaltare una risposta breve.'],
  wide_doubles:['Doppia larga','Allarga la doppia e lascia libero il centro. Controlla la resa in mono.'],
  ambient_backing:['Cori in profondità','Porta il coro dietro la voce principale senza coprire le parole.'],
  synth_vocoder:['Vocoder','Fondi voce e sintetizzatore a nota fissa, mantenendo chiare le consonanti.'],
};

function voiceRole(track) {
  if (voiceSlot(track)===1) return ['Principale','intimate_lead'];
  const name=track.role || track.id;
  if (/ad[ _-]?libs?/i.test(name)) return ['Ad-lib','phone_adlib'];
  if (/backing|bgv|cori|coro|harmon|armoni/i.test(name)) return ['Coro','ambient_backing'];
  return ['Doppia','wide_doubles'];
}

export function voiceTrial(state) {
  const {model,selection,version,project}=state;
  if (!model || !project || !/^v[1-9]\d*$/.test(version) || state.voiceRec || state.dirty || state.demo ||
      selection?.tracks?.length!==1 || !['riga','zona'].includes(selection.scope)) return null;
  const id=selection.tracks[0], track=model.byId.get(id);
  if (!voiceSlot(track) || printedVoice(track) || track.mute || !track.ref || !track.parts?.length) return null;
  const bars=selection.scope==='zona' ? selection.bars : null;
  if (selection.scope==='zona' && (!Array.isArray(bars) || bars.length!==2 ||
      !bars.every(Number.isFinite) || !(0<=bars[0] && bars[0]<bars[1] && bars[1]<=model.bars))) return null;
  const row=studioRows(model).find(r=>r.tracks.some(t=>t.id===id));
  const take=row?.tracks.find(t=>t.id===id);
  if (!take?.take) return null;
  const title=String(project.p || project.titolo || model.title).split(/[\\/]/).filter(Boolean).at(-1);
  if (!title) return null;
  const meta=model.arr.meta || {};
  const [role,preferred]=voiceRole(track);
  let blocked='';
  if (meta.roccia_locks?.[id]?.includes('inserts'))
    blocked='Insert protetti. Per provare effetti controlla Alternative e blocchi.';
  else if (meta.roccia_forme?.[id] || Object.hasOwn(meta.voice_edits || {},track.ref))
    blocked='Per confrontare gli effetti scegli una take originale, prima delle elaborazioni.';
  else if (meta.roccia_monitor?.incorporato || meta.production?.monitor_reference_db!=null || Object.keys(meta.auto_master || {}).length)
    blocked='Auto è già incorporato. Per la prova apri una versione precedente ad Auto.';
  else if (meta.roccia_monitor?.auto)
    blocked='Per la prova disattiva Auto e salva una nuova versione.';
  return {title,version,id,role,preferred,blocked,bars:bars?.slice() || null,
    row:rowLabel(row.number),take:take.take,takes:take.takes};
}

export function voicePrompt(trial,recipe) {
  if (!trial || trial.blocked || !Object.hasOwn(recipes,recipe)) return '';
  const {title,version,id,role,bars,row,take,takes}=trial;
  const target=JSON.stringify(id), range=JSON.stringify(bars);
  const [name,goal]=recipes[recipe];
  const pitch=recipe==='synth_vocoder' ? ' Scegli per il vocoder una nota coerente con il brano e dimmi quale. Se manca un riferimento tonale chiedimelo.' : '';
  return [
    'Roccia MCP · '+JSON.stringify(title)+' · '+version+'\n#'+row+' · ID '+target+' · '+role+' · take '+take+'/'+takes,
    'Prova «'+name+'» sulla mia registrazione. '+goal+pitch+' Usa solo il motore locale. Mantieni i file audio sul computer.',
    'Con studio_rows e studio_inspect verifica progetto, versione, ID e take attiva. Controlla Auto, Forma, insert, blocchi e trattamenti già impressi. In caso di dubbi o conflitti fermati e spiegameli. Mantieni intatti originali, timing, base e master.',
    'Consulta vocal_plugins(recipe="list"). Se disponibile, ricava steps da vocal_plugins(recipe="'+recipe+'"). Verifica i processori al BPM del progetto. Valuta native_swap solo se disponibile e utile, sostituendo un solo stadio. Evita duplicati. Se la catena non è disponibile chiedimi come procedere.',
    bars ? 'Limita la modifica alle battute '+range+' a base zero, fine esclusa. Scegli una frase in queste battute e ricava source_seconds dal file tenendo conto di offset e ripetizioni. Se non c’è una frase utilizzabile fermati.'
         : 'Scegli una frase della take attiva. La modifica proposta riguarda la riga intera.',
    'Per il confronto locale usa studio_audition con project_dir del progetto, base="'+version+'", track='+target+
      ', candidates=[{"label":"'+recipe+'","steps":steps}], publish=true'+(bars?', apply_bars='+range:'')+
      '. Usa source_seconds in secondi del file, da 20 ms a 10 s di durata. Se B non è comparable o published non è true, segnalami il motivo e fermati.',
    'Invitami ad aprire Menu ⌘K → Mix e master → Confronta effetti in Studio per ascoltare i due WAV locali a volume pareggiato. Indicami anche dove trovarli se il confronto non compare. A è la sorgente isolata, B aggiunge gli effetti. Il confronto precede gli insert della traccia e il mix.',
    bars ? 'Richiedi l’anteprima studio_chain con i parametri della proposta B e save=false. Mostrami il piano con i soli insert limitati alle battute scelte.'
         : 'Mostrami il piano vocal_produce con arrangement_path della versione verificata, voice_ids=['+target+'], chains={'+target+':steps}, duck=false, master="project" e save=false. Usa gli stessi effetti della prova.',
    'Aspetta il mio ascolto e la mia scelta. Solo se approvo B salva una nuova versione con '+(bars?'studio_chain':'vocal_produce')+
      ', gli stessi parametri, save=true e il preview_id della sua anteprima. Se scade ripeti la prova. Non applicare il guadagno di confronto.',
  ].join('\n');
}

export function voiceControl(section,trial,copy) {
  const box=document.createElement('section');
  box.className='az-prova-voce';
  const label=document.createElement('label');
  label.textContent='Effetto voce · '+trial.role+' · Take\u00a0'+trial.take+'/'+trial.takes;
  const hint=document.createElement('p');
  hint.setAttribute('aria-live','polite');
  section.append(box);
  box.append(label);
  box.append(hint);
  if (trial.blocked) {
    hint.textContent=trial.blocked;
    return;
  }
  const select=document.createElement('select');
  select.setAttribute('aria-label','Effetto voce');
  hint.id='az-effetto-descrizione';
  select.setAttribute('aria-describedby',hint.id);
  for (const id of [trial.preferred,...Object.keys(recipes).filter(k=>k!==trial.preferred)]) {
    const option=document.createElement('option');
    option.value=id;
    option.textContent=recipes[id][0];
    select.append(option);
  }
  select.value=trial.preferred;
  label.append(select);
  const where=trial.bars ? 'Battute '+trial.bars.join('–')+' · fine esclusa' : 'Riga intera';
  select.onchange=()=>{hint.textContent=recipes[select.value][1];};
  select.onchange();
  const scope=document.createElement('small');
  scope.textContent=where+' · A e B sulla voce isolata, prima di salvare';
  const action=document.createElement('button');
  action.type='button';
  action.textContent='Copia prova voce A/B';
  action.onclick=()=>copy(voicePrompt(trial,select.value));
  box.append(scope);
  box.append(action);
}
