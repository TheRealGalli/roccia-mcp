// The browser knows the user's selection, not the native plugin inventory.
// Resolve effects and render the two local files only in the connected MCP.
import { t as txt } from './lingua.js';
import { printedVoice, voiceSlot } from './vista-geo.js';
import { studioRows, rowLabel } from './row-refs.js';

const recipes = {
  intimate_lead:[txt('Intima', 'Intimate'),txt('Avvicina la voce mantenendo il respiro naturale.',
    'Bring the voice closer while keeping breaths natural.')],
  pop_forward:[txt('Pop in primo piano', 'Upfront pop'),txt('Porta le parole davanti alla base senza indurire le esse.',
    'Bring the words forward without making S sounds harsh.')],
  trap_bright:[txt('Trap brillante', 'Bright trap'),txt('Dai luce alle sillabe tenendo a bada le sibilanti.',
    'Brighten syllables while taming sibilance.')],
  phone_adlib:[txt('Effetto telefono', 'Telephone'),txt('Stringi la banda per far risaltare una risposta breve.',
    'Narrow the bandwidth to make a short response stand out.')],
  wide_doubles:[txt('Doppia larga', 'Wide double'),txt('Allarga la doppia e lascia libero il centro. Controlla la resa in mono.',
    'Widen the double and leave the center clear. Check how it sounds in mono.')],
  ambient_backing:[txt('Cori in profondità', 'Deep backing vocals'),txt('Porta il coro dietro la voce principale senza coprire le parole.',
    'Place the backing vocals behind the lead while keeping the lyrics clear.')],
  synth_vocoder:['Vocoder',txt('Fondi voce e sintetizzatore a nota fissa, mantenendo chiare le consonanti.',
    'Blend the voice with a single sustained synth note. Keep consonants clear.')],
};

function voiceRole(track) {
  if (voiceSlot(track)===1) return [txt('Principale', 'Lead'),'intimate_lead'];
  const name=track.role || track.id;
  if (/ad[ _-]?libs?/i.test(name)) return ['Ad-lib','phone_adlib'];
  if (/backing|bgv|cori|coro|harmon|armoni/i.test(name)) return [txt('Coro', 'Backing'),'ambient_backing'];
  return [txt('Doppia', 'Double'),'wide_doubles'];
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
    blocked=txt('Insert protetti. Per provare effetti controlla Alternative e blocchi.',
      'Inserts are locked. Check Alternatives and locks before trying effects.');
  else if (meta.roccia_forme?.[id] || Object.hasOwn(meta.voice_edits || {},track.ref))
    blocked=txt('Per confrontare gli effetti scegli una take originale, prima delle elaborazioni.',
      'Select an original, unprocessed take to compare effects.');
  else if (meta.roccia_monitor?.incorporato || meta.production?.monitor_reference_db!=null || Object.keys(meta.auto_master || {}).length)
    blocked=txt('Auto è già incorporato. Per la prova apri una versione precedente ad Auto.',
      'Auto is already printed. Open a version from before Auto to run the preview.');
  else if (meta.roccia_monitor?.auto)
    blocked=txt('Per la prova disattiva Auto e salva una nuova versione.',
      'Turn off Auto and save a new version to run the preview.');
  return {title,version,id,role,preferred,blocked,bars:bars?.slice() || null,
    row:rowLabel(row.number),take:take.take,takes:take.takes};
}

