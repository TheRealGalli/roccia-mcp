// Portable V5 exchange for clients without local filesystem access. Only the user's
// explicit copy leaves the dialog. Replies are musical values, never executable code.
import { emptyArrangement } from './api.js';
import { edit, clone } from './model.js';
import { soundPlan } from './selezione-suono.js';

const limits = { gain_db: [-48, 12], pan: [-1, 1], hp: [20, 2000], lp: [300, 20000], reverb: [0, 0.6] };

function selected(request, arr) {
  const c = request.contesto || {};
  return arr.tracks.filter(t => !c.tracce?.length || c.tracce.includes(t.id));
}

export function promptFor(request, arr) {
  const tracks = selected(request, arr).map(t => ({
    id: t.id, tipo: t.stem ? 'audio' : 'campione', bus: t.bus, gain_db: t.gain_db || 0, pan: t.pan || 0,
    filtri: (t.automation || []).filter(a => ['hp','lp','reverb'].includes(a.type)).map(a => ({
      tipo: a.type, valore: a.points?.[0]?.[1], curva: a.points?.some(p => p[1] !== a.points[0][1]),
    })),
    ...(t.parts?.length ? {} : { vuota: true }),
  }));
  return [
    'Sei il produttore di un brano in Roccia Loops V5. ' + request.testo,
    JSON.stringify({ bpm: arr.bpm, battute: arr.bars, selezione: request.contesto, tracce: tracks }),
    'Rispondi solo in JSON valido, senza commenti. Usa questo formato con una o più modifiche, una per traccia.',
    JSON.stringify({ id: request.id, risposta: 'Una frase sulle tue scelte', modifiche: [{ traccia: tracks[0]?.id, gain_db: -2 }] }),
    'Usa gli ID esatti. Inserisci solo i valori da cambiare, assoluti. Intervalli ammessi ' + JSON.stringify(limits) + '.',
    'Per una voce, proponi regolazioni prudenti di volume, pan, passa-alto hp e passa-basso lp in Hz e riverbero reverb. Mantieni le curve esistenti. Non hai ricevuto audio, non dire di averlo ascoltato.',
    'Sulle tracce vuote di campioni scrivi anche pattern16, una stringa di 16 caratteri ripetuta a ogni battuta. x forte, o normale, g debole, . pausa. Esempio "x...x...x...x...".',
    'Lo Studio applica i valori ai colpi selezionati. Per effetti su una sezione audio occorre la vista SUONO.',
  ].join('\n');
}

