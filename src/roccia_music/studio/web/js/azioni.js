import { t as txt } from './lingua.js';
import { trashable } from './progetti-ui.js';
import { buildModel } from './model.js';
import { isVoice, printedVoice } from './vista-geo.js';
import { canSuggest, editableChoices, editSelection, targets } from './azioni-edit.js';
import { voiceControl, voiceTrial } from './effetti-voce.js';
import { requests } from './azioni-mcp.js';

function node(tag, parent, text, css) {
  const el = document.createElement(tag);
  if (css) el.className = css;
  if (text) el.textContent = text;
  parent.append(el);
  return el;
}

function button(parent, label, action, css) {
  const b = node('button', parent, label, css);
  b.type = 'button';
  b.onclick = action;
  return b;
}

function scopeLabel(selection) {
  switch (selection?.scope) {
    case 'riga': return selection.tracks.length === 1 ? txt('Riga intera', 'Entire row') : txt('Righe intere', 'Entire rows');
    case 'zona': return txt('Battute ', 'Bars ') + selection.bars.join('–') + txt(' · fine esclusa', ' · end excluded');
    case 'colpo': return txt('Battuta ', 'Bar ') + selection.hits[0].bar + txt(' · passo ', ' · step ') + selection.hits[0].step;
    case 'colpi': return selection.hits.length + txt(' celle', ' cells');
    default: return txt('Intero brano', 'Entire song');
  }
}

const hints = {
  velocity: txt('Regola la forza dei colpi', 'Adjust the strength of the hits'),
  pitch: txt('Sposta le note di uno o più semitoni', 'Shift notes by one or more semitones'),
  swing: txt('Dai movimento al ritmo', 'Give the beat a swing feel'),
  ghost: txt('Aggiungi colpi leggeri tra gli accenti', 'Add soft hits between accents'),
  copy: txt('Ripeti più avanti le note selezionate', 'Repeat selected notes later in the song'),
};

// Only recommend an edit when it can run with the suggested settings.
// Keep other legal adjustments accessible, e.g. copying by a smaller offset.
function firstChoices(model,selection,scope,choices,tools) {
  const {tracks} = scope;
  const row = selection?.scope === 'riga';
  const single = selection?.scope === 'colpo';
  // Nothing to diagnose or master before the first note.
  const blank = !model.tracks.some(t=>t.parts?.length);
  const order = !tracks.length ? (blank ? ['idea','midi'] : ['diagnosis','masters','midi']) : [
    'tune','space',
    ...(single ? ['velocity','pitch'] : []),
    ...(row ? ['alt'] : []),
    'swing','ghost','pitch','copy','velocity','alt','midi',
  ];
  const picks = [];
  for (const key of new Set(order)) {
    const choice = choices.find(c=>c.key === key);
    if (choice ? canSuggest(model,selection,scope,choice) : tools.some(t=>t.key === key)) picks.push(key);
    if (picks.length === 2) break;
  }
  return picks;
}

function drawer(panel,label,help) {
  const details = node('details',panel);
  details.name = 'az-sezioni';
  const summary = node('summary',details,label);
  if (help) node('small',summary,help);
  details.ontoggle = () => {
    if (details.open) details.scrollIntoView({block:'nearest'});
  };
  return details;
}

