// Device identifiers stay in session memory, separate from the arrangement.
const modes = {
  mono: 'Mono · automatico',
  first: 'Mono · ingresso 1',
  second: 'Mono · ingresso 2',
  stereo: 'Stereo · ingressi 1 e 2',
};

export const voiceLabel = slot => slot === 2 ? 'Doppie' : 'Voce';

export function describeInput(button, slot, input = {}) {
  const mode = modes[input.mode] || modes.mono;
  button.textContent = '↓';
  button.title = 'Ingresso · ' + voiceLabel(slot) + ' · ' + (input.name || 'Predefinito') + ' · ' + mode;
  button.setAttribute('aria-label', button.title);
  button.setAttribute('aria-haspopup', 'dialog');
  button.classList.toggle('configured', !!input.id || mode !== modes.mono);
}

// Device enumeration alone never opens an input. An explicit request can
// reveal names that the browser hides before the first microphone permission.
export async function listInputs(media, ask = false) {
  return (await listAudio(media,ask)).inputs;
}

async function listAudio(media,ask) {
  let stream;
  try {
    if (ask) stream = await media.getUserMedia({ audio: true });
    const all = await media.enumerateDevices();
    const devices=kind=>all.filter(d=>d.kind===kind && d.deviceId && !['default','communications'].includes(d.deviceId));
    return {inputs:devices('audioinput'),outputs:devices('audiooutput')};
  } finally {
    for (const t of stream?.getTracks() || []) t.stop();
  }
}

export function interfacePair(inputs, outputs, id) {
  const ua=d=>/\b(?:universal audio thunderbolt|apollo solo)\b/i.test(d.label);
  const interfaces=inputs.filter(ua);
  const input=id===undefined && interfaces.length===1 ? interfaces[0] : inputs.find(d=>d.deviceId===id);
  if (!input) return {};
  const paired=outputs.filter(d=>input.groupId && d.groupId===input.groupId);
  const same=outputs.filter(d=>input.label && d.label===input.label);
  const apollo=outputs.filter(ua);
  const output=paired.length===1 ? paired[0] : same.length===1 ? same[0]
    : ua(input) && apollo.length===1 ? apollo[0] : undefined;
  return {input,output};
}

export async function setOutput(ctx,id) {
  if (id===(ctx?.sinkId || '')) return;
  if (!ctx?.setSinkId) throw new Error('Scegli l’uscita audio nelle impostazioni di sistema.');
  try { await ctx.setSinkId(id); }
  catch { throw new Error('Uscita non disponibile. Controlla la scheda o scegli un’altra uscita.'); }
}

