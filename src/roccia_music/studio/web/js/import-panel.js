// A stable header above the live browser. Pointer audition re-renders the list,
// never the native file chooser, the category picker or the animation.
import { CATEGORIES, decodeSample, adaptedSample, melodicCategory } from './import-audio.js';
import { importDots } from './import-dots.js';
import { nomeNota } from './nota.js';
import { noteName } from './scolpisci-geo.js';

export const MINT = '#70e8c2';
const stages = {
  lettura: 'Lettura', analisi: 'Riconosco il suono', conversione: 'Converto in WAV',
  salvataggio: 'Salvo in I miei', pronto: 'In libreria',
};

// Keep the full synthesis recipe available without reloading the WAV or
// reading a sidecar. Display the original settings separately from any pitch
// or category adjustments the listener subsequently made in the library.
export function designDetails(row) {
  const {recipe} = row;
  if (!row.generated || !recipe) return '';
  const units = [['peak_db','Picco','dBFS'], ['loudness_lufs','Volume','LUFS'],
    ['centroid_hz','Centro spettrale','Hz'], ['width_db','Larghezza stereo','dB']];
  const lines = units.filter(([key]) => Number.isFinite(row[key]))
    .map(([key,label,unit]) => label + ' ' + row[key].toLocaleString('it-IT') + ' ' + unit);
  if (row.credit) lines.push(row.credit);
  return [...lines, '', JSON.stringify(recipe, null, 2)].join('\n');
}

