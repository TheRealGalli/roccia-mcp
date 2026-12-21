// Device identifiers stay in session memory, separate from the arrangement.
const modes = {
  mono: ['IN', 'Mono · automatico'],
  first: ['IN1', 'Mono · ingresso 1'],
  second: ['IN2', 'Mono · ingresso 2'],
  stereo: ['1+2', 'Stereo · ingressi 1 e 2'],
};

export function describeInput(button, slot, input = {}) {
  const [short, mode] = modes[input.mode] || modes.mono;
  button.textContent = short + ' ▾';
  button.title = 'Ingresso voce ' + slot + ' · ' + (input.name || 'Predefinito') + ' · ' + mode;
  button.setAttribute('aria-label', button.title);
  button.setAttribute('aria-haspopup', 'dialog');
  button.classList.toggle('configured', !!input.id || short !== 'IN');
}

// Device enumeration alone never opens an input. An explicit request can
// reveal names that the browser hides before the first microphone permission.
export async function listInputs(media, ask = false) {
  let stream;
  try {
    if (ask) stream = await media.getUserMedia({ audio: true });
    const all = await media.enumerateDevices();
    return all.filter(d => d.kind === 'audioinput' && d.deviceId &&
      d.deviceId !== 'default' && d.deviceId !== 'communications');
  } finally {
    for (const t of stream?.getTracks() || []) t.stop();
  }
}

export function chooseInput(button, slot, choices) {
  const media = globalThis.navigator?.mediaDevices;
  const previous = choices.get(slot) || {};
  const panel = document.createElement('dialog');
  panel.className = 'voice-input-pop';
  panel.setAttribute('aria-label', 'Ingresso voce ' + slot);
  panel.innerHTML = `
    <header>Ingresso · voce ${slot}<button type="button" aria-label="Chiudi">×</button></header>
    <label>Microfono o interfaccia<select name="device"><option value="">Predefinito del sistema</option></select></label>
    <label>Canale<select name="mode"></select></label>
    <p role="status"></p>
    <footer><button type="button" class="reveal" hidden>Autorizza microfono</button>
    <button type="button" class="pieno">Usa ingresso</button></footer>`;
  const device = panel.querySelector('[name=device]');
  const mode = panel.querySelector('[name=mode]');
  const message = panel.querySelector('p');
  const reveal = panel.querySelector('.reveal');
  const apply = panel.querySelector('.pieno');
  for (const [value, [, label]] of Object.entries(modes)) mode.add(new Option(label, value));
  mode.value = previous.mode || 'mono';
  if (previous.id) device.add(new Option(previous.name, previous.id, true, true));

  function place() {
    const rect = button.getBoundingClientRect();
    panel.style.left = Math.max(8, Math.min(rect.right + 8, innerWidth - panel.offsetWidth - 8)) + 'px';
    panel.style.top = Math.max(8, Math.min(rect.bottom - panel.offsetHeight, innerHeight - panel.offsetHeight - 8)) + 'px';
  }
  function checkChoice() {
    apply.disabled = device.disabled || !!device.selectedOptions[0]?.disabled;
  }
  device.onchange = checkChoice;
  async function refresh(ask = false) {
    if (device.disabled) return;
    device.disabled = reveal.disabled = apply.disabled = true;
    message.textContent = ask ? 'Autorizza il microfono nel browser.' : 'Cerco gli ingressi…';
    try {
      if (!media?.enumerateDevices) throw new Error();
      const inputs = await listInputs(media, ask);
      if (!panel.open) return;
      const id = device.value;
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
        : 'Usa le cuffie. Per sentirti, attiva il monitor diretto sulla scheda audio.';
    } catch (e) {
      message.textContent = e.name === 'NotAllowedError'
        ? 'Accesso negato. Consenti il microfono nel browser.'
        : 'Elenco non disponibile. Puoi usare l’ingresso predefinito.';
    } finally {
      device.disabled = reveal.disabled = false;
      checkChoice();
      if (panel.open) place();
    }
  }

  reveal.onclick = () => refresh(true);
  apply.onclick = () => {
    const input = { id: device.value, name: device.selectedOptions[0].text, mode: mode.value };
    choices.set(slot, input);
    describeInput(button, slot, input);
    panel.close();
  };
  panel.querySelector('header button').onclick = () => panel.close();
  panel.onclick = e => {
    if (e.target !== panel) return;
    const rect = panel.getBoundingClientRect();
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) panel.close();
  };
  const changed = () => refresh();
  window.addEventListener('resize', place);
  media?.addEventListener?.('devicechange', changed);
  panel.onclose = () => {
    window.removeEventListener('resize', place);
    media?.removeEventListener?.('devicechange', changed);
    panel.remove();
  };
  document.body.appendChild(panel);
  panel.showModal();
  place();
  refresh();
}
