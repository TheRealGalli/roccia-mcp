// Vocal controls belong to the recorded rows, independently of selection.
// Same parameter conversion and arrangement edits as the track mixer.
import { fields, position, parameter, read, display, change } from './mixer.js';
import { isVoice, clamp } from './vista-geo.js';

const instances = new WeakMap();

export function initKnobs(store) {
  if (instances.has(store)) return instances.get(store);
  const el = (parent, tag, cls, text) => {
    const node = document.createElement(tag);
    node.className = cls;
    if (text) node.textContent = text;
    return parent.appendChild(node);
  };
  const strip = document.getElementById('basso').querySelector('.hud-manopole');
  strip.hidden = true;
  const monitor = el(strip,'canvas','voice-monitor');
  const recStrip = document.getElementById('basso').querySelector('.presa-voce');
  const liveMonitor = recStrip && el(recStrip,'canvas','voice-monitor');
  for (const canvas of [monitor,liveMonitor]) if (canvas) {
    canvas.title = 'Voce · blu bassi · turchese medi · verde alti · rosso a fondo scala';
    canvas.setAttribute?.('aria-label',canvas.title);
  }
  store.services.voiceMonitor = recording => recording ? liveMonitor : monitor;
  const controls = [];
  let rows = [], tracks = [], drag = null;

  function paint(c, value) {
    const { key, dial, button, output, min, max } = c;
    const pos = clamp(position(key,value),min,max);
    const fraction = (pos-min)/(max-min || 1);
    dial.style.transform = 'rotate(' + (fraction*280-140) + 'deg)';
    const formatted = display(key,value);
    output.textContent = formatted;
    button.dataset.info = c.label + ' · ' + formatted;
    button.setAttribute?.('aria-valuemin',min);
    button.setAttribute?.('aria-valuemax',max);
    button.setAttribute?.('aria-valuenow',pos);
    button.setAttribute?.('aria-valuetext',formatted);
  }

  function refresh() {
    const {model,view,voiceRec} = store.state;
    const ids = rows.map(r => r.trackId);
    tracks = ids.map(id => model?.byId.get(id));
    strip.hidden = view !== 'tela' || !!voiceRec || !tracks.length || tracks.some(t => !t || !isVoice(t));
    if (strip.hidden) return;
    for (const c of controls) {
      const {key,button} = c;
      const row = rows[c.slot];
      c.targets = [tracks[c.slot]];
      c.value = read(model,c.targets[0],key).value;
      c.pos = position(key,c.value);
      c.min = fields.pan.min;
      c.max = fields.pan.max;
      c.label = 'Voce ' + row.slot + ' · Pan';
      c.faceLabel.textContent = tracks.length > 1 ? 'V' + row.slot : 'PAN';
      button.setAttribute?.('aria-label', c.label);
      paint(c,c.value);
    }
  }

  function begin(c, id, y) {
    if (drag || strip.hidden || store.services.actions?.placingSound?.()) return false;
    drag = {c,id,y,model:store.state.model, pos:c.pos, patches:[]};
    c.button.classList.add('attiva');
    return true;
  }

  function clearLive(d) {
    if (d.live) for (const t of d.c.targets) store.services.audio?.setLive?.(t.id,null);
    d.live = false;
  }

  function preview(pos) {
    const d = drag, c = d.c;
    const {key} = c, {step} = fields[key];
    const steps = Math.round((pos-c.pos)/step);
    if (pos === c.pos || (!steps && pos > c.min && pos < c.max)) pos = c.pos;
    else if (pos <= c.min || pos >= c.max) pos = clamp(pos,c.min,c.max);
    else pos = clamp(+(c.pos + steps*step).toFixed(6),c.min,c.max);
    if (pos === d.pos) return;
    d.pos = pos;
    const value = parameter(key,pos);
    if (pos === c.pos || (value === c.value)) {
      d.patches = [];
      clearLive(d);
      paint(c,c.value);
      return;
    }
    paint(c,value);
    d.live = true;
    const track = c.targets[0];
    store.services.audio?.setLive?.(track.id,{pan:value});
    d.patches = [[track.id,{pan:value}]];
  }

  function finish(keep) {
    if (!drag) return;
    const d = drag;
    drag = null;
    const {button,label} = d.c;
    button.classList.remove('attiva');
    if (d.id != null && button.hasPointerCapture?.(d.id)) button.releasePointerCapture(d.id);
    try {
      if (keep && d.patches.length && store.state.model === d.model && store.state.view === 'tela' && !store.state.voiceRec) {
        store.services.actions.apply(label, arr => d.patches.reduce((a,[id,patch]) => change(a,id,patch),arr));
      }
    } finally {
      clearLive(d);
      refresh();
    }
  }

  function knob(key,slot) {
    const button = el(strip,'button','mn-knob mn-pan');
    button.type = 'button';
    button.setAttribute?.('role','slider');
    button.setAttribute?.('aria-orientation','vertical');
    button.dataset.knob = key;
    const face = el(button,'span','mn-face');
    const dial = el(face,'i','mn-pointer');
    const output = el(button,'span','mn-value');
    const c = {key,slot,button,dial,output,faceLabel:el(face,'span','mn-label')};
    controls.push(c);
    button.addEventListener('pointerdown', e => {
      if (e.button || !begin(c,e.pointerId,e.clientY)) return;
      e.preventDefault();
      button.focus({preventScroll:true});
      try { button.setPointerCapture(e.pointerId); }
      catch { finish(false); }
    });
    const owns = e => drag?.c === c && drag.id === e.pointerId;
    button.addEventListener('pointermove', e => {
      if (!owns(e)) return;
      const dy = drag.y - e.clientY;
      const delta = Math.sign(dy)*Math.max(0,Math.abs(dy)-3);
      preview(c.pos + delta*(fields[key].max-fields[key].min)/(e.shiftKey ? 900 : 180));
    });
    button.addEventListener('pointerup', e => {
      if (!owns(e)) return;
      finish(true);
      button.blur();
    });
    for (const event of ['pointercancel','lostpointercapture']) {
      button.addEventListener(event,e => { if (owns(e)) finish(false); });
    }
    const arrows = { ArrowUp:1, ArrowRight:1, ArrowDown:-1, ArrowLeft:-1, PageUp:10, PageDown:-10 };
    button.addEventListener('keydown', e => {
      if (e.key === 'Tab') { e.stopPropagation(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const move = arrows[e.key];
      if (!move && !['Home','End','Escape'].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') { finish(false); return; }
      if (!drag && !begin(c,null)) return;
      if (drag?.c !== c || drag.id != null) return;
      preview(e.key === 'Home' ? c.min : e.key === 'End' ? c.max : drag.pos + move*fields[key].step);
    });
    button.addEventListener('keyup', e => {
      if (drag?.c === c && drag.id == null && (arrows[e.key] || e.key==='Home' || e.key==='End')) finish(true);
    });
    button.addEventListener('blur', () => { if (drag?.c === c) finish(false); });
  }

  function update(next) {
    const recorded = (next || []).filter(r => r.trackId);
    const same = rows.length === recorded.length && recorded.every((r,i) => r.trackId === rows[i].trackId);
    if (!same) {
      finish(false);
      for (const c of controls.splice(0)) c.button.remove();
      recorded.forEach((r,i) => knob('pan',i));
    }
    rows = recorded;
    if (!drag) refresh();
  }
  const cancel = () => { finish(false); refresh(); };
  const off = [store.on('voiceRows',update), ...['model','view','voiceRec'].map(k => store.on(k,cancel))];
  window.addEventListener('blur',cancel);
  const stop = () => {
    finish(false);
    off.forEach(f => f());
    window.removeEventListener('blur',cancel);
    delete store.services.voiceMonitor;
    liveMonitor?.remove();
    strip.hidden = true;
    strip.innerHTML = '';
    instances.delete(store);
  };
  instances.set(store,stop);
  return stop;
}
