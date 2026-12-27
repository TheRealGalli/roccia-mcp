import { buildModel } from './model.js';
import {
  lanes, valueAt, proportion, cropCurve, spliceCurve, changeMovement,
  checkMovement, checkLocks, beginTake, midiLearnable,
} from './automazione-curve.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const round = (x, n = 6) => Number(x.toFixed(n));
const layout = `
  <header><h2>Movimento</h2><select aria-label="Parametro"></select>
    <button class="cancel" aria-label="Chiudi senza applicare"></button></header>
  <div class="scope"></div>
  <canvas aria-label="Curva di automazione. Per modificare i punti usa anche i campi sotto il grafico."></canvas>
  <div class="nodes">
    <button class="prev" aria-label="Punto precedente">‹</button><span class="index"></span>
    <button class="next" aria-label="Punto seguente">›</button>
    <label>Battuta <input class="bar" type="number" step="any"></label>
    <label><span class="unit"></span> <input class="value" type="number" step="any"></label>
    <button class="add">+ Punto</button><button class="del">Rimuovi</button>
  </div>
  <section><button class="play">Ascolta loop</button><button class="record">● Registra</button>
    <button class="learn" title="Associa un controllo MIDI per questa finestra. Premi ancora per scollegarlo.">Impara MIDI</button>
    <input class="slider" type="range" min="0" max="10000" aria-label="Valore da registrare"><output></output>
  </section>
  <p role="status"></p>
  <footer><button class="undo">Annulla gesto</button><button class="compare">Originale</button>
    <button class="commit">Applica</button></footer>`;

