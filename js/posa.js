// Pick a timbre in the library, then borrow a phrase from the arrangement.
// The transport can hear this disposable model. History, save and the project
// still see the original until the player accepts the phrase.
import { onProjectChange } from './store.js';
import { proposePhrase } from './frase.js';
import { projectScore } from './spartito.js';
import { buildModel } from './model.js';
import { scopedSound } from './affinita.js';
import { sectionAt, selRows } from './vista-geo.js';

export function beginPlacement(store, sound, onClose = () => {}) {
  const { audio, actions } = store.services;
  const { model, project, version, view } = store.state;
  const name = sound.displayName || sound.name || sound.ref.split('/').pop();
  let comparing = false, proposal = null, closed = false, token = 0, borrowed = null, pending = false;
  let scoreRequest;
  const off = [];
  const current = () => !closed && model === store.state.model && project?.p === store.state.project?.p &&
    version === store.state.version && view === store.state.view;
  const bar = document.createElement('div');
  bar.className = 'posa';
  const info = document.createElement('div');
  info.setAttribute('role','status');
  const label = document.createElement('strong');
  label.textContent = name;
  label.title = name;
  const detail = document.createElement('span');
  info.append(label, detail);
  bar.append(info);
  function button(text, fn, shortcut) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    if (shortcut) {
      const key = document.createElement('kbd');
      key.textContent = ' · ' + shortcut;
      b.append(key);
      b.setAttribute('aria-keyshortcuts', shortcut === 'Esc' ? 'Escape' : shortcut);
    }
    b.onclick = fn;
    bar.append(b);
    return b;
  }
  const compare = button('Senza', () => {
    if (!current() || !proposal || pending) return;
    comparing = !comparing;
    audio.setLive(proposal.id, comparing ? { gain_db: -120 } : null);
    render();
  });
  compare.title = 'Confronta il brano con e senza la nuova riga';
  function resetCompare() {
    if (comparing) audio.setLive(proposal.id, null);
    comparing = false;
  }
  const again = button('Riascolta', () => {
    if (proposal) audio.play(proposal.start * model.barS);
  });
  again.className = 'riascolta';
  const density = button('Solo accenti', () => {
    if (!current() || !proposal || pending || comparing) return;
    return trySound(proposal.target, proposal.measure, !proposal.accents);
  });
  const accept = button('Aggiungi', keep, 'Tab');
  accept.className = 'pieno';
  button('Annulla', () => close(), 'Esc');
  const footer = document.getElementById('basso');
  footer.prepend(bar);
  footer.classList.add('in-posa');

  function render() {
    compare.hidden = again.hidden = accept.hidden = !proposal || pending;
    compare.textContent = comparing ? 'Con' : 'Senza';
    compare.setAttribute('aria-pressed', String(comparing));
    density.hidden = pending || !proposal?.canThin;
    density.disabled = comparing;
    density.textContent = proposal?.accents ? 'Tutte le note' : 'Solo accenti';
    density.title = proposal?.accents ? 'Riprendi la frase completa' : 'Tieni solo l’attacco più forte di ogni battito';
    accept.disabled = comparing;
    detail.title = '';
    if (pending) detail.textContent = 'Preparo il suono…';
    else if (!proposal) detail.textContent = 'Tocca una riga per sceglierne la frase';
    else {
      const { source, count, from, to } = proposal;
      const section = sectionAt(model, from)?.name || 'Battuta ' + from;
      const origin = proposal.score ? source + ' · ' + proposal.score
        : source === proposal.target ? source : 'frase da ' + source;
      const status = comparing ? 'Originale' : proposal.accents ? 'Accenti' : 'Nuova riga';
      detail.textContent = status + ' · ' + section + ' · ' + origin + ' · ' +
        (count === 1 ? '1 nota' : count + ' note');
      detail.title = 'Battute ' + from + '–' + (to-1) + '. ' + (source !== proposal.target
        ? 'Nessuna nota scritta su ' + proposal.target + '. Uso ' + source + '. ' : '') +
        (proposal.score ? 'Partitura del progetto · compose/notes.mid. ' : '') +
        'Tocca un altro punto per cambiare frase.';
    }
  }

  function close(keep = false) {
    if (closed) return;
    closed = true;
    token++;
    for (const unsub of off) unsub();
    resetCompare();
    bar.remove();
    onClose();
    footer.classList.remove('in-posa');
    if (!borrowed) return;
    const same = model === store.state.model && project?.p === store.state.project?.p;
    if (same && !keep && !borrowed.playing) {
      audio.stop();
      audio.seek(borrowed.position);
    }
    if (!keep && same) audio.update(model);
    if (same && borrowed.loop && !store.state.loop) audio.setLoop(borrowed.loop);
    if (same && !keep && borrowed.passage && store.state.playing &&
        store.state.selection === borrowed.passage && store.services.ascolta?.active) {
      store.services.ascolta.start(true);
    }
  }

  function keep() {
    if (!current() || !proposal || pending || comparing) return;
    const { id, arr } = proposal;
    close(true);
    if (actions.apply('Aggiungi ' + name, () => arr)) {
      store.services.ascolta?.stop();
      actions.select({ tracks:[id], scope:'riga' });
      actions.toast('Nuova riga · ' + id + ' · ⌘Z per annullare', 'ok');
    } else audio.update(store.state.model);
  }

  async function trySound(trackId, measure, accents = false) {
    if (!current()) return;
    const serial = ++token;
    pending = true;
    render();
    try {
      // Only a stem needs a companion score. Share one read for all
      // targets of this trial. Re-entering from the library rereads edits.
      const stem = model.byId.get(trackId)?.kind === 'stem';
      const [clip, score] = await Promise.all([
        audio.sample(sound.ref, project?.p),
        stem ? (scoreRequest ??= projectScore(store.services.api, project?.p, model)) : null,
      ]);
      if (!current() || serial !== token) return;
      if (!clip) throw new Error('Campione non disponibile.');
      const durationOf = track => audio.sampleCached?.(track.ref,project?.p)?.duration ||
        store.services.api?.soundInfo?.(track.ref)?.duration_s;
      const p = proposePhrase(model, sound, trackId, measure, { clip, accents, score, durationOf });
      pending = false;
      if (p.error) {
        // A failed target must not leave the previous phrase ready for Tab.
        if (proposal) {
          resetCompare();
          audio.update(model);
          proposal = null;
        }
        render();
        return actions.toast(p.error);
      }
      const draft = buildModel(p.arr, model);
      const notes = draft.byId.get(p.id)?.events;
      if (!notes?.length) throw new Error('Nessuna nota in questa sezione.');
      resetCompare();
      const pos = audio.position() ?? 0;
      const state = store.state;
      const listen = store.services.ascolta;
      borrowed ??= { playing: state.playing, position: pos,
        loop: state.passaggio ? listen?.previous?.loop : state.loop };
      // The new row is audible even when the player was listening in Solo.
      // Keep that temporary identity out of the saved arrangement.
      if (state.loop && (state.loop[0] > p.from || state.loop[1] < p.to)) {
        // Borrow only the time range. Keep the listener's selected
        // instruments and never turn a temporary passage into a user loop.
        if (state.passaggio && listen?.start(false)) borrowed.passage = state.selection;
        if (state.loop && (state.loop[0] > p.from || state.loop[1] < p.to)) audio.setLoop(null);
      }
      const parent = state.solo.find(id => !state.mute.includes(id));
      audio.update(draft, parent ? new Map([[p.id, parent]]) : null, true);
      const chosen = Math.max(p.from, Math.floor(measure));
      const first = notes.find(n => n.t >= chosen * model.barS) || notes[0];
      p.start = Math.max(p.from, Math.floor((first.t + .001) / model.barS));
      p.target = trackId;
      p.measure = measure;
      p.notes = notes;
      proposal = p;
      render();
      // Keep a running clock inside this phrase. Outside it, start near the
      // indicated bar, falling back to the first note if the tail is empty.
      const start = pos / model.barS;
      if (state.playing && start >= p.from && start < p.to && notes.some(n => n.t >= pos)) return;
      await audio.play(p.start * model.barS);
    } catch (e) {
      if (!current() || serial !== token) return;
      close();
      actions.toast('Prova interrotta · ' + e.message, 'errore');
    }
  }

  function key(e) {
    if (closed) return false;
    if (e.key === 'Escape' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z')) {
      close();
      return true;
    }
    // Never delete the selection that was open before placing a sound.
    if (['Backspace','Delete','Enter'].includes(e.key)) return true;
    if (e.key === 'Tab' && !e.shiftKey && proposal && !pending && !comparing) {
      if (!e.repeat) keep();
      return true;
    }
    return false;
  }

  off.push(onProjectChange(store, () => close()));
  for (const k of ['model','version','view','voiceRec']) off.push(store.on(k, () => close()));
  render();
  return { close, key, trySound, get state() { return closed ? null : { sound, proposal, comparing }; } };
}

