// The empty rows belong to the editing session. Only a kept take changes the arrangement.
import { isVoice } from './vista-geo.js';
import { chooseInput, describeInput } from './ingressi.js';

// MCP only renders stem + parts on the track. The other recordings live in
// arrangement.meta (outside meta.studio, which is rewritten on each save).
// Key by track id AND check the active file: a deleted row can reuse an id.
export function voiceTakes(arr, id) {
  const track = arr?.tracks?.find(t => t.id === id);
  if (!track?.stem || !isVoice({ kind: 'stem', bus: track.bus })) return [];
  const saved = arr.meta?.voice_takes?.[id];
  const active = { stem: track.stem, parts: track.parts || [] };
  if (!Array.isArray(saved) || !saved.some(t => t?.stem === track.stem)) return [active];
  // Capture timing changes made since the last take switch.
  return saved.map(t => t?.stem === track.stem ? active : t);
}

export function setVoiceTake(arr, id, index, added = null) {
  const takes = voiceTakes(arr, id);
  if (!takes.length) throw new Error('Linea vocale non disponibile.');
  if (added) {
    if (takes.some(t => t?.stem === added.stem)) throw new Error('Registrazione già presente.');
    index = takes.push(added) - 1;
  }
  const take = takes[index];
  if (!take?.stem || !Array.isArray(take.parts) || take.parts.some(p =>
    !(p?.from >= 0 && p.from < p.to && p.to <= arr.bars))) {
    throw new Error('Take non compatibile con la durata del brano.');
  }
  const meta = arr.meta && typeof arr.meta === 'object' && !Array.isArray(arr.meta)
    ? arr.meta : arr.meta == null ? {} : { valore: arr.meta };
  const nextMeta = { ...meta, voice_takes: { ...meta.voice_takes, [id]: takes } };
  // EQ belongs to the lane. Keep its controls editable across take switches.
  const shape = meta.roccia_vertices?.[id];
  if (shape && shape.ref === arr.tracks.find(t => t.id === id)?.stem) {
    nextMeta.roccia_vertices = { ...meta.roccia_vertices, [id]: { ...shape, ref: take.stem } };
  }
  return { ...arr, meta: nextMeta,
    tracks: arr.tracks.map(t => t.id === id ? { ...t, stem: take.stem, parts: take.parts } : t) };
}

export function availableSlots(model) {
  if (!model) return [];
  const voices = model.tracks.filter(isVoice);
  if (voices.length >= 2) return [];
  return voices.length ? [voices[0].id === 'voce-2' ? 1 : 2] : [1, 2];
}

export function voiceBar(model, bar) {
  const end = Math.min(model.bars, Math.ceil(model.end?.bar || model.bars));
  return Math.max(0, Math.min(end - 1, Math.floor(bar || 0)));
}

export function prepareVoice({ model, selection, voiceDrafts }, seconds) {
  const slot = availableSlots(model).find(n => !voiceDrafts.some(d => d.slot === n));
  if (!slot) return null;
  const selectedVoice = selection?.tracks?.some(id => model.byId.has(id) && isVoice(model.byId.get(id)));
  const start = selection?.scope !== 'riga' || selectedVoice ? selection?.bars?.[0] ?? selection?.cell?.bar : null;
  return { slot, from: voiceBar(model, start ?? seconds / model.barS) };
}

