import { t as txt } from './lingua.js';
// Monophonic guide from an existing recording. All analysis stays on the device.
import { stemSourceRange } from './model-split.js';

// YIN cumulative mean normalized difference. Analyse a short window at ~8 kHz.
export function sungNote(samples, rate, center) {
  const stride = Math.max(1, Math.round(rate / 8000));
  const hz = rate / stride;
  const maxLag = Math.ceil(hz / 75);
  const n = Math.round(hz * 0.035);
  const x = new Float32Array(n + maxLag + 1);
  const first = Math.round(center - x.length * stride / 2);
  let energy = 0;
  for (let i = 0; i < x.length; ++i) {
    let sum = 0;
    for (let j = 0; j < stride; ++j) sum += samples[first + i * stride + j] || 0;
    x[i] = sum / stride;
    energy += x[i] ** 2;
  }
  if (energy / x.length < 1e-5) return null;
  let cumulative = 0;
  const d = new Float32Array(maxLag + 2);
  d[0] = 1;
  for (let lag = 1; lag <= maxLag + 1; ++lag) {
    let sum = 0;
    for (let i = 0; i < n; ++i) sum += (x[i] - x[i + lag]) ** 2;
    cumulative += sum;
    d[lag] = cumulative ? sum * lag / cumulative : 1;
    const k = lag - 1;
    if (k < hz / 1050 || d[k] > 0.16 || d[k] >= d[k - 1] || d[k] > d[lag]) continue;
    const period = k + (d[k - 1] - d[lag]) / (2 * (d[k - 1] - 2 * d[k] + d[lag]));
    return Math.round(69 + 12 * Math.log2(hz / period / 440));
  }
  return null;
}

export async function melodiaVoce(store) {
  const { model, selection, project } = store.state;
  const id = selection.cell?.track ?? selection.tracks[0];
  const t = model.byId.get(id);
  if (t?.kind !== 'stem' || selection.tracks.length !== 1) throw new Error(txt('Seleziona una sola traccia vocale.', 'Select one vocal track.'));
  const [from, to] = selection.bars || [0, model.bars];
  if (to - from > 16) throw new Error(txt('Trascina sulla voce per scegliere una frase di massimo 16 battute.', 'Drag on the vocal track to select up to 16 bars.'));
  const buf = await store.services.audio.sample(t.ref, project.p);
  if (!buf) throw new Error(txt('Non riesco ad aprire la registrazione.', 'Could not open the recording.'));
  const range = stemSourceRange(model.arr, id, from, to, buf.duration);
  if (!range) throw new Error(txt('Questa zona non contiene audio.', 'There is no audio in this selection.'));
  const pieces = Array.isArray(range) ? range : [range];
  const notes = Array((to - from) * 16).fill(null);
  const samples = buf.getChannelData(0);
  for (const piece of pieces) {
    const start = Math.round((piece.da - from) * 16);
    for (let step = start; step < (piece.a - from) * 16; ++step) {
      const time = piece.inizio_s + (step - start + 0.5) * model.stepS;
      if (time >= piece.fine_s) break;
      notes[step] = sungNote(samples, buf.sampleRate, time * buf.sampleRate);
    }
  }
  if (model !== store.state.model) throw new Error(txt('Il brano è cambiato. Riapri il piano.', 'The song has changed. Reopen the piano roll.'));
  // Fill a one-step dropout or wobble. A held syllable should trigger the instrument once.
  const stable = notes.map((n, i) => i && i + 1 < notes.length && notes[i - 1] != null &&
    notes[i - 1] === notes[i + 1] ? notes[i - 1] : n);
  if (!stable.some(Number.isInteger)) throw new Error(txt('Non riconosco una voce. Prova una frase cantata senza accompagnamento.', 'No voice detected. Try a sung phrase without backing music.'));
  return stable.map((n, i) => n === stable[i - 1] ? null : n);
}