function handoff(panel,store,close) {
  if (store.services.api?.demo || store.state.demo) return;
  const {actions} = store.services;
  if (store.state.dirty || store.services.midi?.pending?.length) {
    const save = node('section',panel,null,'az-salva');
    node('p',save,txt('Salva una versione per la diagnosi del mix, le prove di master e le richieste per l’AI.', 'Save a version to check the mix, compare masters and prepare AI prompts.'));
    button(save,txt('Salva versione', 'Save version'), () => { close(); actions.save(); });
    return;
  }
  // Diagnosis now opens the report directly. Its own panel can copy the
  // request when the folder does not yet contain a published report.
  const prompts = requests(store.state).filter(r=>r.key !== 'diagnosis');
  if (!prompts.length) return;
  const vocal=voiceTrial(store.state);
  const section = drawer(panel,txt('Copia per l’AI', 'Copy for AI'),vocal ? txt('Effetti voce e altre richieste per la chat', 'Vocal effects and other chat prompts') : txt('Prepara un testo da incollare in chat', 'Prepare a prompt to paste into chat'));
  section.className = 'az-ai';
  const help = node('p',section,txt('Ogni pulsante copia solo il testo. Per avviare il lavoro, invialo nella chat collegata a Roccia MCP.', 'Each button copies a prompt. Send it in the chat connected to Roccia MCP to start.'));
  const fallback = node('textarea',section);
  fallback.hidden = true;
  fallback.readOnly = true;
  fallback.setAttribute('aria-label',txt('Richiesta da copiare', 'Prompt to copy'));
  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      if (!panel.isConnected) return;
      close();
      actions.toast(txt('Richiesta copiata · Incollala in chat.', 'Prompt copied · Paste it into chat.'));
    } catch {
      if (!panel.isConnected) return;
      fallback.value = text;
      fallback.hidden = false;
      fallback.focus();
      fallback.select();
      help.textContent = txt('Copia il testo selezionato e incollalo in chat.', 'Copy the selected text and paste it into chat.');
    }
  }
  if (vocal) voiceControl(section,vocal,copy);
  const groups = [
    ['selection',txt('Sulla selezione', 'Selection')],
    ['source',txt('Sul file sorgente intero', 'Entire source file')],
    ['song',txt('Sul brano intero', 'Entire song')],
  ];
  for (const [scope,name] of groups) {
    const group = prompts.filter(r=>r.scope === scope);
    if (!group.length) continue;
    node('h3',section,name);
    const list = node('div',section,null,'az-copia');
    for (const {label,text} of group) button(list,label,()=>copy(text));
  }
}