// Capture the pointer on the take itself. Destructive drops require an
// actual drag and a release inside the bin, even for the last take.
function bindTake(handle, row, target, targetRow, ready, move, remove, select) {
  let down, timer, dragged = false;
  const tray = document.createElement('div');
  tray.className = 'take-tray';
  tray.hidden = true;
  tray.innerHTML = '<span class="take-delete"><svg aria-hidden="true" width="17" height="17" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M1 4h14M6 4V2h4v2M3.5 4l.7 10h7.6l.7-10M6.5 6v6M9.5 6v6"/></svg> Rimuovi</span>';
  const bin = tray.querySelector('.take-delete');
  const other = document.createElement('span');
  if (move && !target) {
    other.textContent = 'Altra linea';
    tray.appendChild(other);
  }
  row.appendChild(tray);
  function reveal() {
    if (!down || !ready()) return;
    tray.hidden = false;
    handle.classList.add('dragging');
  }
  function aim(e) {
    if (!down || e.pointerId !== down.id) return;
    if (!dragged && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) return;
    dragged = true;
    reveal();
    const el = document.elementFromPoint(e.clientX,e.clientY);
    const trash = bin===el || bin.contains?.(el);
    const transfer = !!move && (other===el || other.contains?.(el) || (!!target && !!el &&
      e.clientY >= target.y - target.h/2 - (target.labelH || 0) &&
      e.clientY < target.y + target.h/2 && (el.id === 'tela' || targetRow.contains?.(el))));
    bin.classList.toggle('over',trash);
    other.classList.toggle('over',transfer);
    targetRow?.classList.toggle('take-target',transfer);
    return trash ? remove : transfer ? move : null;
  }
  function finish(e) {
    if (!down || e.pointerId !== down.id) return;
    const action = e.type === 'pointerup' && aim(e);
    clearTimeout(timer);
    down = null;
    tray.hidden = true;
    handle.classList.remove('dragging');
    targetRow?.classList.remove('take-target');
    bin.classList.remove('over');
    other.classList.remove('over');
    if (action && ready()) action();
  }
  handle.addEventListener('pointerdown', e => {
    if (down || e.button !== 0 || e.isPrimary === false || !ready()) return;
    dragged = false;
    down = { id:e.pointerId, x:e.clientX, y:e.clientY };
    handle.setPointerCapture(e.pointerId);
    timer = setTimeout(reveal,220);
  });
  handle.addEventListener('pointermove', aim);
  for (const type of ['pointerup','pointercancel','lostpointercapture']) handle.addEventListener(type,finish);
  handle.addEventListener('click', e => {
    if (ready() && (!dragged || !e.detail)) select();
  });
  handle.addEventListener('keydown', e => {
    if (!ready()) return;
    if (e.key === 'Escape' && down) {
      dragged = true;
      finish({pointerId:down.id});
    } else if (e.key === 'Delete' || e.key === 'Backspace') remove();
    else if (move && e.altKey && ['ArrowDown','ArrowUp'].includes(e.key)) move();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
}

// The canvas publishes its actual row geometry on layout changes only.
export function initVoiceRows(store, actions) {
  const inputs = store.services.voiceInputs = new Map();
  const root = document.createElement('div');
  root.className = 'vocal-actions';
  document.body.appendChild(root);
  store.on('voiceRows', rows => {
    const restoreFocus = document.activeElement?.dataset?.takeId;
    root.innerHTML = '';
    const elements = rows.map(() => document.createElement('div'));
    for (const [i, { slot, x, y, h, trackId, labelH, sideGrip, inlineTake }] of rows.entries()) {
      const row = elements[i];
      row.className = 'voice-row';
      row.setAttribute('role', 'group');
      row.setAttribute('aria-label', 'Voce ' + slot);
      row.style.top = y + 'px';
      row.style.width = (x - (sideGrip ? 46 : 4)) + 'px';
      row.style.height = h + 'px';
      function button(cls, text, label, action) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = cls;
        b.textContent = text;
        b.title = label;
        b.setAttribute('aria-label', label);
        b.addEventListener('keydown', e => { if (e.key === ' ') e.stopPropagation(); });
        if (action) b.addEventListener('click', () => action(slot));
        row.appendChild(b);
        return b;
      }
      function inputButton() {
        const input = button('voice-input', 'IN', 'Ingresso', () => chooseInput(input, slot, inputs));
        describeInput(input, slot, inputs.get(slot));
      }
      if (trackId) {
        const model = store.state.model;
        const track = model.byId.get(trackId);
        const takes = voiceTakes(model.arr, trackId);
        row.classList.add('voice-takes', 'take-edit');
        if (inlineTake) row.classList.add('inline-take');
        const compact = sideGrip || h < 46 || x < 112;
        if (compact) row.classList.add('compact');
        const choice = document.createElement('select');
        choice.dataset.takeId = trackId;
        choice.title = 'Voce ' + slot + ' · scegli take · ' + trackId;
        choice.setAttribute('aria-label', choice.title);
        const active = takes.findIndex(t => t?.stem === track.ref);
        takes.forEach((take, i) => {
          const option = document.createElement('option');
          const prefix = labelH ? (takes.length > 9 ? 'T' : 'Take ') : compact ? 'V' + slot + '·T' : 'Voce ' + slot + ' · T';
          option.textContent = prefix + (i + 1) + (labelH && takes.length > 1 ? '/' + takes.length : '');
          option.selected = i === active;
          option.title = take?.stem || '';
          choice.appendChild(option);
        });
        choice.disabled = takes.length < 2;
        const ready = () => store.state.model === model && !store.state.voiceRec && active >= 0;
        choice.onchange = () => {
          if (!ready() || !actions.chooseVoiceTake(trackId, choice.selectedIndex)) choice.selectedIndex = active;
        };
        const other = rows.findIndex(r => r.slot === (slot === 1 ? 2 : 1));
        const name = 'Take ' + (active + 1);
        const handle = button('take-handle', labelH ? name : 'V' + slot + ' · T' + (active+1),
          name + ' · trascina sul cestino o sull’altra linea · Canc rimuove · Alt + freccia sposta');
        handle.dataset.takeId = trackId;
        if (takes.length > 1) row.classList.add('multiple');
        choice.hidden = takes.length < 2;
        row.appendChild(choice);
        bindTake(handle,row,rows[other],elements[other],ready,
          slot <= 2 && rows.length <= 2 ? () => actions.moveVoiceTake(trackId,active) : null,
          () => actions.deleteVoiceTake(trackId,active),
          () => actions.select({scope:'riga',tracks:[trackId]}));
        const from = track.parts?.[0]?.from ?? 0;
        button('voice-start', '● +',
          'Registra un’altra take · ' + trackId + ' · da battuta ' + from + ' · conserva le precedenti',
          () => actions.voice(slot, trackId));
        inputButton();
      } else {
        button('voice-start', '● REC', 'Registra voce ' + slot, actions.voice);
        inputButton();
        button('voice-drop', '×', 'Rimuovi linea vuota ' + slot, actions.removeVoiceDraft);
      }
      root.appendChild(row);
      if (trackId && restoreFocus === trackId) row.firstElementChild.focus({ preventScroll: true });
    }
  });
  store.on('model', model => {
    if (store.state.voiceRec || !store.state.voiceDrafts.length) return;
    const free = availableSlots(model);
    const drafts = store.state.voiceDrafts.filter(d => free.includes(d.slot));
    if (drafts.length !== store.state.voiceDrafts.length) store.set({ voiceDrafts: drafts });
  });
}
