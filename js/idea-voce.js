import { t as txt } from './lingua.js';
// Record a reference only. The project and WAV are written on Salva, never on opening the microphone.
import { createIdeaRecorder, encodeIdea, HOP } from './idea-rec.js';
import { drawLevel, drawVoice } from './idea-disegno.js';
import { ideaTitle, clock, visibleSpan, MAX_SECONDS, chatRequest } from './idea-testo.js';

let page = null;

export function openIdea(store, { p = null, title = '' } = {}) {
  if (page?.open) return page;
  const { api, audio, actions } = store.services;
  if (api?.demo) { actions.toast(txt('Nella demo il microfono resta spento.', 'The microphone is off in the demo.')); return null; }
  if (!api?.saveIdea) { actions.toast(txt('Apri prima la cartella Roccia MCP.', 'Open the Roccia MCP folder first.')); return null; }
  if (store.state.voiceRec) { actions.toast(txt('Ferma la registrazione prima di cominciare un’idea.', 'Stop recording before starting a new idea.')); return null; }
  audio?.stop?.();
  const recorder = createIdeaRecorder(audio);
  const dialog = page = document.createElement('dialog');
  dialog.className = 'idea-voce';
  dialog.setAttribute('aria-labelledby', 'iv-titolo');
  dialog.innerHTML = `
    <header><div><small>${txt('Idea a voce', 'Voice idea')}</small><h2 id="iv-titolo"></h2></div>
      <button type="button" class="iv-chiudi" aria-label="${txt('Chiudi', 'Close')}">×</button></header>
    <main>
      <div class="iv-invito"><strong></strong><p></p></div>
      <canvas class="iv-onda" aria-hidden="true"></canvas>
      <div class="iv-registra">
        <span class="iv-tasto"><canvas aria-hidden="true"></canvas><button type="button" class="iv-rec"><i></i></button></span>
        <time role="timer" aria-live="off">0:00</time>
        <div class="iv-scelta" hidden><button type="button" class="pieno">${txt('Salva', 'Save')}</button><button type="button">${txt('Rifai', 'Record again')}</button></div>
      </div>
    </main>
    <p class="iv-dice" role="status"></p>`;
  document.body.append(dialog);
  const find = (q) => dialog.querySelector(q);
  const ui = {
    title: find('h2'), question: find('strong'), hint: find('.iv-invito p'), wave: find('.iv-onda'),
    ring: find('.iv-tasto canvas'), rec: find('.iv-rec'), time: find('time'), says: find('.iv-dice'),
    choices: find('.iv-scelta'), close: find('.iv-chiudi'),
  };
  title ||= p?.split('/').pop() || ideaTitle(store.state.projects);
  ui.title.textContent = title;
  let take = null;
  let phase, raf, asking;
  let drawn = 0, level = 0, heard = 0;
  const unsaved = () => recorder.active || !!take;

  function say(text = '', wrong = false) {
    if (ui.says.textContent !== text) ui.says.textContent = text;
    ui.says.classList.toggle('errore', wrong);
  }

  function show(next, message = '', wrong = false) {
    clearTimeout(asking);
    phase = dialog.dataset.fase = next;
    const review = phase === 'presa' || phase === 'salvo';
    ui.close.disabled = phase === 'salvo';
    ui.choices.hidden = !review;
    ui.choices.inert = phase === 'salvo';
    ui.rec.parentElement.hidden = review;
    ui.rec.setAttribute('aria-label', phase === 'pronto' ? txt('Registra l’idea', 'Record your idea') : txt('Ferma la registrazione', 'Stop recording'));
    ui.time.textContent = clock(review ? take.seconds : 0);
    ui.question.textContent = review ? txt('Vuoi salvare l’idea?', 'Save this idea?') : phase === 'registro' ? txt('Sto registrando', 'Recording') : txt('Registra l’idea', 'Record your idea');
    ui.hint.textContent = review ? '' : phase === 'registro' ? txt('Premi ancora per fermare.', 'Press again to stop.') : txt('Parla, canticchia o fai il ritmo con la voce.', 'Talk, hum a melody or beatbox.');
    say(message, wrong);
    if (!review) ui.rec.focus({ preventScroll: true });
    invalidate();
  }

  // A refused or interrupted retake must not destroy the previous recording.
  function back(error) {
    show(take ? 'presa' : 'pronto', error, !!error);
  }

  async function record() {
    if (phase !== 'pronto' && phase !== 'presa') return;
    show('attesa');
    asking = setTimeout(() => say(txt('Consenti il microfono nel browser per cominciare.', 'Allow microphone access in your browser to start.')), 500);
    try {
      await recorder.start({
        input: store.services.voiceInputs?.get(1),
        onPhase: () => { heard = 0; show('registro'); },
        onEnd: ({ error, unplugged }) => {
          if (error) back(error.message);
          else finish(unplugged ? txt('Microfono scollegato. Ho tenuto quello che avevi già registrato.', 'Microphone disconnected. Your recording so far is still here.') :
            txt('Hai raggiunto il limite di cinque minuti.', 'You’ve reached the five-minute limit.'));
        },
      });
    } catch (error) { back(error.message); }
  }

  async function finish(message = '') {
    if (phase === 'attesa') { recorder.cancel(); back(); return; }
    if (phase !== 'registro') return;
    phase = 'stop';
    const result = await recorder.stop();
    if (phase === 'chiuso') return;
    if (!result) return back(txt('Registrazione troppo breve. Riprova.', 'Recording too short. Try again.'));
    take = result;
    show('presa', message || (take.max < .004 ? txt('Non si sente nulla. Controlla il microfono.', 'No sound detected. Check your microphone.') :
      take.max < .03 ? txt('Il volume è molto basso.', 'The recording is very quiet.') :
      take.clipped ? txt('Il volume era troppo alto in alcuni punti.', 'Some parts were too loud.') :
      take.gaps ? txt('Possibile interruzione del microfono.', 'The microphone signal may have dropped out.') : ''));
  }

  async function save() {
    if (!take || phase !== 'presa') return;
    show('salvo', txt('Salvo la registrazione…', 'Saving recording…'));
    let saved;
    try {
      take.wav ||= await encodeIdea(take.samples, take.rate);
      if (!p) {
        title = ideaTitle((await api.listProjects()).progetti);
        const project = await api.newProject({ nome: title, inizio: 'claude' });
        // Keep this path on upload failure. Retrying must not create another project.
        p = project.p;
        ui.title.textContent = title = project.progetto?.title || title;
      }
      saved = await api.saveIdea(p, take.wav, null);
    } catch (error) {
      back(txt(`Salvataggio non riuscito. ${error.message} La registrazione è ancora qui.`,
        `Could not save. ${error.message} Your recording is still here.`));
      return;
    }
    take = null;
    try {
      if (store.state.project?.p !== p) await actions.openProject(p);
    } catch (error) { actions.toast(error.message, 'errore'); }
    // Empty projects display the confirmation on their canvas, including on the next visit.
    const project = store.state.project;
    if (project?.p === p && !store.state.model && !project.live && !project.versioni?.length) {
      store.services.savedIdea = { project, n: saved.n };
      store.emit('ideas', p);
      return close();
    }
    phase = dialog.dataset.fase = 'salvata';
    ui.close.disabled = false;
    ui.question.textContent = txt('Idea salvata', 'Idea saved');
    ui.hint.textContent = chatRequest({ p, title, n: saved.n, existing: project?.p === p });
    ui.wave.hidden = find('.iv-registra').hidden = true;
    say();
    ui.close.focus();
  }

  // No animation loop on a stationary recording or an idle microphone.
  function invalidate() {
    if (phase !== 'chiuso' && raf == null) raf = requestAnimationFrame(frame);
  }

  function frame(now) {
    raf = null;
    if (recorder.recording) {
      invalidate();
      if (now - drawn < 30) return;
      drawn = now;
      const { head, seconds, peaks } = recorder;
      const recent = peaks.subarray(Math.max(0, head - 5), head);
      level = Math.max(Math.sqrt(Math.max(0, ...recent)), level * .82);
      drawLevel(ui.ring, level);
      const text = clock(seconds);
      if (ui.time.textContent !== text) ui.time.textContent = text;
      if (phase === 'registro' && seconds > 2.5) {
        const max = Math.max(0, ...peaks.subarray(Math.max(0, head - 125), head));
        heard = max < .012 ? heard + 1 : 0;
        const left = Math.max(0, Math.ceil(MAX_SECONDS - seconds));
        say(seconds > MAX_SECONDS - 30 ? txt(`Ancora ${left} s.`, `${left} s left.`) :
          max >= .999 ? txt('Troppo forte. Allontanati un poco dal microfono.', 'Too loud. Move slightly away from the microphone.') :
          heard > 20 ? txt('Ti sento poco. Avvicinati al microfono.', 'Too quiet. Move closer to the microphone.') : '');
      }
      drawVoice(ui.wave, { peaks, head, hop: HOP, span: visibleSpan(seconds), at: seconds });
      return;
    }
    level = 0;
    drawLevel(ui.ring, 0);
    const shown = phase === 'presa' || phase === 'salvo' ? take : null;
    drawVoice(ui.wave, { peaks: shown?.peaks, head: shown?.head, hop: HOP, span: shown?.seconds || visibleSpan(0) });
  }

  function ask() {
    if (phase === 'salvo' || phase === 'stop') return;
    if (recorder.active) return void finish();
    if (!take || window.confirm(txt('Scartare la registrazione e chiudere?', 'Discard the recording and close?'))) close();
  }

  function close() {
    phase = 'chiuso';
    clearTimeout(asking);
    if (raf != null) cancelAnimationFrame(raf);
    recorder.cancel();
    observer?.disconnect();
    dialog.close();
    dialog.remove();
    page = null;
    delete store.services.ideaUnsaved;
    delete store.services.ideaOpen;
  }

  ui.rec.onclick = () => recorder.active ? finish() : record();
  ui.choices.firstElementChild.onclick = save;
  ui.choices.lastElementChild.onclick = record;
  ui.close.onclick = ask;
  dialog.oncancel = (e) => { e.preventDefault(); ask(); };
  // Chrome can force-close on a second Escape even while writing.
  dialog.onclose = () => {
    if (dialog.open || phase === 'chiuso') return;
    if (phase === 'salvo' || unsaved()) dialog.showModal();
    else close();
  };
  const observer = globalThis.ResizeObserver && new ResizeObserver(invalidate);
  observer?.observe(ui.wave);
  store.services.ideaUnsaved = unsaved;
  store.services.ideaOpen = true;
  dialog.showModal();
  show('pronto');
  return dialog;
}