export function parseReply(text, request, base) {
  let reply;
  try { reply = JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')); }
  catch { throw new Error('Incolla la risposta JSON completa.'); }
  if (reply?.id !== request.id) throw new Error('La risposta non corrisponde alla richiesta.');
  const changes = reply.modifiche;
  if (!Array.isArray(changes) || !changes.length) throw new Error('Manca la lista delle modifiche.');
  const allowed = new Set(selected(request, base).map(t => t.id));
  const c = request.contesto || {};
  let arr = clone(base);
  for (const change of changes) {
    const id = change?.traccia;
    if (!allowed.delete(id)) throw new Error('Traccia sconosciuta, ripetuta o fuori selezione.');
    const track = arr.tracks.find(t => t.id === id);
    let target = id;
    if (['colpo','colpi','zona'].includes(c.ambito)) {
      if (track.stem) throw new Error('Per una sezione audio usa gli effetti della vista SUONO.');
      const hits = (c.colpi || []).filter(h => h.traccia === id).map(h => ({ track: id, bar: h.battuta, step: h.passo }));
      const plan = soundPlan(arr, id, { tracks: [id], scope: c.ambito, bars: c.battute, hits });
      if (!plan.ids.length) throw new Error('La selezione non contiene colpi.');
      target = plan.ids[0];
      arr = plan.arr;
    }
    const fields = Object.keys(change).filter(k => k !== 'traccia');
    if (!fields.length) throw new Error('Nessuna modifica per ' + id);
    for (const k of fields) {
      const v = change[k];
      if (k === 'pattern16') {
        if (track.parts?.length || !track.sound || typeof v !== 'string' || !/^[xog.]{16}$/.test(v))
          throw new Error('Usa 16 passi su una traccia di campioni vuota.');
        arr.tracks.find(t => t.id === target).parts = [{ from: 0, to: base.bars, pattern16: v }];
      } else {
        if (!Object.hasOwn(limits, k) || !Number.isFinite(v) || v < limits[k][0] || v > limits[k][1])
          throw new Error('Parametro non valido per ' + id + ' · ' + k);
        const auto = ['hp', 'lp', 'reverb'].includes(k);
        if (auto && track.automation?.some(a => a.type === k && a.points?.some(p => p[1] !== a.points[0][1])))
          throw new Error('La proposta sostituirebbe una curva su ' + id + '. Usa il mixer per cambiarla.');
        arr = auto ? edit.setAutomationConst(arr, target, k, v) : edit.setTrackParam(arr, target, k, v);
      }
    }
    const filters = arr.tracks.find(t => t.id === target).automation || [];
    const cutoff = k => filters.find(a => a.type === k)?.points?.[0]?.[1];
    if (('hp' in change || 'lp' in change) && cutoff('hp') >= cutoff('lp'))
      throw new Error('Il passa-alto deve stare sotto il passa-basso.');
  }
  return { arrangement: arr, risposta: String(reply.risposta || 'Proposta pronta').slice(0, 500) };
}

export async function openChat(store, req) {
  const { api, actions } = store.services;
  const { project, version, dirty, model } = store.state;
  if (!req || req.progetto !== project?.p || req.versione !== version || dirty)
    throw new Error('Apri la versione della richiesta (' + (req?.versione || 'prima bozza') + ') senza modifiche in sospeso.');
  const base = model?.arr || emptyArrangement(project.progetto);
  const el = document.createElement('dialog');
  el.className = 'scambio';
  el.innerHTML = `<form>
    <h2>Lavora con l’AI</h2>
    <p>Con Codex o Claude collegati alla cartella puoi chiedere di leggere le richieste di Roccia Loops. Per altre chat, compreso ChatGPT, copia il testo qui sotto. Nessun audio viene inviato.</p>
    <textarea readonly aria-label="Richiesta da copiare" rows="5"></textarea>
    <button type="button" class="copia">Copia richiesta</button>
    <textarea aria-label="Risposta AI" required rows="5" placeholder="Incolla qui la risposta JSON della chat"></textarea>
    <p role="alert"></p>
    <footer><button type="button" class="chiudi">Chiudi</button><button type="submit" class="pieno">Crea proposta</button></footer>
  </form>`;
  const [out, input] = el.querySelectorAll('textarea');
  out.value = promptFor(req, base);
  const error = el.querySelector('[role=alert]');
  el.querySelector('.chiudi').onclick = () => el.close();
  el.querySelector('.copia').onclick = async e => {
    const button = e.currentTarget;
    try {
      await navigator.clipboard.writeText(out.value);
      button.textContent = 'Copiata ✓';
    } catch { out.select(); error.textContent = 'Premi ⌘C o Ctrl+C per copiare il testo.'; }
  };
  el.onclose = () => el.remove();
  el.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const button = el.querySelector('[type=submit]');
    button.disabled = true;
    try {
      if (store.state.project?.p !== project.p || store.state.model !== model || store.state.version !== version)
        throw new Error('Il brano è cambiato. Riapri la richiesta.');
      const result = parseReply(input.value, req, base);
      await api.propose(project.p, { id: req.id, da: version, ultima: project.ultima, ...result });
      el.close();
      await actions.refreshAI();
    } catch (err) {
      error.textContent = err.errori?.[0] || err.message;
      button.disabled = false;
    }
  };
  document.body.append(el);
  el.showModal();
}
