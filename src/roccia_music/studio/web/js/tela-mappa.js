import { t as ui } from './lingua.js';
// A full-song ruler beside the zoomed grid. Navigation changes the transport
// and camera only. In particular a passage and its edit selection stay intact.
import { barActivity, camForBars, clamp, fitCam, SPB } from './vista-geo.js';

export function namedSections(model) {
  return (model?.sections || []).filter(s => Number.isInteger(s.from) && Number.isInteger(s.to)
    && s.from >= 0 && s.to <= model.bars && s.from < s.to && (s.title || s.name))
    .sort((a,b) => a.from - b.from);
}

export function wantsOverview(model) {
  return model.bars >= 24 || model.tracks.length >= 12 || namedSections(model).length >= 3;
}

export function adjacentSection(sections,bar,direction) {
  // At a section's first bar, "previous" always reaches the previous section.
  const current = Math.floor(bar);
  if (direction > 0) return sections.find(s => s.from > current);
  for (let i=sections.length-1;i>=0;i--) if (sections[i].from < current) return sections[i];
}

export function barAtFraction(x,bars) {
  return clamp(Math.floor(x * bars),0,bars-1);
}

// Aggregate to screen columns without losing a single busy bar in a long song.
export function overviewPeaks(activity,width) {
  const count = Math.min(activity.length,Math.max(1,Math.floor(width)));
  const peaks = new Float32Array(count);
  for (let b=0;b<activity.length;b++) {
    const index = Math.floor(b * count / activity.length);
    peaks[index] = Math.max(peaks[index],activity[b]);
  }
  return peaks;
}

const labelFor = s => s.title || s.name;
const ink = s => /^#[0-9a-f]{6}$/i.test(s.color) ? s.color : '#e1d8c8';
const rangeLabel = s => s.to === s.from + 1 ? String(s.from) : s.from+'–'+(s.to-1);

function paint(canvas,width,grid,sections) {
  const ratio = Math.min(devicePixelRatio || 1,2);
  canvas.width = width * ratio;
  canvas.height = 34 * ratio;
  const g = canvas.getContext('2d');
  g.scale(ratio,ratio);
  const peaks = overviewPeaks(barActivity(grid),width / 2);
  const pitch = width / peaks.length;
  const unit = width / grid.bars;
  g.fillStyle = '#948c80';
  for (let i=0;i<peaks.length;i++) {
    const height = 1 + Math.round(13 * Math.sqrt(peaks[i]));
    g.fillRect(i*pitch,32-height,pitch-1,height);
  }
  g.font = '10px RocciaMono, monospace';
  sections.forEach((s,i) => {
    const x = Math.round(s.from * unit);
    const space = Math.min(s.to,sections[i+1]?.from ?? grid.bars)*unit-x-8;
    g.fillStyle = ink(s);
    g.fillRect(x,3,1,13);
    if (space < 24) return;
    let label = labelFor(s).toUpperCase();
    if (g.measureText(label).width > space) {
      label = label.slice(0,Math.max(1,Math.floor(space/g.measureText('M').width)-1))+'…';
    }
    g.fillText(label,x+5,13,space);
  });
}