export function voicePrompt(trial,recipe) {
  if (!trial || trial.blocked || !Object.hasOwn(recipes,recipe)) return '';
  const {title,version,id,role,bars,row,take,takes}=trial;
  const target=JSON.stringify(id), range=JSON.stringify(bars);
  const [name,goal]=recipes[recipe];
  const pitch=recipe==='synth_vocoder' ? txt(' Scegli per il vocoder una nota coerente con il brano e dimmi quale. Se manca un riferimento tonale chiedimelo.',
    ' Choose a vocoder note that fits the song and tell me which one. Ask me for a tonal reference if none is available.') : '';
  return [
    'Roccia MCP · '+JSON.stringify(title)+' · '+version+'\n#'+row+' · ID '+target+' · '+role+' · take '+take+'/'+takes,
    txt('Prova «', 'Try “')+name+txt('» sulla mia registrazione. ', '” on my recording. ')+goal+pitch+txt(' Usa solo il motore locale. Mantieni i file audio sul computer.',
      ' Use only the local engine. Keep audio files on this computer.'),
    txt('Con studio_rows e studio_inspect verifica progetto, versione, ID e take attiva. Controlla Auto, Forma, insert, blocchi e trattamenti già impressi. In caso di dubbi o conflitti fermati e spiegameli. Mantieni intatti originali, timing, base e master.',
      'Verify the project, version, ID and active take with studio_rows and studio_inspect. Check Auto, Shape, inserts, locks and printed effects. If anything is unclear or conflicts, stop and explain. Preserve the originals, timing, backing track and master.'),
    txt('Consulta vocal_plugins(recipe="list"). Se disponibile, ricava steps da vocal_plugins(recipe="',
      'Check vocal_plugins(recipe="list"). If available, get steps from vocal_plugins(recipe="')+recipe+txt('"). Verifica i processori al BPM del progetto. Valuta native_swap solo se disponibile e utile, sostituendo un solo stadio. Evita duplicati. Se la catena non è disponibile chiedimi come procedere.',
        '"). Check processors at the project BPM. Consider native_swap only if available and useful, replacing just one stage. Avoid duplicates. If the chain is unavailable, ask how to proceed.'),
    bars ? txt('Limita la modifica alle battute ', 'Limit the edit to bars ')+range+txt(' a base zero, fine esclusa. Scegli una frase in queste battute e ricava source_seconds dal file tenendo conto di offset e ripetizioni. Se non c’è una frase utilizzabile fermati.',
      ', zero-based with the end excluded. Select a phrase within those bars and derive source_seconds from the file, accounting for offsets and repeats. Stop if no usable phrase is available.')
         : txt('Scegli una frase della take attiva. La modifica proposta riguarda la riga intera.',
           'Choose a phrase from the active take. The proposed edit covers the entire row.'),
    txt('Per il confronto locale usa studio_audition con project_dir del progetto, base="',
      'For the local comparison use studio_audition with the project’s project_dir, base="')+version+'", track='+target+
      ', candidates=[{"label":"'+recipe+'","steps":steps}], publish=true'+(bars?', apply_bars='+range:'')+
      txt('. Usa source_seconds in secondi del file, da 20 ms a 10 s di durata. Se B non è comparable o published non è true, segnalami il motivo e fermati.',
        '. Set source_seconds in seconds relative to the file, for a duration of 20 ms to 10 s. If B is not comparable or published is not true, tell me why and stop.'),
    txt('Invitami ad aprire Menu ⌘K → Mix e master → Confronta effetti in Studio per ascoltare i due WAV locali a volume pareggiato. Indicami anche dove trovarli se il confronto non compare. A è la sorgente isolata, B aggiunge gli effetti. Il confronto precede gli insert della traccia e il mix.',
      'Direct me to Menu ⌘K → Mix and master → Compare effects in Studio to hear the two local WAV files at matched loudness. Tell me where to find them if the comparison is missing. A is the isolated source. B adds effects. The comparison comes before track inserts and mixing.'),
    bars ? txt('Richiedi l’anteprima studio_chain con i parametri della proposta B e save=false. Mostrami il piano con i soli insert limitati alle battute scelte.',
      'Request a studio_chain preview using the parameters from B and save=false. Show me a plan containing only the inserts scoped to the selected bars.')
         : txt('Mostrami il piano vocal_produce con arrangement_path della versione verificata, voice_ids=[',
           'Show me the vocal_produce plan using the verified version’s arrangement_path, voice_ids=[')+target+'], chains={'+target+txt(':steps}, duck=false, master="project" e save=false. Usa gli stessi effetti della prova.',
             ':steps}, duck=false, master="project" and save=false. Use the same effects as in the preview.'),
    txt('Aspetta il mio ascolto e la mia scelta. Solo se approvo B salva una nuova versione con ',
      'Wait for me to listen and choose. Only if I approve B, save a new version with ')+(bars?'studio_chain':'vocal_produce')+
      txt(', gli stessi parametri, save=true e il preview_id della sua anteprima. Se scade ripeti la prova. Non applicare il guadagno di confronto.',
        ', the same parameters, save=true and the corresponding preview_id. If it expires, repeat the preview. Do not apply the comparison gain.'),
  ].join('\n');
}

export function voiceControl(section,trial,copy) {
  const box=document.createElement('section');
  box.className='az-prova-voce';
  const label=document.createElement('label');
  label.textContent=txt('Effetto voce · ', 'Vocal effect · ')+trial.role+' · Take\u00a0'+trial.take+'/'+trial.takes;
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
  select.setAttribute('aria-label',txt('Effetto voce', 'Vocal effect'));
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
  const where=trial.bars ? txt('Battute ', 'Bars ')+trial.bars.join('–')+txt(' · fine esclusa', ' · end excluded') : txt('Riga intera', 'Entire row');
  select.onchange=()=>{hint.textContent=recipes[select.value][1];};
  select.onchange();
  const scope=document.createElement('small');
  scope.textContent=where+txt(' · A e B sulla voce isolata, prima di salvare',
    ' · Compare A and B on the isolated vocal before saving');
  const action=document.createElement('button');
  action.type='button';
  action.textContent=txt('Copia prova voce A/B', 'Copy vocal A/B prompt');
  action.onclick=()=>copy(voicePrompt(trial,select.value));
  box.append(scope);
  box.append(action);
}
