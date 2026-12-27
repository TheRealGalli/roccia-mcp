import { buildModel } from './model.js';
import { isVoice, printedVoice } from './vista-geo.js';
import { canSuggest, editableChoices, editSelection, targets } from './azioni-edit.js';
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
    case 'riga': return selection.tracks.length === 1 ? 'Riga intera' : 'Righe intere';
    case 'zona': return 'Battute ' + selection.bars.join('–');
    case 'colpo': return 'Battuta ' + selection.hits[0].bar + ' · passo ' + selection.hits[0].step;
    case 'colpi': return selection.hits.length + ' celle';
    default: return 'Intero brano';
  }
}

const hints = {
  velocity: 'Regola la forza dei colpi',
  pitch: 'Sposta le note di uno o più semitoni',
  swing: 'Dai movimento al ritmo',
  ghost: 'Aggiungi colpi leggeri tra gli accenti',
  copy: 'Ripeti più avanti le note selezionate',
};

// Only recommend an edit when it can run with the suggested settings.
// Keep other legal adjustments accessible, e.g. copying by a smaller offset.
function firstChoices(model,selection,scope,choices,tools) {
  const {tracks} = scope;
  const row = selection?.scope === 'riga';
  const single = selection?.scope === 'colpo';
  const order = !tracks.length ? ['masters','midi'] : [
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

function drawer(panel,label) {
  const details = node('details',panel);
  node('summary',details,label);
  return details;
}

function handoff(panel,store,close) {
  if (store.services.api?.demo || store.state.demo) return;
  const {actions} = store.services;
  if (store.state.dirty || store.services.midi?.pending?.length) {
    const save = node('section',panel,null,'az-salva');
    node('p',save,'Salva una versione per confrontare i master o copiare una richiesta per l’AI.');
    button(save,'Salva versione', () => { close(); actions.save(); });
    return;
  }
  const prompts = requests(store.state);
  if (!prompts.length) return;
  const section = drawer(panel,'Copia per l’AI');
  const help = node('p',section,'Scegli una richiesta e incollala nella chat con Roccia MCP.');
  const list = node('div',section,null,'az-copia');
  const fallback = node('textarea',section);
  fallback.hidden = true;
  fallback.readOnly = true;
  fallback.setAttribute('aria-label','Richiesta da copiare');
  for (const {label,text} of prompts) {
    button(list,label,async () => {
      try {
        await navigator.clipboard.writeText(text);
        if (!panel.isConnected) return;
        close();
        actions.toast('Richiesta copiata · Incollala in chat.');
      } catch {
        if (!panel.isConnected) return;
        fallback.value = text;
        fallback.hidden = false;
        fallback.focus();
        fallback.select();
        help.textContent = 'Copia il testo selezionato e incollalo in chat.';
      }
    });
  }
}

export function openActions(store,{edit}={}) {
  const {model,selection,view,voiceRec,version,project,dirty} = store.state;
  const {actions,audio,api,midi,views} = store.services;
  if (!model || view !== 'tela' || voiceRec || document.querySelector('dialog[open]')) return;
  if (views?.tela?.movingHit?.() || actions.placingSound?.()) return actions.toast('Concludi la prova in corso prima di aprire Azioni.');
  if (version === 'live') return actions.toast('Bozza AI in ascolto · potrai modificare la versione salvata.');
  const scope = targets(model,selection);
  const {tracks,active} = scope;
  const choices = editableChoices(model,selection,scope);
  const dialog = node('dialog',document.body,null,'azioni');
  dialog.setAttribute('aria-label','Azioni in Tela');
  const top = node('header',dialog);
  const title = node('div',top);
  node('small',title,[version,scopeLabel(selection)].filter(Boolean).join(' · '));
  node('h2',title,tracks.length > 1 ? tracks.length+' tracce' : tracks[0]?.id || model.title || 'Brano');
  button(top,'×',close,'az-chiudi').setAttribute('aria-label','Chiudi');
  if (tracks.length > 1) node('p',dialog,tracks.map(t=>t.id).join(' · '),'az-nomi');
  const panel = node('div',dialog);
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
    button(section,'‹ Tutte le azioni',()=>{
      clear();
      section.hidden = true;
      panel.hidden = false;
      (origin || panel.querySelector('button'))?.focus();
    },'az-torna');
    if (active.length < tracks.length) node('p',section,'Solo i colpi di ' + active.map(t => t.id).join(', '));
    const fields = node('div',section,null,'az-campi');
    const select = node('select',fields);
    select.setAttribute('aria-label','Modifica');
    for (const c of choices) node('option',select,c.label).value = c.key;
    const value = node('input',fields);
    value.type = 'number';
    value.step = '1';
    const unit = node('span',fields);
    const hint = node('p',section);
    const buttons = node('div',section,null,'az-riga');
    const play = button(buttons,'', () => actions.togglePlay());
    const transport = () => { play.textContent = store.state.playing ? 'Pausa' : 'Play'; };
    transport();
    stopListening = store.on('playing',transport);
    const trial = button(buttons,'Prova', () => preview ? clear() : run(false));
    trial.disabled = !audio?.update || !!audio.stub;
    button(buttons,'Applica', () => run(true),'pieno');
    function clear() {
      reset();
      trial.textContent = 'Prova';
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
          trial.textContent = 'Originale';
          message.textContent = 'Prova attiva · ' + result.count + (result.count === 1 ? ' colpo' : ' colpi');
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
  if (tracks.length === 1 && voices.length) launch('tune','Intona voce','Regola le note della take attiva',async () => {
    const {openVoiceTune} = await import('./voice-tune.js');
    return () => openVoiceTune(store,voices[0].id,selection.bars || null);
  });
  if (voices.length) launch('space','Spazio voce','Fai spazio al cantato nella base',async () => {
    const {openSpace} = await import('./spazio-voce.js');
    return () => openSpace(store);
  });
  if (tracks.length) launch('alt','Alternative e blocchi','Confronta timbri e proteggi le tue scelte',async () => {
    const {openAlternatives} = await import('./alternative.js');
    return () => openAlternatives(store);
  });
  if (midi?.openPanel) tools.push({key:'midi',label:'MIDI',hint:'Suona e registra dalla tastiera',run:()=>{close(); midi.openPanel();}});
  if (!api?.demo && !store.state.demo && !dirty && !midi?.pending?.length && /^v[1-9]\d*$/.test(version) && actions.masterTrials) {
    tools.push({key:'masters',label:'Confronta master',hint:'Ascolta tre prove allo stesso volume',run:()=>{close(); actions.masterTrials();}});
  }
  const picks = firstChoices(model,selection,scope,choices,tools);
  const items = [...choices.map(c=>({key:c.key,label:c.label,hint:hints[c.key],
    run:e=>showEdit(c.key,e?.currentTarget)})),...tools];
  if (!tracks.length && !picks.length) node('p',panel,'Seleziona un punto, una riga o più battute per modificarli.');
  const primary = node('div',panel,null,'az-prime');
  for (const key of picks) {
    const item = items.find(t=>t.key===key);
    const b = button(primary,item.label,item.run);
    b.setAttribute('aria-label',item.label);
    node('small',b,item.hint);
  }
  if (active.some(t=>model.arr.meta?.roccia_locks?.[t.id]?.some(key=>key === 'notes' || key === 'timing'))) {
    node('p',panel,'Alcune modifiche sono protette. Gestiscile in Alternative e blocchi.');
  }
  const extra = items.filter(t=>!picks.includes(t.key));
  if (extra.length) {
    const more = drawer(panel,'Altri strumenti');
    const list = node('div',more,null,'az-riga');
    for (const item of extra) button(list,item.label,item.run);
  }
  handoff(panel,store,close);
  dialog.showModal();
  if (choices.some(c=>c.key === edit)) showEdit(edit);
  return dialog;
}
