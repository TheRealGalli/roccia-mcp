import { t } from './lingua.js';
// Device identifiers stay in session memory, separate from the arrangement.
const modes = {
  mono: t('Mono · automatico','Mono · auto'),
  first: t('Mono · ingresso 1','Mono · input 1'),
  second: t('Mono · ingresso 2','Mono · input 2'),
  stereo: t('Stereo · ingressi 1 e 2','Stereo · inputs 1 and 2'),
};

export const voiceLabel = slot => slot === 2 ? t('Doppie','Doubles') : t('Voce','Voice');

export function describeInput(button, slot, input = {}) {
  const mode = modes[input.mode] || modes.mono;
  button.textContent = '↓';
  button.title = t('Prova microfono e scegli ingresso · ','Test microphone and select input · ') + voiceLabel(slot) + ' · ' + (input.name || t('Predefinito','Default')) + ' · ' + mode;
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
  if (!ctx?.setSinkId) throw new Error(t('Scegli l’uscita audio nelle impostazioni di sistema.','Select the output in your system sound settings.'));
  try { await ctx.setSinkId(id); }
  catch { throw new Error(t('Uscita non disponibile. Controlla la scheda o scegli un’altra uscita.','Output unavailable. Check your audio interface or choose a different output.')); }
}

export function inputConstraints(id, mode) {
  const pair = mode === 'second' || mode === 'stereo';
  return { audio: {
    ...(id ? { deviceId: { exact: id } } : {}),
    channelCount: pair ? { min: 2, ideal: 2 } : { ideal: mode === 'first' ? 2 : 1 },
    echoCancellation: false, noiseSuppression: false, autoGainControl: false,
  } };
}

export const monoOnly = t('Ingresso 2 non disponibile. Scegli Mono automatico o un’interfaccia stereo.','Input 2 unavailable. Choose Mono · auto or a stereo interface.');

export function inputError(error) {
  const name = error?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return t('Consenti il microfono nelle impostazioni del sito e del sistema, poi riprova.','Allow microphone access in your browser and system settings, then try again.');
  }
  if (name === 'NotReadableError' || name === 'AbortError') {
    return t('Microfono occupato o scollegato. Chiudi le altre app audio, controlla il cavo e riprova.','Microphone busy or disconnected. Close other audio apps, check the cable and try again.');
  }
  if (name === 'OverconstrainedError' && error.constraint === 'channelCount') return monoOnly;
  if (name === 'OverconstrainedError' || name === 'NotFoundError') {
    return t('Ingresso non disponibile. Collega il microfono o scegline un altro con ↓.','Input unavailable. Connect the microphone or click ↓ to choose another.');
  }
  return error?.message || t('Non riesco ad aprire l’ingresso audio.','Could not open the audio input.');
}

// Use the same device, channels and gain settings as a take. The analyser never
// reaches the speakers and no audio samples are retained between meter reads.
export async function levelProbe(ctx, media, id, mode, signal) {
  if (!ctx?.createAnalyser || !media?.getUserMedia) throw new Error(t('Apri lo Studio su localhost o HTTPS e abilita l’audio.','Open Studio on localhost or HTTPS and enable audio.'));
  if (ctx.state === 'suspended') await ctx.resume();
  if (signal.aborted) return;
  const stream = await media.getUserMedia(inputConstraints(id, mode));
  const nodes = [];
  const close = () => {
    for (const n of nodes) n.disconnect();
    for (const t of stream.getTracks()) t.stop();
    signal.removeEventListener('abort', close);
  };
  if (signal.aborted) { close(); return; }
  signal.addEventListener('abort', close, { once: true });
  try {
    const track = stream.getAudioTracks()[0];
    if (!track) throw new Error(t('Nessun segnale audio disponibile.','No audio signal available.'));
    const settings = track.getSettings?.() || {};
    if (id && settings.deviceId && id !== settings.deviceId) throw new Error(t('Ingresso selezionato non disponibile.','Selected input unavailable.'));
    if (['second','stereo'].includes(mode) && settings.channelCount < 2) throw new Error(monoOnly);
    const source = ctx.createMediaStreamSource(stream);
    nodes.push(source);
    let feed = source;
    if (mode !== 'mono') {
      feed = ctx.createChannelSplitter(2);
      nodes.push(feed);
      source.connect(feed);
    }
    const channels = mode === 'stereo' ? [0, 1] : [mode === 'second' ? 1 : 0];
    const meters = channels.map(ch => {
      const meter = ctx.createAnalyser();
      nodes.push(meter);
      meter.fftSize = 2048;
      feed.connect(meter, ch);
      return meter;
    });
    const data = new Float32Array(2048);
    return () => {
      if (track.readyState === 'ended') throw new Error(t('Ingresso scollegato. Scegli un altro microfono.','Input disconnected. Choose another microphone.'));
      let peak = 0;
      for (const meter of meters) {
        meter.getFloatTimeDomainData(data);
        for (const value of data) peak = Math.max(peak, Math.abs(value));
      }
      return Math.max(-60, Math.round(20 * Math.log10(peak)));
    };
  } catch (e) {
    close();
    throw e;
  }
}

