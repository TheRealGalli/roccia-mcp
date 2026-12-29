import { t as ui } from './lingua.js';
// A stable header above the live browser. Pointer audition re-renders the list,
// never the native file chooser, the category picker or the animation.
import { CATEGORIES, decodeSample, adaptedSample, melodicCategory } from './import-audio.js';
import { importDots } from './import-dots.js';
import { nomeNota } from './nota.js';
import { noteName } from './scolpisci-geo.js';

const exceptions = {hat:'Hi-hat', perc:'Percussion', fx:'Effects', vocal:'Voice', world:'World instruments'};
export function categoryLabel(key) {
  if (!Object.hasOwn(CATEGORIES, key)) return key;
  return ui(CATEGORIES[key], exceptions[key] || key[0].toUpperCase()+key.slice(1));
}

export const MINT = '#70e8c2';
const stages = {
  lettura: ui('Lettura', 'Reading'), analisi: ui('Riconosco il suono', 'Analyzing sound'), conversione: ui('Converto in WAV', 'Converting to WAV'),
  salvataggio: ui('Salvo in I miei', 'Saving to My sounds'), pronto: ui('In libreria', 'In library'),
};

// Keep the full synthesis recipe available without reloading the WAV or
// reading a sidecar. Display the original settings separately from any pitch
// or category adjustments the listener subsequently made in the library.
export function designDetails(row) {
  const {recipe} = row;
  if (!row.generated || !recipe) return '';
  const units = [['peak_db',ui('Picco', 'Peak'),'dBFS'], ['loudness_lufs','Volume','LUFS'],
    ['centroid_hz',ui('Centro spettrale', 'Spectral centroid'),'Hz'], ['width_db',ui('Larghezza stereo', 'Stereo width'),'dB']];
  const lines = units.filter(([key]) => Number.isFinite(row[key]))
    .map(([key,label,unit]) => label + ' ' + row[key].toLocaleString(ui('it-IT', 'en-US')) + ' ' + unit);
  if (row.credit) lines.push(row.credit);
  return [...lines, '', JSON.stringify(recipe, null, 2)].join('\n');
}

