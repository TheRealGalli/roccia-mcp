// SUONO on a stem selection. Keep the edit local until the server returns the new part.
import { store, TOKENS } from './store.js';
import { barSeconds } from './model.js';
import { fxTrackId, splitStemRange, stemBakePlan } from './model-split.js';
import * as sg from './scolpisci-geo.js';

async function readWave(api, audio, ref, project) {
  if (api.mode !== 'cartella' && api.wave) {
    const { durata_s, hop_s, db } = await api.wave(ref, project);
    const bytes = atob(db);
    if (!bytes.length || !(hop_s > 0) || !(durata_s > 0)) throw new Error('Onda vuota.');
    return { seconds: durata_s, columns({ inizio_s, fine_s }, count) {
      const first = Math.floor(inizio_s / hop_s);
      const slice = bytes.slice(first, Math.ceil(fine_s / hop_s));
      const levels = Float32Array.from(slice, c => {
        const d = c.charCodeAt(0);
        return d ? 10 ** (3 * (d / 255 - 1)) : 0;
      });
      return sg.envelopeColumns(levels, count);
    } };
  }
  const buf = await audio.sample(ref, project);
  return { seconds: buf.duration, columns({ inizio_s, fine_s }, count) {
    // Combine channel power, so anti-phase stereo still has a visible waveform.
    const from = Math.floor(inizio_s * buf.sampleRate), to = Math.ceil(fine_s * buf.sampleRate);
    const out = [];
    for (let ch = 0; ch < buf.numberOfChannels; ch++) {
      const data = buf.getChannelData(ch).subarray(from, to);
      sg.envelopeColumns(data, count).forEach(({ peak, rms }, i) => {
        const col = out[i] ||= { peak: 0, rms: 0 };
        col.peak = Math.max(col.peak, peak);
        col.rms += rms * rms / buf.numberOfChannels;
      });
    }
    for (const col of out) col.rms = Math.sqrt(col.rms);
    return out;
  } };
}

function cloud(source, chain, params, width, height) {
  // Keep the visual estimate bounded, even with repeated stretch or very short cuts.
  let after = source;
  let secs = params.durS;
  for (const effect of chain) {
    if (after.length > 1024) {
      const prev = after;
      after = Array.from({ length: 1024 }, (_, i) => prev[Math.floor(i * prev.length / 1024)]);
    }
    const dt = Math.max(0.002, secs / after.length);
    after = sg.chainColumns(after, [effect], { ...params, durS: dt * after.length }).cols;
    secs = dt * after.length;
  }
  const ref = sg.envelopeRef(source);
  const span = Math.max(params.durS, secs);
  function points(cols, seconds) {
    const w = width * seconds / span;
    const count = Math.max(1, Math.floor(w / 6));
    const display = Array.from({ length: count }, (_, i) => cols[Math.floor(i * cols.length / count)]);
    return sg.cloudGlyphs(display, { ref, hh: height, rowH: 7 }).map(g => ({ ...g, x: (g.c + 0.5) * w / count }));
  }
  return { before: points(source, params.durS), after: chain.length ? points(after, secs) : [], end: width * params.durS / span };
}

const range = (a, b) => 'Battute ' + a + '–' + b;