export function createOverview(root,store,setTarget) {
  const ribbon = document.createElement('div');
  ribbon.className = 't10-map';
  ribbon.hidden = true;
  ribbon.innerHTML = `
    <div class="t10-ruler" role="slider" tabindex="0" aria-label="${ui('Battuta nel brano', 'Bar in song')}" aria-valuemin="0"
      aria-keyshortcuts="Shift+G Shift+ArrowLeft Shift+ArrowRight"
      title="${ui('Tocca o trascina per andare a una battuta. Maiusc e frecce per le sezioni', 'Tap or drag to jump to a bar. Shift and arrows to move between sections')}">
      <canvas aria-hidden="true"></canvas>
      <i class="t10-window" hidden></i><i class="t10-head"></i>
      <span class="t10-point" hidden></span><span class="t10-tip" hidden></span>
    </div>`;
  root.prepend(ribbon);
  const find = name => ribbon.querySelector(name);
  const ruler = find('.t10-ruler');
  const head = find('.t10-head');
  const frame = find('.t10-window');
  const tip = find('.t10-tip');
  const point = find('.t10-point');
  let model, sections, layout, target, activeDialog;
  let pointer = null, previewBar = -1, lastBar = -1, lastPixel = -1, renderedWidth = 0, fonts;
  let viewStart = -1, viewEnd = -1;
  const current = () => clamp((store.clock?.() ?? store.services.audio?.position?.() ?? 0)/model.barS,0,model.bars-1);
  const ready = () => !ribbon.hidden && !root.hidden && store.state.model === model && store.state.view === 'tela'
    && !store.state.voiceRec && !store.services.actions?.placingSound?.();
  function at(bar) {
    const s = sections.find(s=>s.from<=bar && s.to>bar);
    return ui('Battuta ', 'Bar ')+bar+(s ? ' · '+labelFor(s) : '');
  }

  function go(bar,section) {
    if (!ready()) return;
    const {loop,passaggio} = store.state;
    if (loop && (bar < loop[0] || bar >= loop[1])) {
      store.services.actions?.toast?.(passaggio ? ui('Esci da Passaggio per cambiare zona.', 'Exit Passage to change the range.') : ui('Premi L per uscire dal loop e spostarti qui.', 'Press L to exit the loop and jump here.'));
      return;
    }
    if (section) setTarget(camForBars(section.from,section.to,layout));
    else if (target.span < layout.total) setTarget({s0:(bar+.5)*SPB-target.span/2,span:target.span});
    store.services.audio?.seekBar?.(bar);
  }
  function step(direction) {
    const next = adjacentSection(sections,current(),direction);
    if (next) go(next.from,next);
  }

  function close() {
    if (!activeDialog) return;
    const dialog = activeDialog;
    activeDialog = null;
    dialog.close();
    dialog.remove();
  }
  function open() {
    if (!ready() || document.querySelector('dialog[open]')) return;
    const dialog = activeDialog = document.createElement('dialog');
    dialog.className = 't9-picker t10-jump';
    dialog.setAttribute('aria-label',ui('Vai a una battuta o sezione', 'Jump to a bar or section'));
    dialog.innerHTML = `
      <form>
        <header><h2>${ui('Vai a', 'Jump to')}</h2><button class="t9-close" type="button" aria-label="${ui('Chiudi', 'Close')}">×</button></header>
        <div class="t10-number">
          <label for="t10-bar">${ui('Battuta', 'Bar')}</label>
          <input id="t10-bar" type="number" step="1" min="0" inputmode="numeric" required>
          <button type="submit">${ui('Vai', 'Go')}</button>
        </div>
        <div class="t10-parts"></div>
        <button type="button" class="t10-fit" title="${ui('Mostra tutto senza spostare il cursore (0)', 'Fit song without moving the playhead (0)')}">${ui('Mostra tutto il brano', 'Show entire song')}</button>
      </form>`;
    const field = dialog.querySelector('input');
    const list = dialog.querySelector('.t10-parts');
    const bar = Math.floor(current());
    field.max = model.bars-1;
    field.value = bar;
    dialog.querySelector('label').textContent = ui('Battuta 0–', 'Bar 0–')+field.max;
    list.hidden = !sections.length;
    for (const s of sections) {
      const row = document.createElement('button');
      row.type = 'button';
      if (s.from <= bar && s.to > bar) row.setAttribute('aria-current','location');
      const name = document.createElement('span');
      name.textContent = labelFor(s);
      const numbers = document.createElement('small');
      numbers.textContent = rangeLabel(s);
      row.style.setProperty('--ink',ink(s));
      row.append(name,numbers);
      row.onclick = () => { close(); go(s.from,s); };
      list.append(row);
    }
    dialog.querySelector('form').onsubmit = e => {
      e.preventDefault();
      if (!field.validity.valid) return;
      close();
      go(field.valueAsNumber);
    };
    dialog.querySelector('.t9-close').onclick = close;
    dialog.querySelector('.t10-fit').onclick = () => { close(); setTarget(fitCam(layout.total)); };
    dialog.oncancel = e => { e.preventDefault(); close(); };
    dialog.onclose = () => { if (dialog === activeDialog) close(); };
    document.body.append(dialog);
    // Escape restores keyboard navigation on the ruler.
    ruler.focus({preventScroll:true});
    dialog.showModal();
    list.querySelector('[aria-current]')?.scrollIntoView({block:'nearest'});
  }

  function preview(e) {
    const rect = ruler.getBoundingClientRect();
    const bar = barAtFraction((e.clientX-rect.left)/rect.width,model.bars);
    if (previewBar === bar) return bar;
    previewBar = bar;
    const x = (bar+.5)*rect.width/model.bars;
    point.hidden = tip.hidden = false;
    point.style.left = x+'px';
    tip.textContent = at(bar);
    tip.style.left = clamp(x-tip.offsetWidth/2,0,rect.width-tip.offsetWidth)+'px';
    return bar;
  }
  function cancel() {
    const id = pointer;
    pointer = null;
    previewBar = -1;
    point.hidden = tip.hidden = true;
    if (id !== null && ruler.hasPointerCapture(id)) ruler.releasePointerCapture(id);
  }
  ruler.onpointerdown = e => {
    if (!ready() || !e.isPrimary || e.button || pointer !== null) return;
    pointer = e.pointerId;
    ruler.setPointerCapture(pointer);
    preview(e);
  };
  ruler.onpointermove = e => {
    if (ready() && (pointer === e.pointerId || pointer === null && e.pointerType === 'mouse')) preview(e);
  };
  ruler.onpointerleave = () => { if (pointer === null) cancel(); };
  ruler.onpointercancel = ruler.onlostpointercapture = e => { if (e.pointerId === pointer) cancel(); };
  ruler.onpointerup = e => {
    if (e.pointerId !== pointer) return;
    const bar = preview(e);
    cancel();
    go(bar);
  };
  ruler.onkeydown = e => {
    if (!ready() || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    const bar = Math.floor(current());
    const destinations = {Home:0,End:model.bars-1,ArrowLeft:bar-1,ArrowDown:bar-1,ArrowRight:bar+1,ArrowUp:bar+1,PageUp:bar+8,PageDown:bar-8};
    if (!Object.hasOwn(destinations,e.key)) return;
    e.stopPropagation();
    e.preventDefault();
    go(clamp(destinations[e.key],0,model.bars-1));
  };

  function hide() {
    if (ribbon.hidden) return;
    close();
    cancel();
    ribbon.hidden = true;
    layout = null;
  }

  return {
    hide,
    key(e) {
      if (!ready() || e.metaKey || e.ctrlKey || e.altKey) return false;
      if (pointer !== null && e.key === 'Escape') { cancel(); return true; }
      if (!e.shiftKey) return false;
      if (e.key.toLowerCase() === 'g') {
        if (!e.repeat) open();
        return true;
      }
      if (sections.length && ['ArrowLeft','ArrowRight'].includes(e.key)) {
        if (!e.repeat) step(e.key === 'ArrowLeft' ? -1 : 1);
        return true;
      }
      return false;
    },
    draw(L,grid,cam,next,now) {
      if (model !== store.state.model) {
        hide();
        model = store.state.model;
        sections = namedSections(model);
        ruler.setAttribute('aria-valuemax',String(model.bars-1));
        lastBar = lastPixel = renderedWidth = -1;
      }
      if (ribbon.hidden) ribbon.hidden = false;
      target = next;
      if (layout !== L) {
        ribbon.style.left = L.gridL+'px';
        ribbon.style.top = (L.gridT-72)+'px';
        ribbon.style.width = L.gridW+'px';
        layout = L;
      }
      const width = Math.round(L.gridW);
      if (width !== renderedWidth || document.fonts?.status !== fonts) {
        paint(find('canvas'),width,grid,sections);
        renderedWidth = width;
        fonts = document.fonts?.status;
      }
      const bar = clamp((now || 0)/model.barS,0,model.bars-1e-6);
      if (Math.floor(bar) !== lastBar) {
        lastBar = Math.floor(bar);
        ruler.setAttribute('aria-valuenow',String(lastBar));
        ruler.setAttribute('aria-valuetext',at(lastBar));
      }
      const px = Math.min(width-1,Math.floor(bar*width/model.bars));
      if (px !== lastPixel) {
        head.style.left = px+'px';
        lastPixel = px;
      }
      const start = Math.floor(cam.s0*width/L.total);
      const end = Math.ceil((cam.s0+cam.span)*width/L.total);
      if (viewStart !== start || viewEnd !== end) {
        viewStart = start;
        viewEnd = end;
        frame.hidden = start === 0 && end === width;
        frame.style.left = start+'px';
        frame.style.width = (end-start)+'px';
      }
    },
  };
}