export function chooseInput(button, slot, choices, services={}, record, align) {
  const media = globalThis.navigator?.mediaDevices;
  const previous = choices.get(slot) || {};
  const enabled = !!media?.getUserMedia && !services.api?.demo;
  const ctx=services.audio?.ctx;
  let probe, interval, timeout;
  let inputs=[], outputs=[], initialized=false, follow=services.voiceOutput===undefined;
  const panel = document.createElement('dialog');
  panel.className = 'voice-input-pop';
  panel.setAttribute('aria-label', t('Ingresso · ','Input · ') + voiceLabel(slot));
  panel.innerHTML = `
    <header>Audio · ${voiceLabel(slot)}<button type="button" aria-label="${t('Chiudi','Close')}">×</button></header>
    <button class="voice-align" type="button" hidden>${t('Allinea voce · take attiva','Align vocals · active take')}</button>
    <p>${t('Indossa le cuffie. Prova il microfono per 10 secondi senza registrare né inviare la voce alle casse.','Put on headphones. Test your mic for 10 seconds without recording or playing your voice through the speakers.')}</p>
    <label>${t('Microfono o interfaccia','Microphone or interface')}<select name="device"><option value="">${t('Predefinito del sistema','System default')}</option></select></label>
    <label>${t('Canale','Channel')}<select name="mode"></select></label>
    <div class="voice-check">
      <button type="button" class="probe">${t('Prova microfono','Test microphone')}</button>
      <meter aria-label="${t('Picco in ingresso, dBFS','Peak input level, dBFS')}" min="-60" max="0" low="-36" high="-3" optimum="-12" value="-60"></meter>
      <span class="peak">−∞ dB</span>
    </div>
    <p role="status"></p>
    <details><summary>${t('Uscita audio','Audio output')}</summary>
      <label>${t('Base e cuffie','Backing and headphones')}<select name="output"><option value="">${t('Predefinita del sistema','System default')}</option></select></label>
      <p class="routing"></p>
    </details>
    <footer><button type="button" class="apply">${t('Applica','Apply')}</button>
    <button type="button" class="pieno record">● ${t('Applica e registra','Apply and record')}</button></footer>`;
  const device = panel.querySelector('[name=device]');
  const mode = panel.querySelector('[name=mode]');
  const output=panel.querySelector('[name=output]');
  const message = panel.querySelector('[role=status]');
  const check = panel.querySelector('.probe');
  const meter = panel.querySelector('meter');
  const peak = panel.querySelector('.peak');
  const apply = panel.querySelector('.apply');
  const start = panel.querySelector('.record');
  start.hidden = !record || !enabled;
  const timing = panel.querySelector('.voice-align');
  timing.hidden = !align;
  timing.onclick = () => {
    stopCheck();
    panel.close();
    align?.();
  };
  panel.querySelector('.routing').textContent = ctx?.setSinkId
    ? t('L’uscita vale per tutto il brano. Per sentirti usa il monitor diretto della scheda.','This output applies to the whole song. To hear yourself, use direct monitoring on your interface.')
    : t('Questo browser usa l’uscita del sistema. Puoi cambiarla nelle impostazioni audio.','This browser uses your system output. Change it in your sound settings.');
  for (const [value, label] of Object.entries(modes)) mode.add(new Option(label, value));
  mode.value = previous.mode || 'mono';
  if (previous.id) device.add(new Option(previous.name, previous.id, true, true));

  function checkChoice() {
    const missing = !!device.selectedOptions[0]?.disabled || !!output.selectedOptions[0]?.disabled;
    check.disabled = device.disabled || !!device.selectedOptions[0]?.disabled || !enabled;
    start.disabled = apply.disabled = device.disabled || missing;
    if (missing) message.textContent = t('Dispositivo scollegato. Scegli un ingresso o un’uscita disponibile.','Device disconnected. Choose an available input or output.');
  }
  function stopCheck() {
    probe?.abort();
    probe = null;
    clearTimeout(timeout);
    clearInterval(interval);
    check.textContent = t('Prova microfono','Test microphone');
    meter.value = -60;
    peak.textContent = '−∞ dB';
  }
  function selectionChanged() {
    stopCheck();
    message.textContent = enabled ? t('Prova il segnale o premi Applica e registra per partire con il conto alla rovescia.','Test the signal or click Apply and record to start the count-in.') :
      t('Nessuna registrazione disponibile in questa sessione.','Recording is unavailable in this session.');
    checkChoice();
  }
  device.onchange = () => {
    if (follow && ctx?.setSinkId) output.value=interfacePair(inputs,outputs,device.value).output?.deviceId || '';
    selectionChanged();
  };
  mode.onchange = selectionChanged;
  output.onchange = () => { follow=false; selectionChanged(); };
  function populate(devices, keepSelection) {
    ({inputs,outputs} = devices);
    const prefer = keepSelection || initialized || choices.has(slot) ? device.value : undefined;
    const pair = interfacePair(inputs, outputs, prefer);
    const id = pair.input?.deviceId || device.value;
    const sink = keepSelection || initialized ? output.value : services.voiceOutput ?? pair.output?.deviceId ?? ctx?.sinkId ?? '';
    function fill(select, list, selected, title) {
      select.length = 1;
      list.forEach((d,i) => select.add(new Option(d.label || title + ' ' + (i+1), d.deviceId)));
      if (selected && !list.some(d => d.deviceId === selected)) {
        const missing = new Option(title + t(' non disponibile',' unavailable'), selected);
        missing.disabled = true;
        select.add(missing);
      }
      select.value = selected;
    }
    fill(device, inputs, id, t('Ingresso','Input'));
    if (ctx?.setSinkId) fill(output, outputs, sink, t('Uscita','Output'));
    initialized = inputs.some(d => d.label);
  }
  async function refresh() {
    if (device.disabled) return;
    if (probe) {
      // Permission changes can dispatch devicechange before getUserMedia resolves.
      // Refresh names without restarting or redirecting the microphone test.
      const current = probe;
      const devices = await listAudio(media, false).catch(() => null);
      if (panel.open && devices && current === probe) {
        populate(devices, true);
        checkChoice();
      }
      return;
    }
    device.disabled = output.disabled = check.disabled = start.disabled = apply.disabled = true;
    message.textContent = t('Cerco gli ingressi…','Finding inputs…');
    try {
      if (!media?.enumerateDevices) throw new Error();
      const devices = await listAudio(media, false);
      if (!panel.open) return;
      populate(devices);
      message.textContent = services.api?.demo ? t('Nella demo il microfono resta spento.','Your microphone stays off in the demo.') :
        !media?.getUserMedia ? t('Microfono non disponibile. Apri lo Studio su localhost o HTTPS.','Microphone unavailable. Open Studio on localhost or HTTPS.') :
        !initialized ? t('Premi Prova microfono e consenti l’accesso per vedere i nomi degli ingressi.','Click Test microphone and allow access to see input names.') :
        t('Per una voce scegli Mono. Con una scheda audio seleziona l’ingresso del microfono.','For vocals, choose Mono. If using an interface, select the input your microphone is plugged into.');
    } catch (e) {
      message.textContent = e.name === 'NotAllowedError'
        ? t('Accesso negato. Consenti il microfono nel browser.','Access denied. Allow microphone access in your browser.')
        : t('Elenco non disponibile. Puoi usare l’ingresso predefinito.','Device list unavailable. Try the default input.');
    } finally {
      device.disabled = false;
      output.disabled = !ctx?.setSinkId;
      checkChoice();
    }
  }

  check.onclick = async () => {
    if (!enabled) return;
    if (probe) {
      stopCheck();
      message.textContent = t('Prova terminata. Il microfono è spento.','Test complete. Your microphone is off.');
      return;
    }
    const ticket = probe = new AbortController();
    const current = () => panel.open && ticket === probe;
    check.textContent = t('Ferma prova','Stop test');
    message.textContent = t('Consenti il microfono nel browser, poi parla o canta.','Allow microphone access in your browser, then speak or sing.');
    try {
      const read = await levelProbe(ctx, media, device.value, mode.value, ticket.signal);
      if (!current()) return;
      if (!initialized && media.enumerateDevices) refresh();
      let max = -60;
      const draw = () => {
        if (!current()) return;
        try {
          const db = read();
          max = Math.max(db, max);
          meter.value = db;
          peak.textContent = db + ' dB';
          const hint = max >= -1 ? t('Picchi al limite. Abbassa il guadagno e riprova.','Peaks are too high. Lower the gain and try again.') :
            max < -40 ? t('Parla o canta. Se la barra non si muove, verifica ingresso e canale.','Speak or sing. If the meter stays still, check the input and channel.') :
            t('Segnale ricevuto. Puoi fermare la prova e registrare.','Signal detected. You can stop the test and record.');
          if (message.textContent !== hint) message.textContent = hint;
        } catch (e) {
          stopCheck();
          message.textContent = inputError(e);
        }
      };
      interval = setInterval(draw, 60);
      timeout = setTimeout(() => {
        if (!current()) return;
        const summary = message.textContent;
        stopCheck();
        message.textContent = t('Prova terminata. ','Test complete. ') + (max < -40 ? t('Segnale molto basso. Verifica ingresso e canale.','Signal very low. Check the input and channel.') :
          max >= -1 ? summary : t('Segnale ricevuto. Puoi registrare.','Signal detected. You can record.'));
      }, 10000);
      draw();
    } catch (e) {
      if (!current()) return;
      stopCheck();
      message.textContent = inputError(e);
    }
  };

  async function save(andRecord) {
    stopCheck();
    const input = { id: device.value, name: device.selectedOptions[0]?.text || t('Predefinito','Default'), mode: mode.value };
    const sink=output.value;
    timing.disabled=device.disabled=output.disabled=mode.disabled=apply.disabled=start.disabled=check.disabled=true;
    try { await setOutput(ctx,sink); }
    catch (e) {
      message.textContent=e.message;
      timing.disabled=device.disabled=mode.disabled=false;
      output.disabled = !ctx?.setSinkId;
      checkChoice();
      return;
    }
    if (!panel.open) return;
    services.voiceOutput=sink;
    choices.set(slot, input);
    describeInput(button, slot, input);
    panel.close();
    if (andRecord) record?.();
  }
  apply.onclick = () => save(false);
  start.onclick = () => save(true);
  panel.querySelector('header button').onclick = () => panel.close();
  const changed = () => refresh();
  media?.addEventListener?.('devicechange', changed);
  panel.onclose = () => {
    stopCheck();
    media?.removeEventListener?.('devicechange', changed);
    panel.remove();
  };
  document.body.appendChild(panel);
  panel.showModal();
  refresh();
}