export function mountImport(panel, api, { updated, listen, redraw }) {
  const box = document.createElement('section');
  box.className = 'import-sound';
  box.innerHTML = `
    <input class="imp-name" type="text" maxlength="160" placeholder="Nome della stella · facoltativo" aria-label="Nome della nuova stella">
    <div class="imp-line">
      <button type="button" class="imp-pick"></button>
      <select aria-label="Origine del suono" class="imp-source">
        <option value="user-declared:ours">Creato da me</option>
        <option value="user-declared:own-recording">Registrato da me</option>
        <option value="CC0-1.0">Licenza CC0</option>
      </select>
      <input type="file" hidden accept="audio/*,.wav,.mp3,.flac,.ogg,.opus,.m4a,.aac,.aif,.aiff,.webm">
    </div>
    <div class="imp-detail">Audio fino a 60 s · 24 MB · solo locale</div>
    <div class="imp-result" hidden>
      <div class="imp-line">
        <strong></strong><button class="imp-close" aria-label="Chiudi dettagli">×</button>
      </div>
      <canvas aria-hidden="true"></canvas>
      <div class="imp-status" role="status"></div>
      <details class="imp-design" hidden>
        <summary>★ Parametri di sintesi</summary>
        <pre style="white-space:pre-wrap;overflow-wrap:anywhere;text-transform:none;user-select:text"></pre>
      </details>
      <div class="imp-edit" hidden>
        <div class="imp-line">
          <select aria-label="Categoria del suono" title="Cambia la categoria in tutti i progetti"></select>
          <button class="imp-play">▶ Prova</button>
        </div>
        <label class="imp-line imp-tune" hidden title="Nota del campione originale. Cambia come seguirà la melodia nei prossimi utilizzi.">
          Nota di base
          <select class="imp-note" aria-label="Nota di base del campione"></select>
        </label>
        <button class="imp-copy" title="Applica il timbro della categoria a una nuova copia. Il suono di partenza resta disponibile.">Adatta una copia</button>
      </div>
    </div>`;
  const list = document.createElement('div');
  panel.replaceChildren(box, list);
  const el = selector => box.querySelector(selector);
  const label = el('.imp-name'), file = el('input[type=file]'), choose = el('.imp-pick'), source = el('.imp-source');
  const edit = el('.imp-edit'), category = el('.imp-edit select'), status = el('.imp-status');
  const design = el('.imp-design'), recipe = el('.imp-design pre');
  const result = el('.imp-result'), close = el('.imp-close'), copy = el('.imp-copy');
  for (const [value, label] of Object.entries(CATEGORIES)) category.add(new Option(label, value));
  const tuning = el('.imp-tune'), pitch = el('.imp-note');
  // Populate only for a melodic upload. The catalog itself can have thousands
  // of entries, but only one native note chooser is needed.
  function showPitch(row) {
    tuning.hidden = !api.tuneSound || !melodicCategory(row.category);
    if (tuning.hidden) return;
    if (!pitch.options.length) {
      pitch.add(new Option('Auto','auto'));
      pitch.add(new Option('Senza trasposizione','fixed'));
      for (let octave = -1; octave <= 9; octave++) {
        const group = document.createElement('optgroup');
        group.label = 'Ottava ' + octave;
        const start = (octave + 1) * 12;
        for (let n=start; n<Math.min(128,start+12); n++) {
          group.append(new Option(nomeNota(n)+' · '+noteName(n),String(n)));
        }
        pitch.append(group);
      }
    }
    const estimate = Object.hasOwn(row,'detected_midi') ? row.detected_midi : row.root_midi;
    const cents = Math.round((estimate-Math.round(estimate))*100);
    const hint = row.pitch_hint === 'octave' ? ' · ottava dal nome' : cents ? ' ' + (cents>0 ? '+' : '') + cents + ' cent' : '';
    pitch.options[0].textContent = row.pitch_hint === 'conflict' ? 'Auto · verifica la nota'
      : 'Auto · ' + (estimate == null ? 'incerta' : nomeNota(Math.round(estimate)) + hint);
    pitch.value = String(row.pitch_choice ?? 'auto');
    if (pitch.value === 'auto' && row.pitch_hint === 'conflict') {
      status.textContent = 'Nome e audio indicano note diverse. Scegli la nota per trasporre.';
    }
  }
  const dots = importDots(el('canvas'));
  let current = null, busy = false, disposed = false;

  function lock(value) {
    busy = label.disabled = value;
    for (const control of box.querySelectorAll('button,select')) control.disabled = value;
    choose.textContent = '↑ Carica';
    el('.imp-detail').textContent = api.canImport() ? 'Audio fino a 60 s · 24 MB · solo locale'
      : 'Al primo clic scegli la cartella Roccia MCP.';
    choose.title = api.canImport() ? 'Conferma l’origine indicata e scegli un file audio' : 'Scegli la cartella Roccia MCP per scrivere i tuoi suoni';
  }
  function stage(key, peaks) {
    status.textContent = stages[key];
    dots.set(key, peaks);
  }
  function open(name) {
    result.hidden = false;
    edit.hidden = true;
    design.hidden = true;
    design.open = false;
    el('strong').textContent = name;
    status.classList.remove('error');
    panel.scrollTop = 0;
    stage('lettura');
  }
  function show(row) {
    if (busy || disposed) return;
    current = row;
    open(row.name);
    stage('pronto', row.peaks);
    const note = row.root_midi == null ? '' : ' · ' + noteName(row.root_midi);
    const rate = ((row.sample_rate || 48000)/1000).toLocaleString('it-IT');
    status.textContent = 'WAV 24 bit · ' + rate + ' kHz · ' + row.duration_s.toFixed(2).replace('.', ',') + ' s' + note;
    recipe.textContent = designDetails(row);
    design.hidden = !recipe.textContent;
    category.value = row.category;
    showPitch(row);
    edit.hidden = false;
    copy.hidden = !!row.adaptedFrom;
  }
  async function run(name, action) {
    if (busy || disposed) return;
    open(name);
    lock(true);
    redraw?.();
    try {
      const row = await action();
      if (disposed) return;
      lock(false);
      if (row) {
        show(row);
        updated(row);
      } else result.hidden = true;
    } catch (error) {
      lock(false);
      if (error.name === 'AbortError') { result.hidden = true; return; }
      if (current) { category.value = current.category; showPitch(current); edit.hidden = false; }
      dots.set('errore');
      status.classList.add('error');
      status.textContent = error.message || 'Impossibile salvare il suono.';
    } finally {
      if (!disposed) redraw?.();
    }
  }
  lock(false);
  choose.onclick = () => {
    if (api.canImport()) file.click();
    else run('Scegli Roccia MCP', async () => { await api.prepareImport(); });
  };
  file.onchange = () => {
    const input = file.files[0];
    file.value = '';
    if (!input || busy) return;
    current = null;
    run(input.name, async () => {
      const audio = await decodeSample(input, stage);
      stage('salvataggio');
      const row = await api.importSound({ ...audio, name: label.value.trim() || audio.name, originalName: input.name, licence: source.value });
      label.value = '';
      return row;
    });
  };
  category.onchange = () => {
    const value = category.value;
    run(current.name, async () => {
      await api.prepareImport();
      return api.recategorizeSound(current.ref, value);
    });
  };
  pitch.onchange = () => {
    const row = current;
    const value = ['auto','fixed'].includes(pitch.value) ? pitch.value : Number(pitch.value);
    run(row.name, async () => {
      await api.prepareImport();
      return api.tuneSound(row.ref, value);
    });
  };
  copy.onclick = () => {
    const row = current;
    const name = row.name.slice(0, 130) + ' · ' + CATEGORIES[row.category];
    run(name, async () => {
      await api.prepareImport();
      const bytes = await api.readSound(row.ref);
      const audio = adaptedSample(bytes, row.category, name);
      stage('salvataggio', audio.peaks);
      return api.importSound({ ...audio, originalName: row.originalName, licence: row.licence, adaptedFrom: row.ref });
    });
  };
  el('.imp-play').onclick = () => listen(current);
  close.onclick = () => { result.hidden = true; current = null; redraw?.(); };
  return { list, show, get current() { return result.hidden ? null : current; }, get busy() { return busy; }, destroy() { disposed = true; dots.destroy(); } };
}