export function createOndaFX(ctx, id, bars) {
  const { G, panel } = ctx;
  const { actions, api, audio } = store.services;
  const [from, to] = bars;
  const project = store.state.project?.p;
  function selectionKey() {
    const sel = store.state.selection;
    return JSON.stringify([sel?.tracks, sel?.bars, sel?.scope]);
  }
  const canBake = () => !!api.sculpt && !!store.state.caps.scolpisci;
  let active = true, applying = false, source = null, job = null, timer = null;
  let message = '', chain = [], drawing = null;
  let listen = null;
  function refreshListen() {
    if (!listen) return;
    const on = store.services.ascolta.active && !store.state.passaggio;
    listen.textContent = on ? '↩ Torna al mix' : '▶ Solo tracce';
    listen.title = (on ? 'Torna al mix' : 'Isola queste tracce dal punto attuale') + ' · ⇧ Spazio';
    listen.setAttribute('aria-label', listen.title);
  }
  const root = document.createElement('section');
  root.className = 'onda-fx';
  panel.replaceChildren(root);

  function stop() {
    clearTimeout(timer);
    job = null;
  }

  function current(s) {
    const st = store.state;
    return active && s === source && st.model === s.model && st.project?.p === project &&
      st.version === s.version && st.model?.arr.tracks.find(t => t.id === id)?.stem === s.ref;
  }

  async function load() {
    if (!active || applying) return;
    if (job) message = 'Brano cambiato. Il risultato precedente non verrà inserito.';
    stop();
    const { model, version } = store.state;
    const ref = model?.arr.tracks.find(t => t.id === id)?.stem;
    const s = source = { model, version, ref };
    drawing = null;
    if (!ref || store.state.project?.p !== project) {
      chain = [];
      message = 'La traccia non è più disponibile. Torna alla Tela.';
      render();
      return;
    }
    render();
    try {
      const wave = await readWave(api, audio, ref, project);
      if (!current(s)) return;
      const plan = stemBakePlan(model.arr, id, from, to, wave.seconds);
      if (!plan) throw new Error('Nessuna parte audio in queste battute.');
      const durS = plan.taglio.fine_s - plan.taglio.inizio_s;
      const cols = wave.columns(plan.taglio, Math.min(256, Math.max(1, Math.ceil(durS / 0.005))));
      if (!cols.length) throw new Error('Nessun suono in queste battute.');
      Object.assign(s, { plan, stemS: wave.seconds, cols, params: { durS, bpm: model.arr.bpm } });
    } catch (err) {
      if (!current(s)) return;
      s.error = err.message || 'Impossibile leggere il suono.';
    }
    render();
  }

  function failed(err) {
    stop();
    message = err.message || String(err);
    render();
  }

  function update(token, result) {
    if (!token || token !== job || !result || result.id !== token.id) return;
    const { s } = token;
    if (token.selection !== selectionKey()) return failed('Selezione cambiata. Nessuna modifica inserita.');
    if (!current(s) || (result.tipo && result.tipo !== 'scolpisci') || (result.p != null && result.p !== project)) {
      return failed('Brano cambiato. Nessuna modifica inserita.');
    }
    if (result.stato === 'errore') return failed(result.errore || 'Elaborazione non riuscita.');
    if (result.stato !== 'fatto') return;
    const { file, durata_s } = result.risultato || {};
    if (!file || !Number.isFinite(durata_s) || durata_s <= 0) return failed('Parte audio incompleta.');
    const { da, a, lengthBars } = s.plan;
    const next = fxTrackId(s.model.arr, id);
    // Fractional frames from sample-rate conversion must not add a whole bar.
    const codaBattute = Math.max(0, (durata_s - 0.0001) / barSeconds(s.params.bpm) - (a - da));
    stop();
    applying = true;
    try {
      const done = actions.apply(id + ' · ' + range(da, a) + ' · ' + sg.chainName(chain), arr =>
        splitStemRange(arr, id, da, a, file, lengthBars, { stemS: s.stemS, codaBattute }));
      if (!done) return failed('Non sono riuscito a inserire la parte.');
      if (api.log) {
        const entry = { azione: 'scolpisci', progetto: project, traccia: id, da: s.ref, file,
          battute: [da, a], taglio: s.plan.taglio, catena: sg.chainBake(chain, s.params), lavoro: token.id };
        Promise.resolve().then(() => api.log(entry)).catch(err => console.warn('[onda-fx] registro', err));
      }
      actions.select({ tracks: [next], scope: 'riga', hits: null, cell: null, bars: null });
      actions.openView('tela');
    } finally {
      applying = false;
    }
  }

  function onJobs(jobs) {
    if (job?.id) update(job, jobs?.find(j => j.id === job.id));
  }

  // The app may have stopped polling when no other job was queued.
  async function poll(token) {
    if (job !== token || !api.jobs) return;
    try {
      const ans = await api.jobs();
      if (job !== token) return;
      const result = (ans.lavori || ans).find(j => j.id === token.id);
      if (!result) return failed('Lavoro non trovato. Riprova.');
      token.errors = 0;
      update(token, result);
    } catch (err) {
      if (job === token && ++token.errors >= 4) return failed(err);
    }
    if (token === job) timer = setTimeout(() => poll(token), 1200);
  }

  async function bake() {
    const s = source;
    if (job || !s.plan || !current(s) || !canBake() || !chain.length) return;
    const token = job = { s, errors: 0, selection: selectionKey() };
    message = '';
    render();
    try {
      const result = await api.sculpt(project, { ref: s.ref, ...(api.mode === 'cartella' ? { bpm: s.params.bpm } : {}), taglio: s.plan.taglio,
        catena: sg.chainBake(chain, s.params), nome: sg.bakeName(id, sg.chainName(chain)) });
      if (token !== job) return;
      if (!result?.id) return failed('Lavoro non avviato.');
      token.id = result.id;
      update(token, result);
      if (token === job) {
        onJobs(store.state.jobs);
        poll(token);
      }
    } catch (err) {
      if (token === job) failed(err);
    }
  }

  function back() {
    stop();
    actions.openView('tela');
  }

  function cancel() {
    message = job ? 'Inserimento annullato. Può restare una copia separata nelle parti.' : '';
    if (!job) chain = [];
    stop();
    drawing = null;
    render();
  }

  function element(parent, tag, text = '', cls = '') {
    const node = document.createElement(tag);
    node.textContent = text;
    node.className = cls;
    parent.append(node);
    return node;
  }

  function button(parent, text, click, disabled = false, label = text) {
    const b = element(parent, 'button', text);
    b.type = 'button';
    b.disabled = disabled;
    b.title = label;
    b.setAttribute('aria-label', label);
    b.onclick = click;
    return b;
  }

  function edit(i, n, ...items) {
    chain.splice(i, n, ...items);
    message = '';
    drawing = null;
    render();
    const list = root.querySelector('ol');
    list?.children[Math.min(i, chain.length - 1)]?.scrollIntoView?.({ block: 'nearest' });
  }

  function render() {
    const { plan, params, error } = source;
    const scroll = root.querySelector('ol')?.scrollTop || 0;
    listen = null;
    root.replaceChildren();
    button(root, '← Tela', back).className = 'ritorno';
    element(root, 'h2', id);
    element(root, 'p', range(plan?.da ?? from, plan?.a ?? to) + (params ? '  ·  ' + sg.fmtNum(params.durS, 2) + ' s' : ''));
    if (message) element(root, 'p', message, 'avviso').setAttribute('role', 'status');
    if (!plan) {
      if (error) {
        element(root, 'p', error, 'avviso');
        button(root, 'Riprova', load);
      } else if (source.ref && store.state.project?.p === project) element(root, 'p', 'Leggo il suono…');
      return;
    }
    if (plan.modo === 'ridotto') element(root, 'p', 'Il taglio attraversa più parti o ripetizioni. Applico gli effetti solo al primo frammento, nelle battute indicate.', 'avviso');
    else if (plan.modo === 'loop') element(root, 'p', 'Ripeto il frammento ogni ' + plan.lengthBars + ' battute. Le code si fermano alla fine della selezione.');
    else if (plan.da !== from || plan.a !== to) element(root, 'p', 'Il taglio copre solo le battute in cui suona questa parte.');
    if (actions.listenSelection && store.services.ascolta?.available()) {
      listen = button(root, 'Ascolta selezione', () => actions.listenSelection());
      refreshListen();
    }
    const palette = element(root, 'div', '', 'effetti');
    for (const fx of sg.EFFETTI) {
      button(palette, fx.w, () => edit(chain.length, 0, { k: fx.k, n: fx.n }),
        !!job || chain.length >= sg.CHAIN_MAX, 'Aggiungi ' + fx.w);
    }
    element(root, 'h3', 'Catena  ·  ' + chain.length + '/' + sg.CHAIN_MAX);
    if (!chain.length) element(root, 'p', 'Scegli un effetto. Puoi regolare e riordinare i passaggi prima di applicarli.');
    const list = element(root, 'ol');
    chain.forEach((step, i) => {
      const fx = sg.EFFETTO[step.k];
      const row = element(list, 'li');
      const line = element(row, 'div', '', 'passo');
      element(line, 'strong', (i + 1) + '  ' + fx.w);
      button(line, '↑', () => edit(i - 1, 2, step, chain[i - 1]), !!job || i === 0, 'Anticipa ' + fx.w);
      button(line, '↓', () => edit(i, 2, chain[i + 1], step), !!job || i === chain.length - 1, 'Posticipa ' + fx.w);
      button(line, '×', () => edit(i, 1), !!job, 'Rimuovi ' + fx.w);
      if (fx.su) {
        const input = element(row, 'input');
        input.type = 'range';
        input.min = 0;
        input.max = 100;
        input.value = Math.round(step.n * 100);
        input.disabled = !!job;
        input.setAttribute('aria-label', fx.w + ' · da ' + fx.giu + ' a ' + fx.su);
        const value = element(row, 'output', sg.effettoValue(step.k, step.n, params));
        input.setAttribute('aria-valuetext', value.textContent);
        input.oninput = () => {
          step.n = Number(input.value) / 100;
          value.textContent = sg.effettoValue(step.k, step.n, params);
          input.setAttribute('aria-valuetext', value.textContent);
          drawing = null;
        };
        input.onkeydown = e => {
          if (e.key === 'Escape') { e.preventDefault(); cancel(); }
          if (e.key === 'Enter') { e.preventDefault(); bake(); }
        };
      }
    });
    list.scrollTop = scroll;
    if (!canBake()) element(root, 'p', 'Effetti non disponibili per questa sorgente.', 'avviso');
    if (job) element(root, 'p', 'Elaborazione in corso… Resta qui per inserire la nuova traccia. Uscendo annulli l’inserimento.', 'avviso').setAttribute('role', 'status');
    const footer = element(root, 'footer');
    button(footer, 'Annulla', cancel, !chain.length);
    button(footer, 'Tieni · Tab', bake, !canBake() || !chain.length || !!job).className = 'pieno';
  }

  function frame(now) {
    G.clear();
    const claude = document.getElementById('claude');
    const x = claude?.offsetWidth ? claude.getBoundingClientRect().right + 26 : 32;
    const w = (panel.offsetWidth ? panel.getBoundingClientRect().left : G.w - 320) - 30 - x;
    const h = G.h - 164;
    if (!source.plan || w < 100 || h < 90) return;
    const { cols, params, plan } = source;
    const hh = Math.min(115, h * 0.14);
    if (!drawing || drawing.width !== w || drawing.height !== h) {
      drawing = { ...cloud(cols, chain, params, w, hh), width: w, height: h };
    }
    const label = (y, text, color) => G.text(x, y, text, { size: 11, spacing: 1.4, color });
    // The transport is in song seconds. The cloud shows one cut, even across many loops.
    const bar = barSeconds(params.bpm);
    const inside = Number.isFinite(now) && now >= plan.da * bar && now < plan.a * bar;
    const cycle = inside && plan.modo === 'loop'
      ? Math.floor(((now / bar - plan.da) + 1e-9) / plan.lengthBars) : 0;
    const elapsed = inside ? Math.max(0, now - (plan.da + cycle * plan.lengthBars) * bar) : Infinity;
    const head = elapsed < params.durS ? drawing.end * elapsed / params.durS : null;
    const ink = store.state.playing ? TOKENS.arancio : TOKENS.crema;
    function draw(points, y, color, cursor = null) {
      for (let i = 0; i < w; i += 8) G.glyph(x + i, y, '·', TOKENS.grigio2, 10, 0.5);
      for (const g of points) {
        const played = cursor !== null && g.x <= cursor;
        G.glyph(x + g.x, y + g.dy, g.ch, played ? ink : color, g.s, g.a);
      }
      if (cursor !== null) {
        for (let dy = -hh; dy <= hh; dy += 5) G.glyph(x + cursor, y + dy, '•', TOKENS.crema, 12);
        G.glyph(x + cursor, y - hh - 6, '▼', ink, 12);
      }
    }
    const before = 88 + (chain.length ? 0.25 : 0.5) * h;
    const titleY = before - hh * 1.4 - 10;
    label(titleY, w > 440 ? 'ORIGINALE  ·  ' + range(plan.da, plan.a).toUpperCase() : 'ORIGINALE', TOKENS.testo2);
    if (Number.isFinite(now) && w > 210) {
      const loop = plan.modo === 'loop' && w > 310 ? 'LOOP ' + (cycle + 1) + '  ·  ' : '';
      const status = !inside ? 'FUORI TAGLIO' : head === null ? 'SILENZIO' : loop + elapsed.toFixed(2) + ' s';
      G.text(x + w, titleY, status, { align: 'right', size: 11, color: head === null ? TOKENS.grigio2 : ink });
    }
    draw(drawing.before, before, TOKENS.testo2, head);
    if (chain.length) {
      const after = 88 + 0.75 * h;
      label(after - hh * 1.4 - 10, w > 230 ? 'CON EFFETTI  ·  STIMA VISIVA' : 'STIMA FX', TOKENS.crema);
      draw(drawing.after, after, TOKENS.crema);
      if (drawing.end < w - 4) {
        for (let y = before - hh; y <= after + hh; y += 9) G.glyph(x + drawing.end, y, '·', TOKENS.arancio, 12, 0.8);
      }
    }
  }

  const offs = [
    store.on('change', keys => {
      if (job && keys.includes('selection') && job.selection !== selectionKey()) {
        failed('Selezione cambiata. Nessuna modifica inserita.');
      }
      if (keys.some(key => ['model', 'version', 'project'].includes(key)) &&
          (source.model !== store.state.model || source.version !== store.state.version || project !== store.state.project?.p)) load();
    }),
    store.on('jobs', onJobs),
    store.on('ascolta', refreshListen),
  ];
  store.set({ hints: 'TAB tieni gli effetti · ESC annulla o torna alla Tela' });
  load();

  return {
    frame,
    unmount() {
      active = false;
      stop();
      offs.forEach(off => off());
      root.remove();
    },
    key(e) {
      if (e.key === 'Escape') {
        if (job || chain.length) cancel();
        else back();
        return true;
      }
      if (((e.key === 'Tab' && !e.shiftKey && chain.length) || (e.key === 'Enter' && e.target?.tagName !== 'BUTTON')) && !e.metaKey && !e.ctrlKey && !e.altKey) { if (!e.repeat) bake(); return true; }
      return false;
    },
    query(text) {
      if (!actions.ask) return false;
      actions.ask(text, { tracce: [id], battute: [from, to], ambito: 'zona', vista: 'scolpisci' });
      return true;
    },
  };
}