export function chooseInput(button, slot, choices, services={}) {
  const media = globalThis.navigator?.mediaDevices;
  const previous = choices.get(slot) || {};
  const ctx=services.audio?.ctx;
  let inputs=[], outputs=[], initialized=false, follow=services.voiceOutput===undefined;
  const panel = document.createElement('dialog');
  panel.className = 'voice-input-pop';
  panel.setAttribute('aria-label', 'Ingresso · ' + voiceLabel(slot));
  panel.innerHTML = `
    <header>Audio · ${voiceLabel(slot)}<button type="button" aria-label="Chiudi">×</button></header>
    <label>Microfono o interfaccia<select name="device"><option value="">Predefinito del sistema</option></select></label>
    <label>Canale<select name="mode"></select></label>
    <label>Uscita · base e cuffie<select name="output"><option value="">Predefinita del sistema</option></select></label>
    <p role="status"></p>
    <footer><button type="button" class="reveal" hidden>Autorizza microfono</button>
    <button type="button" class="pieno">Applica</button></footer>`;
  const device = panel.querySelector('[name=device]');
  const mode = panel.querySelector('[name=mode]');
  const output=panel.querySelector('[name=output]');
  const message = panel.querySelector('p');
  const reveal = panel.querySelector('.reveal');
  const apply = panel.querySelector('.pieno');
  for (const [value, label] of Object.entries(modes)) mode.add(new Option(label, value));
  mode.value = previous.mode || 'mono';
  if (previous.id) device.add(new Option(previous.name, previous.id, true, true));

  function checkChoice() {
    apply.disabled = device.disabled || !!device.selectedOptions[0]?.disabled || !!output.selectedOptions[0]?.disabled;
  }
  device.onchange = () => {
    if (follow && ctx?.setSinkId) output.value=interfacePair(inputs,outputs,device.value).output?.deviceId || '';
    checkChoice();
  };
  output.onchange = () => { follow=false; checkChoice(); };
  async function refresh(ask = false) {
    if (device.disabled) return;
    device.disabled = output.disabled = reveal.disabled = apply.disabled = true;
    message.textContent = ask ? 'Autorizza il microfono nel browser.' : 'Cerco gli ingressi…';
    try {
      if (!media?.enumerateDevices) throw new Error();
      ({inputs,outputs}=await listAudio(media,ask));
      if (!panel.open) return;
      const prefer=!initialized && !choices.has(slot) ? undefined : device.value;
      const pair=interfacePair(inputs,outputs,prefer);
      const id=pair.input?.deviceId || device.value;
      const sink=initialized ? output.value : services.voiceOutput ?? pair.output?.deviceId ?? ctx?.sinkId ?? '';
      output.length=1;
      if (ctx?.setSinkId) {
        outputs.forEach((d,i)=>output.add(new Option(d.label || 'Uscita '+(i+1),d.deviceId)));
        if (sink && !outputs.some(d=>d.deviceId===sink)) {
          const missing=new Option('Uscita non disponibile',sink);
          missing.disabled=true;
          output.add(missing);
        }
        output.value=sink;
      }
      initialized=inputs.some(d=>d.label);
      device.length = 1;
      inputs.forEach((d, i) => device.add(new Option(d.label || 'Ingresso ' + (i + 1), d.deviceId)));
      if (id && !inputs.some(d => d.deviceId === id)) {
        const missing = new Option('Ingresso non disponibile', id);
        missing.disabled = true;
        device.add(missing);
      }
      device.value = id;
      reveal.hidden = !media.getUserMedia || inputs.some(d => d.label);
      message.textContent = !reveal.hidden
        ? 'Per vedere i nomi puoi attivare il microfono per un istante. Nessuna registrazione.'
        : !ctx?.setSinkId ? 'Questo browser usa l’uscita audio del sistema.'
        : 'L’uscita vale per tutto il brano. Per sentirti usa il monitor diretto della scheda.';
    } catch (e) {
      message.textContent = e.name === 'NotAllowedError'
        ? 'Accesso negato. Consenti il microfono nel browser.'
        : 'Elenco non disponibile. Puoi usare l’ingresso predefinito.';
    } finally {
      device.disabled = reveal.disabled = false;
      output.disabled = !ctx?.setSinkId;
      checkChoice();
    }
  }

  reveal.onclick = () => refresh(true);
  apply.onclick = async () => {
    const input = { id: device.value, name: device.selectedOptions[0].text, mode: mode.value };
    const sink=output.value;
    device.disabled=output.disabled=mode.disabled=apply.disabled=true;
    try { await setOutput(ctx,sink); }
    catch (e) {
      message.textContent=e.message;
      device.disabled=output.disabled=mode.disabled=apply.disabled=false;
      return;
    }
    services.voiceOutput=sink;
    choices.set(slot, input);
    describeInput(button, slot, input);
    panel.close();
  };
  panel.querySelector('header button').onclick = () => panel.close();
  const changed = () => refresh();
  media?.addEventListener?.('devicechange', changed);
  panel.onclose = () => {
    media?.removeEventListener?.('devicechange', changed);
    panel.remove();
  };
  document.body.appendChild(panel);
  panel.showModal();
  refresh();
}
