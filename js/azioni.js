import { buildModel } from './model.js';
import { isVoice, printedVoice } from './vista-geo.js';
import { editChoices, editSelection, targets } from './azioni-edit.js';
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

function summary(tracks, selection) {
  if (!tracks.length) return 'Seleziona un punto, una riga o più battute per modificarli.';
  const scope = selection.scope === 'riga' ? 'Righe intere' :
    selection.scope === 'zona' ? 'Battute ' + selection.bars.join('–') :
    selection.hits?.length === 1 ? 'Battuta ' + selection.hits[0].bar + ' · passo ' + selection.hits[0].step :
    selection.hits?.length + ' celle';
  return scope + ' · ' + tracks.map(t=>t.id).join(', ');
}

export function openActions(store) {
  const { model, selection, view, voiceRec, version, project } = store.state;
  const { actions, audio, api, midi, views } = store.services;
  if (!model || view !== 'tela' || voiceRec || document.querySelector('dialog[open]')) return;
  if (views?.tela?.movingHit?.() || actions.placingSound?.()) return actions.toast('Concludi la prova in corso prima di aprire Azioni.');
  if (version === 'live') return actions.toast('Bozza AI in ascolto · potrai modificare la versione salvata.');
  const { tracks, active } = targets(model,selection);
  const choices = editChoices(model,selection);
  const dialog = node('dialog', document.body, null, 'azioni');
  dialog.setAttribute('aria-label','Azioni in Tela');
  const top = node('div', dialog, null, 'azioni-riga');
  node('h2', top, 'Azioni');
  button(top, 'Chiudi', close);
  node('p',dialog,summary(tracks,selection),'azioni-bersaglio');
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

  if (choices.length) {
    const section = node('section',dialog);
    if (active.length < tracks.length) node('p',section,'Colpi modificabili su ' + active.map(t => t.id).join(', '));
    const fields = node('div',section,null,'azioni-campi');
    const select = node('select',fields);
    select.setAttribute('aria-label','Modifica');
    for (const c of choices) node('option',select,c.label).value = c.key;
    select.value = choices[0].key;
    const value = node('input',fields);
    value.type = 'number';
    value.step = '1';
    const unit = node('span',fields);
    const hint = node('p', section);
    const buttons = node('div',section,null,'azioni-riga');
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
    choose();
  }

  const tools = node('div', dialog, null, 'azioni-riga');
  function launch(label, load) {
    button(tools,label,async () => {
      try {
        const open = await load();
        if (!dialog.open) return;
        close();
        await open();
      } catch (err) {
        if (dialog.open) message.textContent = err.message;
        else actions.toast(err.message,'errore');
      }
    });
  }
  if (tracks.length === 1 && isVoice(tracks[0]) && !printedVoice(tracks[0])) launch('Intona voce', async () => {
    const {openVoiceTune} = await import('./voice-tune.js');
    return () => openVoiceTune(store,tracks[0].id,selection.bars || null);
  });
  if (tracks.length) launch('Alternative e blocchi', async () => {
    const {openAlternatives} = await import('./alternative.js');
    return () => openAlternatives(store);
  });
  if (midi?.openPanel) button(tools,'MIDI',() => { close(); midi.openPanel(); });

  if (!api?.demo) {
    const handoff = node('section', dialog);
    node('h3',handoff,'Copia per l’AI');
    if (store.state.dirty) {
      node('p',handoff,'Salva le modifiche in una versione numerata, poi riapri Azioni.');
      button(handoff,'Salva versione', () => { close(); actions.save(); });
    } else {
      node('p', handoff, 'Scegli una richiesta e incollala nella chat con Roccia MCP.');
      const list = node('div',handoff,null,'azioni-richieste');
      const fallback = node('textarea', handoff);
      fallback.hidden = true;
      fallback.readOnly = true;
      fallback.setAttribute('aria-label','Richiesta da copiare');
      for (const {label,text} of requests(store.state)) {
        button(list,label,async () => {
          try {
            await navigator.clipboard.writeText(text);
            if (!dialog.open) return;
            close();
            actions.toast('Richiesta copiata · Incollala in chat.');
          } catch {
            if (!dialog.open) return;
            fallback.value = text;
            fallback.hidden = false;
            fallback.focus();
            fallback.select();
            message.textContent = 'Copia il testo selezionato e incollalo in chat.';
          }
        });
      }
    }
  }
  dialog.showModal();
  return dialog;
}
