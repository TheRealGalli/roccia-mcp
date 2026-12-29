import { t as ui } from './lingua.js';
// The empty rows belong to the editing session. Only a kept take changes the arrangement.
import { isVoice, printedVoice, voiceSlot, voiceGroups } from './vista-geo.js';
import { chooseInput, describeInput, interfacePair, listInputs, voiceLabel } from './ingressi.js';

export { voiceSlot, voiceGroups, voiceLabel };

// MCP only renders stem + parts on the track. The other recordings live in
// arrangement.meta (outside meta.studio, which is rewritten on each save).
// Key by track id AND check the active file: a deleted row can reuse an id.
export function voiceTakes(arr, id) {
  const track = arr?.tracks?.find(t => t.id === id);
  if (!track?.stem || !isVoice(track)) return [];
  const saved = arr.meta?.voice_takes?.[id];
  const active = { stem: track.stem, parts: track.parts || [] };
  if (!Array.isArray(saved) || !saved.some(t => t?.stem === track.stem)) return [active];
  // Capture timing changes made since the last take switch.
  return saved.map(t => t?.stem === track.stem ? active : t);
}

export function setVoiceTake(arr, id, index, added = null) {
  const takes = voiceTakes(arr, id);
  if (!takes.length) throw new Error(ui('Linea vocale non disponibile.', 'Vocal lane unavailable.'));
  if (added) {
    if (takes.some(t => t?.stem === added.stem)) throw new Error(ui('Registrazione già presente.', 'Recording already added.'));
    index = takes.push(added) - 1;
  }
  const take = takes[index];
  if (!take?.stem || !Array.isArray(take.parts) || take.parts.some(p =>
    !(p?.from >= 0 && p.from < p.to && p.to <= arr.bars))) {
    throw new Error(ui('Take non compatibile con la durata del brano.', 'This take does not fit the song length.'));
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
  const groups=voiceGroups(model);
  return [1,2].filter(slot=>!groups[slot-1].length);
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

const speakerIcon='<svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2 7h3l5-4v14l-5-4H2Z"/><path class="waves" d="M13 7q3 3 0 6M16 4q5 6 0 12"/><path class="cross" d="m13 8 5 5m0-5-5 5"/></svg>';
const binIcon='<svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="1.3"><path d="M1 4h14M6 4V2h4v2M3.5 4l.7 10h7.6l.7-10M6.5 6v6M9.5 6v6"/></svg>';

function bindVolume(button,ids,model,store,actions,ready) {
  const tracks=ids.map(id=>model.byId.get(id)).filter(Boolean);
  const gains=tracks.map(t=>t.gain_db || 0);
  let start,dragged=false;
  const clamp=d=>Math.max(-60-Math.min(...gains),Math.min(12-Math.max(...gains),d));
  function commit(delta) {
    if (!delta || !ready()) return;
    actions.apply('Volume · '+ids[0],arr=>{
      for (const t of arr.tracks) {
        const i=tracks.findIndex(row=>row.id===t.id);
        if (i>=0) t.gain_db=gains[i]+delta;
      }
      return arr;
    });
  }
  function finish(e) {
    if (!start || e.pointerId!==start.id) return;
    const {delta}=start;
    start=null;
    button.classList.remove('adjusting');
    if (!dragged) return;
    for (const t of tracks) store.services.audio?.setLive?.(t.id,null);
    if (e.type==='pointerup') commit(delta);
  }
  button.addEventListener('pointerdown',e=>{
    if (e.button!==0 || !ready() || start) return;
    dragged=false;
    start={id:e.pointerId,y:e.clientY,delta:0};
    button.setPointerCapture(e.pointerId);
  });
  button.addEventListener('pointermove',e=>{
    if (!start || e.pointerId!==start.id || !ready()) return;
    const dy=start.y-e.clientY;
    if (!dragged && Math.abs(dy)<4) return;
    dragged=true;
    start.delta=clamp(Math.round(dy/2)/2);
    button.dataset.level=(gains[0]+start.delta).toFixed(1)+' dB';
    button.classList.add('adjusting');
    tracks.forEach((t,i)=>store.services.audio?.setLive?.(t.id,{gain_db:gains[i]+start.delta}));
  });
  for (const event of ['pointerup','pointercancel','lostpointercapture']) button.addEventListener(event,finish);
  button.addEventListener('keydown',e=>{
    if (e.key!=='ArrowUp' && e.key!=='ArrowDown') return;
    e.stopPropagation();
    e.preventDefault();
    commit(clamp(e.key==='ArrowUp' ? .5 : -.5));
  });
  button.addEventListener('click',e=>{
    if ((!dragged || !e.detail) && ready()) actions.toggleMute(ids);
  });
}

// Capture the pointer on the take itself. Destructive drops require an
// actual drag and a release inside the bin, even for the last take.
function bindTake(handle, row, target, targetRow, ready, move, remove, select) {
  let down, timer, dragged = false;
  const tray = document.createElement('div');
  tray.className = 'take-tray';
  tray.hidden = true;
  tray.innerHTML = '<span class="take-delete">'+binIcon+ui(' Rimuovi', ' Remove')+'</span>';
  const bin = tray.querySelector('.take-delete');
  const other = document.createElement('span');
  if (move && !target) {
    other.textContent = ui('Altra linea', 'Other lane');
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
  const bins = store.services.voiceBins = new Map();
  let introduced = false;
  store.on('voiceDrafts', drafts => {
    if (introduced || !drafts?.length || store.services.api?.demo) return;
    introduced = true;
    store.emit('toast', { testo: 'Clic sulla riga per scegliere la partenza · ↓ prova il microfono · ● registra · Spazio ferma e tieni', tipo: 'info' });
  });
  // Only use labels already visible to the browser. Do not request permission
  // or open a stream on startup, and never replace a manual input choice.
  const media=globalThis.navigator?.mediaDevices;
  if (media?.enumerateDevices) listInputs(media).then(devices=>{
    const {input}=interfacePair(devices,[]);
    if (!input || store.services.voiceInputs!==inputs || store.state.voiceRec) return;
    for (const slot of [1,2]) if (!inputs.has(slot)) {
      const choice={id:input.deviceId,name:input.label,mode:'first'};
      inputs.set(slot,choice);
      const button=root.querySelector('.voice-input[data-slot="'+slot+'"]');
      if (button) describeInput(button,slot,choice);
    }
  }).catch(()=>{});
  const root = document.createElement('div');
  root.className = 'vocal-actions';
  document.body.appendChild(root);
  // Update just the icons so a mute change never interrupts a take drag.
  const switches = [];
  function syncMute() {
    const muted = new Set(store.state.mute);
    for (const { b, ids, slot } of switches) {
      const n = ids.filter(id => muted.has(id)).length;
      const all = n === ids.length;
      b.setAttribute('aria-pressed', all ? 'true' : n ? 'mixed' : 'false');
      b.title = (all ? ui('Riattiva', 'Unmute') : ui('Silenzia', 'Mute')) + ' · ' + voiceLabel(slot) + ui(' · Trascina ↕ per il volume', ' · Drag ↕ to adjust volume');
      b.setAttribute('aria-label', b.title);
    }
  }
  store.on('mute', syncMute);
  store.on('voiceRows', rows => {
    switches.length = 0;
    bins.clear();
    const restoreFocus = document.activeElement?.dataset?.takeId;
    root.innerHTML = '';
    const elements = rows.map(() => document.createElement('div'));
    for (const [i, { slot, x, y, h, trackId, labelH, sideGrip, inlineTake }] of rows.entries()) {
      const row = elements[i];
      row.className = 'voice-row';
      row.setAttribute('role', 'group');
      row.setAttribute('aria-label', voiceLabel(slot));
      if (slot===2) row.classList.add('doppie');
      row.style.top = y + 'px';
      const room = x - (sideGrip ? 46 : 4);
      row.style.width = room + 'px';
      const size = Math.min(30,(h-5)/2,(room-36)/2);
      row.style.setProperty?.('--square', Math.max(1, Math.floor(size)) + 'px');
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
        const input = button('voice-input', '↓', ui('Prova microfono', 'Test microphone'), () => {
          if (store.state.voiceRec) return;
          const before = store.state.model;
          const track = before?.byId.get(trackId);
          const align = track?.parts?.length && !printedVoice(track) && store.state.version !== 'live'
            ? async () => {
              const { openTakeAlignment } = await import('./take-edit.js');
              if (store.state.model === before) openTakeAlignment(store, trackId);
            } : null;
          chooseInput(input, slot, inputs, store.services, store.services.api?.demo ? null : () => {
            if (store.state.model !== before || store.state.voiceRec) return;
            if (trackId) actions.voice(slot, trackId);
            else if (store.state.voiceDrafts.some(d => d.slot === slot)) actions.voice(slot);
          }, align);
        });
        input.dataset.slot=String(slot);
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
        choice.title = voiceLabel(slot) + ui(' · scegli take · ', ' · choose take · ') + trackId;
        choice.setAttribute('aria-label', choice.title);
        const active = takes.findIndex(t => t?.stem === track.ref);
        takes.forEach((take, i) => {
          const option = document.createElement('option');
          const prefix = labelH ? (takes.length > 9 ? 'T' : 'Take ') : compact ? (slot===2?'D':'V')+'·T' : voiceLabel(slot) + ' · T';
          option.textContent = prefix + (i + 1) + (labelH && takes.length > 1 ? '/' + takes.length : '');
          option.selected = i === active;
          option.title = take?.stem || '';
          choice.appendChild(option);
        });
        // Additional AI stems stay independently editable in the same lane.
        const siblings=(rows[i].trackIds || []).filter(id=>id!==trackId);
        for (const id of siblings) {
          const option=document.createElement('option');
          option.textContent='↳ '+id;
          choice.appendChild(option);
        }
        const multiple = takes.length + siblings.length > 1;
        choice.disabled = !multiple;
        const ready = () => store.state.model === model && !store.state.voiceRec && active >= 0;
        choice.onchange = () => {
          const sibling=siblings[choice.selectedIndex-takes.length];
          if (ready() && sibling) return actions.select({scope:'riga',tracks:[sibling]});
          if (!ready() || !actions.chooseVoiceTake(trackId, choice.selectedIndex)) choice.selectedIndex = active;
        };
        const other = rows.findIndex(r => r.slot === (slot === 1 ? 2 : 1));
        const name = (siblings.length ? (rows[i].trackIds.indexOf(trackId)+1)+'·T' : 'Take ') + (active + 1);
        const caption = room-2*size>=51 ? name : 'T'+(active+1);
        const handle = button('take-handle', caption,
          trackId + ' · ' + name + ui(' · trascina sul cestino o sull’altra linea · Canc rimuove · Alt + freccia sposta', ' · drag to trash or the other lane · Del to remove · Alt + arrow to move'));
        handle.dataset.takeId = trackId;
        if (multiple) row.classList.add('multiple');
        choice.hidden = !multiple;
        row.appendChild(choice);
        bindTake(handle,row,rows[other],elements[other],ready,
          slot <= 2 && rows.length <= 2 ? () => actions.moveVoiceTake(trackId,active) : null,
          () => actions.deleteVoiceTake(trackId,active),
          () => actions.select({scope:'riga',tracks:[trackId]}));
        const from = track.parts?.[0]?.from ?? 0;
        button('voice-start', '●',
          ui('Registra un’altra take · ', 'Record another take · ') + trackId + ui(' · da battuta ', ' · from bar ') + from + ui(' · conserva le precedenti', ' · keep previous takes'),
          () => actions.voice(slot, trackId));
        inputButton();
        const ids = [trackId, ...siblings];
        const mute = button('voice-mute', '', ui('Muto · ', 'Mute · ') + voiceLabel(slot));
        bindVolume(mute,ids,model,store,actions,ready);
        mute.innerHTML=speakerIcon;
        switches.push({ b:mute, ids, slot });
        const bin=button('voice-bin','',ui('Rimuovi ', 'Remove ')+name+ui(' · WAV conservato', ' · WAV retained'),()=>{
          if (ready()) actions.deleteVoiceTake(trackId,active);
        });
        bin.innerHTML=binIcon;
        bins.set(slot,bin);
      } else {
        button('voice-start', '●', ui('Registra · ', 'Record · ') + voiceLabel(slot) + ui(' · Spazio ferma e tieni', ' · Space to stop and keep'), actions.voice);
        inputButton();
        row.classList.add('voice-takes','take-edit');
        button('voice-bin','',ui('Rimuovi linea vuota ', 'Remove empty lane ') + slot,actions.removeVoiceDraft).innerHTML=binIcon;
        const mute=button('voice-mute','',ui('Volume disponibile dopo la registrazione', 'Volume available after recording'));
        mute.disabled=true;
        mute.innerHTML=speakerIcon;
        mute.setAttribute('aria-pressed','false');
      }
      root.appendChild(row);
      if (trackId && restoreFocus === trackId) row.firstElementChild.focus({ preventScroll: true });
    }
    syncMute();
  });
  store.on('model', model => {
    if (store.state.voiceRec || !store.state.voiceDrafts.length) return;
    const free = availableSlots(model);
    const drafts = store.state.voiceDrafts.filter(d => free.includes(d.slot));
    if (drafts.length !== store.state.voiceDrafts.length) store.set({ voiceDrafts: drafts });
  });
}