export function openActions(store,{edit}={}) {
  const {model,selection,view,voiceRec,version,project,dirty} = store.state;
  const {actions,audio,api,midi,views} = store.services;
  if (!model || view !== 'tela' || voiceRec || document.querySelector('dialog[open]')) return;
  if (views?.tela?.movingHit?.() || actions.placingSound?.()) return actions.toast(txt('Concludi la prova in corso prima di aprire Azioni.', 'Finish the current preview before opening Actions.'));
  if (version === 'live') return actions.toast(txt('Bozza AI in ascolto · potrai modificare la versione salvata.', 'Previewing the AI draft · You can edit it once saved.'));
  const scope = targets(model,selection);
  const {tracks,active} = scope;
  const choices = editableChoices(model,selection,scope);
  const dialog = node('dialog',document.body,null,'azioni');
  dialog.setAttribute('aria-label',txt('Azioni in Tela', 'Canvas actions'));
  const top = node('header',dialog);
  const title = node('div',top);
  node('small',title,[txt('In Studio', 'Studio'),version].filter(Boolean).join(' · '));
  const name = node('h2',title,tracks.length > 1 ? tracks.length+txt(' tracce', ' tracks') : tracks[0]?.id || model.title || project?.titolo || txt('Azioni', 'Actions'));
  name.title = name.textContent;
  button(top,'×',close,'az-chiudi').setAttribute('aria-label',txt('Chiudi', 'Close'));
  if (tracks.length > 1) node('p',dialog,tracks.map(t=>t.id).join(' · '),'az-nomi');
  const where = node('div',dialog,null,'az-ambito');
  node('span',where,tracks.length ? txt('Selezione · ', 'Selection · ')+scopeLabel(selection) : txt('Brano intero', 'Entire song'));
  const panel = node('div',dialog);
  const picker = model.tracks.length && views?.tela?.openSelection;
  const pick = picker && button(where,tracks.length ? txt('Cambia', 'Change') : txt('Scegli tracce e battute', 'Choose tracks and bars'),()=>{
    close();
    picker();
  });
  if (pick) pick.setAttribute('aria-label',tracks.length ? txt('Cambia selezione', 'Change selection') : txt('Scegli tracce e battute', 'Choose tracks and bars'));
  const message = node('p',dialog);
  message.setAttribute('role','status');

  let preview = false;
  let stopListening;
  function reset() {
    if (preview && store.state.model === model) audio.update(model);
    preview = false;
  }
  function close() {
    off();
    stopListening?.();
    reset();
    if (dialog.open) dialog.close();
    dialog.remove();
  }
  const off = store.on('change', keys => {
    if (keys.some(k => ['selection','version','model','view','dirty','voiceRec'].includes(k)) ||
      store.state.project?.p !== project?.p) close();
  });
  dialog.oncancel = e => { e.preventDefault(); close(); };
  dialog.onclose = () => { if (dialog.isConnected) close(); };

  let showEdit;
  if (choices.length) {
    const section = node('section',dialog,null,'az-editor');
    section.hidden = true;
    let origin;
    button(section,txt('‹ Tutte le azioni', '‹ All actions'),()=>{
      clear();
      section.hidden = true;
      panel.hidden = false;
      if (pick) pick.hidden = false;
      (origin || panel.querySelector('button'))?.focus();
    },'az-torna');
    if (active.length < tracks.length) node('p',section,txt('Solo i colpi di ', 'Only hits on ') + active.map(t => t.id).join(', '));
    const fields = node('div',section,null,'az-campi');
    const select = node('select',fields);
    select.setAttribute('aria-label',txt('Modifica', 'Edit'));
    for (const c of choices) node('option',select,c.label).value = c.key;
    const value = node('input',fields);
    value.type = 'number';
    value.step = '1';
    const unit = node('span',fields);
    const hint = node('p',section);
    const buttons = node('div',section,null,'az-riga');
    const play = button(buttons,'', () => actions.togglePlay());
    const transport = () => { play.textContent = store.state.playing ? txt('Pausa', 'Pause') : 'Play'; };
    transport();
    stopListening = store.on('playing',transport);
    const trial = button(buttons,txt('Prova', 'Preview'), () => preview ? clear() : run(false));
    trial.disabled = !audio?.update || !!audio.stub;
    button(buttons,txt('Applica', 'Apply'), () => run(true),'pieno');
    function clear() {
      reset();
      trial.textContent = txt('Prova', 'Preview');
      message.textContent = '';
    }
    function choose() {
      clear();
      const c = choices.find(o => o.key === select.value);
      value.min = c.min;
      value.max = c.max;
      value.value = c.value;
      value.setAttribute('aria-label', c.label + ' in ' + c.unit);
      unit.textContent = c.unit;
      hint.textContent = c.hint;
    }
    function run(commit) {
      try {
        const result = editSelection(model,selection,select.value,value.valueAsNumber);
        if (!commit) {
          preview = true;
          audio.update(buildModel(result.arr,model),null,true);
          trial.textContent = txt('Originale', 'Original');
          message.textContent = txt('Prova attiva · ', 'Previewing · ') + result.count + (result.count === 1 ? txt(' colpo', ' hit') : txt(' colpi', ' hits'));
          return;
        }
        close();
        const saved = actions.apply(result.label, () => result.arr);
        if (saved && result.selection !== selection) actions.select(result.selection);
      } catch (error) {
        clear();
        message.textContent = error.message;
      }
    }
    select.onchange = choose;
    value.oninput = clear;
    showEdit = (key,trigger) => {
      origin = trigger;
      select.value = key;
      choose();
      section.hidden = false;
      panel.hidden = true;
      if (pick) pick.hidden = true;
      value.focus();
    };
  }

  const tools = [];
  function launch(key,label,hint,load) {
    tools.push({key,label,hint,run:async () => {
      try {
        const open = await load();
        if (!dialog.open) return;
        close();
        await open();
      } catch (err) {
        if (dialog.open) message.textContent = err.message;
        else actions.toast(err.message,'errore');
      }
    }});
  }
  const voices = tracks.filter(t=>isVoice(t) && !printedVoice(t));
  if (tracks.length === 1 && voices.length) launch('tune',txt('Intona voce', 'Tune vocals'),txt('Regola le note della take attiva', 'Adjust the pitch of the active take'),async () => {
    const {openVoiceTune} = await import('./voice-tune.js');
    return () => openVoiceTune(store,voices[0].id,selection.bars || null);
  });
  const take = tracks.length === 1 && voices[0];
  const timingLocked = take && model.arr.meta?.roccia_locks?.[take.id]?.includes('timing');
  if (take?.parts?.length && take.ref && !timingLocked) {
    launch('align',txt('Allinea voce', 'Align vocals'),txt('Sposta la take intera rispetto alla base', 'Shift the entire take against the backing track'),async () => {
      const {openTakeAlignment} = await import('./take-edit.js');
      return () => openTakeAlignment(store,take.id);
    });
  }
  if (voices.length) launch('space',txt('Spazio voce', 'Vocal space'),txt('Fai spazio al cantato nella base', 'Make room for vocals in the backing track'),async () => {
    const {openSpace} = await import('./spazio-voce.js');
    return () => openSpace(store);
  });
  if (tracks.length) launch('alt',txt('Alternative e blocchi', 'Alternatives and locks'),txt('Confronta timbri e proteggi le tue scelte', 'Compare sounds and lock your choices'),async () => {
    const {openAlternatives} = await import('./alternative.js');
    return () => openAlternatives(store);
  });
  if (midi?.openPanel) tools.push({key:'midi',label:'MIDI',hint:txt('Suona e registra dalla tastiera', 'Play and record from your keyboard'),run:()=>{close(); midi.openPanel();}});
  if (!api?.demo && !store.state.demo && !dirty && !midi?.pending?.length && /^v[1-9]\d*$/.test(version)) {
    if (actions.diagnose) tools.push({key:'diagnosis',song:true,label:txt('Diagnosi del mix', 'Mix diagnosis'),
      hint:txt('Trova i punti da riascoltare nel brano', 'Find passages worth another listen'),run:()=>{close(); actions.diagnose();}});
    if (actions.masterTrials) tools.push({key:'masters',song:true,label:txt('Confronta master', 'Compare masters'),
      hint:txt('Ascolta tre prove allo stesso volume', 'Hear three previews at matched loudness'),run:()=>{close(); actions.masterTrials();}});
  }
  if (actions.recordIdea && api?.saveIdea && !api.demo && !store.state.demo) tools.push({key:'idea',song:true,label:txt('Idea a voce', 'Voice idea'),
    hint:txt('Racconta o canticchia una nuova base per questo progetto', 'Describe or hum a new backing track for this project'),run:()=>{close(); actions.recordIdea();}});
  const picks = firstChoices(model,selection,scope,choices,tools);
  const items = [...choices.map(c=>({key:c.key,label:c.label,hint:hints[c.key],
    run:e=>showEdit(c.key,e?.currentTarget)})),...tools];
  if (!tracks.length && !picks.length) node('p',panel,txt('Seleziona un punto, una riga o più battute per modificarli.', 'Select a hit, a row or a range of bars to edit.'));
  const primary = node('div',panel,null,'az-prime');
  for (const key of picks) {
    const item = items.find(t=>t.key===key);
    const b = button(primary,item.label,item.run);
    b.setAttribute('aria-label',item.label);
    node('small',b,item.hint);
  }
  if (timingLocked || active.some(t=>model.arr.meta?.roccia_locks?.[t.id]?.some(key=>key === 'notes' || key === 'timing'))) {
    node('p',panel,txt('Alcune modifiche sono protette. Gestiscile in Alternative e blocchi.', 'Some edits are locked. Manage them in Alternatives and locks.'));
  }
  const extra = items.filter(t=>!t.song && !picks.includes(t.key));
  if (extra.length) {
    // Voice tools get a short, visible second row next to Intona voce.
    const compact = !tracks.length || extra.some(t=>t.key === 'align');
    const list = node('div',compact ? panel : drawer(panel,txt('Altri strumenti', 'More tools')),null,compact ? 'az-riga az-rapida' : 'az-riga');
    for (const item of extra) button(list,item.label,item.run).title = item.hint;
    if (selection?.bars && extra.some(t=>t.key === 'align')) node('p',panel,txt('Allinea voce sposta l’intera take.', 'Align vocals moves the entire take.'));
  }
  const whole = tools.filter(t=>t.song && !picks.includes(t.key));
  if (whole.length) {
    const song = node('section',panel,null,'az-brano');
    node('h3',song,txt('Sul brano intero', 'Entire song'));
    const list = node('div',song,null,'az-riga');
    for (const tool of whole) button(list,tool.label,tool.run);
  }
  handoff(panel,store,close);
  if(trashable(api,project) && actions.trashProject) {
    button(panel,txt('Elimina progetto', 'Delete project'),()=>{close();actions.trashProject(project.p);},'az-elimina')
      .setAttribute('data-trash-project',project.p);
  }
  dialog.showModal();
  // A scrolling title would take the first focus and hide its own beginning.
  (primary.querySelector('button') || panel.querySelector('button') || dialog).focus({preventScroll:true});
  if (choices.some(c=>c.key === edit)) showEdit(edit);
  return dialog;
}