// Only the audio engine sees drafts. Playback borrows the transport until
// dismissal. Applying a multi-track gesture creates a single history entry.
export function openAutomation(store, ids, selectionRange) {
  const { audio, actions } = store.services;
  const { model, loop } = store.state;
  const range = selectionRange || loop || [0, model.bars];
  const [from, to] = range;
  const track = model.byId.get(ids[0]);
  checkLocks(model.arr, ids);
  const el = document.createElement('dialog');
  el.className = 'automazione';
  el.setAttribute('aria-label', 'Movimento');
  el.innerHTML = layout;
  const find = name => el.querySelector(name);
  const field = name => find('.' + name);
  const param = find('select'), plot = find('canvas'), slider = field('slider');
  const status = find('p'), bar = field('bar'), value = field('value');
  for (const [k, lane] of Object.entries(lanes)) param.add(new Option(lane.label, k));
  field('scope').textContent = (selectionRange ? 'Selezione' : loop ? 'Loop' : 'Brano') +
    ' · battute ' + from + '–' + to + ' · ' + ids.join(', ');
  const hint = ids.length > 1 ? 'Dopo la prima modifica la curva di ' + track.id + ' si applica al gruppo.' :
    'Tocca il grafico per aggiungere un punto. Trascina i punti oppure registra il cursore per un giro.';
  let type, pts, index, history, gesture, take, cc, learning, blocked, original = false;
  let borrowed, playing = false, disposed = false, frame;
  const scale = b => (b - from) / (to - from);
  const y = v => 1 - proportion(type, v);
  const unitValue = f => round(valueAt(type, f), lanes[type].log ? 1 : 4);
  const inputValue = () => unitValue(Number(slider.value) / 10000);

  function reset() {
    type = param.value;
    const lane = lanes[type];
    const current = track.automation.find(a => a.type === type);
    pts = cropCurve(type, current?.points, range);
    history = [];
    index = 0;
    blocked = false;
    try { checkMovement(model.arr, ids, {type, points:pts}, range); }
    catch (e) { blocked = e.message; }
    field('unit').textContent = lane.unit;
    value.min = lane.min;
    value.max = lane.max;
    slider.value = Math.round(proportion(type, pts[0][1]) * 10000);
    input();
    refresh();
  }

  function paint() {
    const w = plot.clientWidth, h = plot.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (plot.width !== Math.round(w * dpr)) plot.width = Math.round(w * dpr);
    if (plot.height !== Math.round(h * dpr)) plot.height = Math.round(h * dpr);
    const ctx = plot.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0,0,w,h);
    ctx.lineWidth = 1;
    const x = t => 9 + (w - 18) * scale(t);
    const top = v => 9 + (h - 18) * y(v);
    function line(a,b,c,d,color) {
      ctx.strokeStyle = color;
      ctx.beginPath(); ctx.moveTo(a,b); ctx.lineTo(c,d); ctx.stroke();
    }
    const step = 2 ** Math.ceil(Math.log2((to - from) * 55 / w));
    ctx.font = '10px monospace';
    ctx.fillStyle = '#bdb5a9';
    for (let b = from; b <= to; b += step) {
      line(x(b), 0, x(b), h, '#302d29');
      if (x(b) < w - 35) ctx.fillText(String(round(b, 3)), x(b)+4, h - 6);
    }
    const base = top(lanes[type].rest);
    line(0,base,w,base,'#625b52');
    function path(points, color) {
      ctx.lineWidth = 2;
      ctx.strokeStyle = color;
      ctx.beginPath();
      for (const [t,v] of points) ctx.lineTo(x(t), top(v));
      ctx.stroke();
    }
    path(pts, take || original ? '#82796f' : '#fff3c4');
    if (take) path(take.points, '#ff6a1a');
    else pts.forEach(([b,v], i) => {
      ctx.fillStyle = i === index ? '#ff6a1a' : '#fff3c4';
      ctx.beginPath();
      ctx.arc(x(b), top(v), i === index ? 6 : pts.length > 80 ? 2 : 4, 0, 2 * Math.PI);
      ctx.fill();
    });
    if (playing) {
      const cursor = x(audio.position() / model.barS);
      line(cursor,0,cursor,h,'#62b8f2');
    }
  }

  function refresh() {
    const [b,v] = pts[index];
    const first = index === 0, last = index === pts.length - 1;
    const busy = !!(take || blocked);
    param.disabled = !!take || !!history.length;
    bar.disabled = first || last || busy;
    bar.value = round(b);
    value.value = round(v);
    value.disabled = busy;
    field('index').textContent = (index + 1) + '/' + pts.length;
    field('prev').disabled = !!take || first;
    field('next').disabled = !!take || last;
    field('del').disabled = busy || first || last;
    field('add').disabled = busy;
    for (const k of ['undo','compare','commit']) field(k).disabled = busy || !history.length;
    field('compare').setAttribute('aria-pressed', String(original));
    field('compare').textContent = original ? 'Torna alla prova' : 'Originale';
    field('play').textContent = playing ? 'Stop' : 'Ascolta loop';
    field('record').disabled = !!blocked;
    field('record').setAttribute('aria-pressed', String(!!take));
    field('record').textContent = take ? 'Fine gesto' : '● Registra';
    field('learn').textContent = learning ? 'Muovi un CC…' : cc ? 'CC ' + cc.controller + ' · scollega' : 'Impara MIDI';
    status.textContent = blocked || (take ? 'Muovi il cursore o il controllo MIDI. La registrazione termina al giro.' :
      original ? 'Ascolto originale. La curva in grigio è la tua prova.' : hint);
    paint();
  }

  const withLane = arr => ids.reduce((a,id) => changeMovement(a, id, { type, points:pts }, range), arr);
  function listen() {
    if (!playing) return;
    const draft = history.length && !original ? buildModel(withLane(model.arr), model) : { ...model };
    audio.update(draft, null, true);
  }
  function save(before, audition = true) {
    if (JSON.stringify(before.pts) !== JSON.stringify(pts)) {
      history.push(before);
      if (history.length > 80) history.splice(1,1);
      original = false;
      if (audition) listen();
    }
    refresh();
  }
  const snapshot = () => ({pts, index});
  function replace(b, v) {
    const next = pts.slice();
    next[index] = [index && index < pts.length - 1 ?
      clamp(b, pts[index-1][0] + 1e-8, pts[index+1][0] - 1e-8) : pts[index][0], v];
    pts = next;
  }
  function add(b, v) {
    if (b <= from || b >= to || pts.some(p => Math.abs(p[0] - b) < 1e-7)) return;
    index = pts.findIndex(p => p[0] > b);
    pts = [...pts.slice(0,index), [b,v], ...pts.slice(index)];
  }
  field('prev').onclick = () => { index--; refresh(); };
  field('next').onclick = () => { index++; refresh(); };
  field('del').onclick = () => {
    const before = snapshot();
    pts = pts.filter((_,i) => i !== index);
    save(before);
  };
  field('add').onclick = () => {
    const before = snapshot();
    const i = Math.min(index, pts.length - 2);
    const [a,v] = pts[i], [b,w] = pts[i+1];
    add((a+b)/2, unitValue((proportion(type,v) + proportion(type,w))/2));
    save(before);
  };
  bar.onchange = value.onchange = e => {
    const before = snapshot();
    const v = e.target.valueAsNumber;
    if (Number.isFinite(v) && e.target.checkValidity()) {
      if (e.target === bar) replace(v, pts[index][1]);
      else replace(pts[index][0], v);
    }
    save(before);
  };
  function pointer(e) {
    const r = plot.getBoundingClientRect();
    const dx = (e.clientX - r.left - 9) / (r.width - 18);
    const dy = (e.clientY - r.top - 9) / (r.height - 18);
    return { b:round(from + clamp(dx,0,1)*(to-from)), v:unitValue(1-dy),
      distance:([b,v]) => Math.hypot((scale(b)-dx)*(r.width-18), (y(v)-dy)*(r.height-18)) };
  }
  plot.onpointerdown = e => {
    if (take || blocked || gesture || e.button !== 0) return;
    const {b,v,distance} = pointer(e);
    gesture = { ...snapshot(), id:e.pointerId };
    plot.setPointerCapture(e.pointerId);
    let radius = 14;
    index = -1;
    pts.forEach((p,i) => { const d = distance(p); if (d < radius) { radius = d; index = i; } });
    if (index < 0) {
      add(b,v);
      if (index < 0) {
        index = pts.findIndex(p => Math.abs(p[0] - b) < 1e-6);
        if (index === -1) index = b <= from ? 0 : pts.length-1;
        replace(pts[index][0], v);
      }
    }
    refresh();
  };
  plot.onpointermove = e => {
    if (gesture?.id !== e.pointerId) return;
    const { b, v } = pointer(e);
    replace(b,v);
    refresh();
  };
  plot.onpointerup = e => {
    if (gesture?.id !== e.pointerId) return;
    const before = gesture;
    gesture = null;
    save(before);
  };
  plot.onlostpointercapture = e => {
    if (gesture?.id !== e.pointerId) return;
    ({ pts, index } = gesture);
    gesture = null;
    refresh();
  };
  param.onchange = reset;
  field('undo').onclick = () => {
    ({pts,index} = history.pop());
    original = false;
    refresh();
    listen();
  };
  field('compare').onclick = () => { original = !original; refresh(); listen(); };

  function input() {
    const v = inputValue();
    find('output').textContent = v + ' ' + lanes[type].unit;
    if (!take) return;
    for (const id of ids) {
      const row = model.byId.get(id);
      audio.setLive(id, type === 'volume' ? { gain_db:row.gain_db + v } : { [type]:v }, true);
    }
  }
  slider.oninput = input;
  field('learn').onclick = async () => {
    learning = !cc && !learning;
    cc = null;
    refresh();
    const midi = store.services.midi;
    if (learning && midi?.init) {
      await midi.init();
      if (disposed || !learning) return;
      if (!midi.available || !midi.inputs?.some(i => i.attivo)) {
        learning = false;
        refresh();
        status.textContent = midi.nota || 'Collega e attiva un controller MIDI.';
      }
    }
  };
  function control(msg) {
    if (!midiLearnable(msg)) return;
    if (learning) { cc = msg; learning = false; refresh(); }
    if (cc && ['input','controller','channel'].every(k => cc[k] === msg[k])) {
      msg.handled = true;
      slider.value = Math.round(msg.value / 127 * 10000);
      input();
    }
  }

  function startTake() {
    // Remove only the lane being played by hand. For pan, place the
    // existing static balance in the lane so both gain laws still apply.
    const arr = { ...model.arr, tracks:model.arr.tracks.map(t => {
      if (!ids.includes(t.id)) return t;
      const auto = [...(t.automation || [])];
      const i = auto.findIndex(a => a.type === type);
      const neutral = { ...auto[i], type, points:[[0,type === 'pan' ? t.pan || 0 : lanes[type].rest]] };
      if (i < 0) auto.push(neutral);
      else auto[i] = neutral;
      return { ...t, automation:auto };
    }) };
    take = beginTake(range, inputValue(), model.barS);
    original = false;
    audio.update(buildModel(arr, model), null, true);
    input();
  }
  function finishTake(keep = true) {
    if (!take) return;
    const points = take.points;
    take = null;
    ids.forEach(id => audio.setLive(id, null));
    if (!keep) return;
    if (points.length > 1) {
      const before = snapshot(), end = points.at(-1)[0];
      pts = end === to ? points : spliceCurve({type, points:pts}, {type, points}, [from,end], model.bars, model.bpm).points;
      index = 0;
      save(before, false);
    }
    listen();
    refresh();
  }
  function animate() {
    if (!playing || disposed) return;
    if (!store.state.playing) return stop();
    if (take && take.tick(audio.position() / model.barS, inputValue(), audio.loopPass?.())) finishTake();
    paint();
    frame = requestAnimationFrame(animate);
  }
  let playToken = 0;
  async function start(record) {
    cancelAnimationFrame(frame);
    borrowed ??= { playing:store.state.playing, position:audio.position() };
    playing = true;
    const token = ++playToken;
    try {
      audio.setLoop(range);
      if (record) startTake();
      else listen();
      refresh();
      await audio.play(from * model.barS);
      if (token === playToken && !disposed) animate();
    } catch (e) {
      if (disposed || token !== playToken) return;
      stop();
      status.textContent = e.message || 'Audio non disponibile.';
    }
  }
  function stop() {
    playToken++;
    cancelAnimationFrame(frame);
    playing = false;
    finishTake();
    audio.stop();
    audio.update(model);
    refresh();
  }
  field('record').onclick = () => take ? finishTake() : start(true);
  field('play').onclick = () => playing ? stop() : start(false);

  const off = [];
  function close() {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(frame);
    off.forEach(f => f());
    window.removeEventListener('resize',paint);
    finishTake(false);
    if (borrowed && model === store.state.model) {
      audio.stop();
      audio.update(model);
      audio.setLoop(loop);
      audio.seek(borrowed.position);
      if (borrowed.playing) audio.play(borrowed.position);
    } else if (borrowed && store.state.model && model.project === store.state.model.project &&
      store.state.loop?.[0] === from && store.state.loop?.[1] === to) {
      audio.setLoop(loop && loop[1] <= store.state.model.bars ? loop : null);
    }
    el.close();
    el.remove();
  }
  field('cancel').onclick = close;
  el.oncancel = e => { e.preventDefault(); close(); };
  el.onclose = close;
  el.onkeydown = e => {
    e.stopPropagation();
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.target.matches('input')) {
      e.preventDefault();
      field('undo').click();
    }
  };
  field('commit').onclick = () => {
    if (disposed || take || !history.length || model !== store.state.model) return;
    close();
    actions.apply('Movimento · ' + lanes[type].label, withLane);
  };
  reset();
  document.body.appendChild(el);
  el.showModal();
  off.push(store.on('midiCC',control), store.on('model',close), store.on('selection',close));
  window.addEventListener('resize',paint);
  paint();
  return close;
}