// A section is selected only on the ruler. No audio or history mutation
// until pointer-up. Returning towards the anchor shrinks the orange range.
export function beginRange(store,trial,onClose=()=>{}) {
  const {actions}=store.services;
  const {model}=store.state;
  const footer=document.getElementById('basso');
  const bar=document.createElement('div');
  bar.className='posa';
  const info=document.createElement('div');
  const label=document.createElement('strong');
  label.textContent=trial.id+' · '+trial.name;
  const hint=document.createElement('span');
  const cancel=document.createElement('button');
  cancel.textContent='×';
  cancel.title='Annulla · Esc';
  cancel.onclick=close;
  info.append(label,hint);
  bar.append(info,cancel);
  footer.prepend(bar);
  footer.classList.add('in-posa');
  document.body?.classList.add('scelta-battute');
  let closed=false;
  const off=[onProjectChange(store,close),...['model','version','view','voiceRec'].map(k=>store.on(k,close))];
  function close() {
    if (closed) return;
    closed=true;
    for (const unsubscribe of off) unsubscribe();
    bar.remove();
    footer.classList.remove('in-posa');
    document.body?.classList.remove('scelta-battute');
    onClose();
  }
  function mark(anchor,end) {
    range.bars=anchor==null ? null : [Math.min(anchor,end),Math.max(anchor,end)+1];
    hint.textContent=range.bars ? 'Battute '+range.bars[0]+' – '+(range.bars[1]-1) : 'Trascina sulle battute in alto';
  }
  function finish() {
    if (closed || store.state.model!==model || !range.bars) return;
    const result=scopedSound(model,trial,range.bars);
    if (!result) {
      mark(null);
      return actions.toast('Nessuna nota in queste battute. Scegli un altro intervallo.');
    }
    const layers=result.id===trial.id ? null : new Map([[result.id,trial.id]]);
    close();
    if (actions.apply(trial.name+' · '+hint.textContent,()=>result.arr,{layers})!==null) {
      actions.select(selRows([result.id]));
      if (trial.draftOnly) actions.toast('Solo bozze · sostituisci il campione prima di pubblicare.');
    }
  }
  const range={id:trial.id,mark,finish};
  mark(null);
  return {close,state:{range},key(e){
    if (e.key==='Escape' || (e.metaKey || e.ctrlKey) && e.key.toLowerCase()==='z') close();
    return !(e.metaKey || e.ctrlKey) || e.key.toLowerCase()==='z';
  }};
}