export function mountImport(panel, api, { updated, listen, redraw }) {
  const box = document.createElement('section');
  box.className = 'import-sound';
  box.innerHTML = `
    <input class="imp-name" type="text" maxlength="160" placeholder="${ui('Nome della stella · facoltativo', 'Star name · optional')}" aria-label="${ui('Nome della nuova stella', 'New star name')}">
    <div class="imp-line">
      <button type="button" class="imp-pick"></button>
      <select aria-label="${ui('Origine del suono', 'Sound source')}" class="imp-source">
        <option value="user-declared:ours">${ui('Creato da me', 'I created it')}</option>
        <option value="user-declared:own-recording">${ui('Registrato da me', 'I recorded it')}</option>
        <option value="CC0-1.0">${ui('Licenza CC0', 'CC0 license')}</option>
      </select>
      <input type="file" hidden accept="audio/*,.wav,.mp3,.flac,.ogg,.opus,.m4a,.aac,.aif,.aiff,.webm">
    </div>
    <div class="imp-detail">${ui('Audio fino a 60 s · 24 MB · solo locale', 'Audio up to 60 s · 24 MB · local only')}</div>
    <div class="imp-result" hidden>
      <div class="imp-line">
        <strong></strong><button class="imp-close" aria-label="${ui('Chiudi dettagli', 'Close details')}">×</button>
      </div>
      <canvas aria-hidden="true"></canvas>
      <div class="imp-status" role="status"></div>
      <details class="imp-design" hidden>
        <summary>${ui('★ Parametri di sintesi', '★ Synth parameters')}</summary>
        <pre style="white-space:pre-wrap;overflow-wrap:anywhere;text-transform:none;user-select:text"></pre>
      </details>
      <div class="imp-edit" hidden>
        <div class="imp-line">
          <select aria-label="${ui('Categoria del suono', 'Sound category')}" title="${ui('Cambia la categoria in tutti i progetti', 'Change category in all projects')}"></select>
          <button class="imp-play">${ui('▶ Prova', '▶ Preview')}</button>
        </div>
        <label class="imp-line imp-tune" hidden title="${ui('Nota del campione originale. Cambia come seguirà la melodia nei prossimi utilizzi.', 'Original sample pitch. Changes how the sample follows melodies in future uses.')}">
          ${ui('Nota di base', 'Root note')}
          <select class="imp-note" aria-label="${ui('Nota di base del campione', 'Sample root note')}"></select>
        </label>
        <button class="imp-copy" title="${ui('Applica il timbro della categoria a una nuova copia. Il suono di partenza resta disponibile.', 'Apply the category tone to a new copy. Keep the original sound available.')}">${ui('Adatta una copia', 'Adapt a copy')}</button>
      </div>
    </div>`;
  const list = document.createElement('div');
  panel.replaceChildren(box, list);
  const el = selector => box.querySelector(selector);
  const label = el('.imp-name'), file = el('input[type=file]'), choose = el('.imp-pick'), source = el('.imp-source');
  const edit = el('.imp-edit'), category = el('.imp-edit select'), status = el('.imp-status');
  const design = el('.imp-design'), recipe = el('.imp-design pre');
  const result = el('.imp-result'), close = el('.imp-close'), copy = el('.imp-copy');
  for (const value of Object.keys(CATEGORIES)) category.add(new Option(categoryLabel(value), value));
  const tuning = el('.imp-tune'), pitch = el('.imp-note');
  // Populate only for a melodic upload. The catalog itself can have thousands
  // of entries, but only one native note chooser is needed.
  function showPitch(row) {
    tuning.hidden = !api.tuneSound || !melodicCategory(row.category);
    if (tuning.hidden) return;
    if (!pitch.options.length) {
      pitch.add(new Option('Auto','auto'));
      pitch.add(new Option(ui('Senza trasposizione', 'No transposition'),'fixed'));
      for (let octave = -1; octave <= 9; octave++) {
        const group = document.createElement('optgroup');
        group.label = ui('Ottava ', 'Octave ') + octave;
        const start = (octave + 1) * 12;
        for (let n=start; n<Math.min(128,start+12); n++) {
          group.append(new Option(ui(nomeNota(n)+' · '+noteName(n), noteName(n)),String(n)));
        }
        pitch.append(group);
      }
    }
    const estimate = Object.hasOwn(row,'detected_midi') ? row.detected_midi : row.root_midi;
    const cents = Math.round((estimate-Math.round(estimate))*100);
    const hint = row.pitch_hint === 'octave' ? ui(' · ottava dal nome', ' · octave from name') : cents ? ' ' + (cents>0 ? '+' : '') + cents + ' cent' : '';
    pitch.options[0].textContent = row.pitch_hint === 'conflict' ? ui('Auto · verifica la nota', 'Auto · check pitch')
      : 'Auto · ' + (estimate == null ? ui('incerta', 'uncertain') : nomeNota(Math.round(estimate)) + hint);
    pitch.value = String(row.pitch_choice ?? 'auto');
    if (pitch.value === 'auto' && row.pitch_hint === 'conflict') {
      status.textContent = ui('Nome e audio indicano note diverse. Scegli la nota per trasporre.', 'The name and audio suggest different notes. Choose the root note for transposition.');
    }
  }
  const dots = importDots(el('canvas'));
  let current = null, busy = false, disposed = false;

  function lock(value) {
    busy = label.disabled = value;
    for (const control of box.querySelectorAll('button,select')) control.disabled = value;
    choose.textContent = ui('↑ Carica', '↑ Upload');
    el('.imp-detail').textContent = api.canImport() ? ui('Audio fino a 60 s · 24 MB · solo locale', 'Audio up to 60 s · 24 MB · local only')
      : ui('Al primo clic scegli la cartella Roccia MCP.', 'First choose the Roccia MCP folder.');
    choose.title = api.canImport() ? ui('Conferma l’origine indicata e scegli un file audio', 'Confirm the source and choose an audio file') : ui('Scegli la cartella Roccia MCP per scrivere i tuoi suoni', 'Choose the Roccia MCP folder to save sounds');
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
    const rate = ((row.sample_rate || 48000)/1000).toLocaleString(ui('it-IT', 'en-US'));
    status.textContent = 'WAV 24 bit · ' + rate + ' kHz · ' + row.duration_s.toFixed(2).replace('.', ui(',', '.')) + ' s' + note;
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
      status.textContent = error.message || ui('Impossibile salvare il suono.', 'Cannot save sound.');
    } finally {
      if (!disposed) redraw?.();
    }
  }
  lock(false);
  choose.onclick = () => {
    if (api.canImport()) file.click();
    else run(ui('Scegli Roccia MCP', 'Choose Roccia MCP'), async () => { await api.prepareImport(); });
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
