// The demo is a separate, temporary Studio session. Never send UI events to the
// user's project, even when the real Studio has a project open behind the tour.
export const steps = [
  ['project', 'Una richiesta in chat',
    '«Crea un beat scuro a 136 BPM.» Roccia MCP collega la tua AI allo Studio. Questa demo simula la produzione in un progetto temporaneo.'],
  ['kick', 'Parti dalla cassa',
    'L’AI apre il progetto e scrive i primi colpi sulla Tela. Ogni punto è una cassa. Ascolta il battito che terrà insieme gli altri strumenti.'],
  ['bass', 'Fai respirare il basso',
    '«Metti il basso fra i colpi di cassa.» Una nuova riga si accende negli spazi liberi. Durante la produzione, ogni aggiornamento dell’AI appare qui in tempo reale.'],
  ['music', 'Dai un colore al giro',
    'Arrivano gli accordi in Sol minore. Lasciali risuonare, poi prova a chiedere nella chat «Accorcia il secondo accordo e lascia più eco sull’ultimo».'],
  ['full', 'Da otto battute a un brano',
    'Ora senti sei tracce. Per espandere il giro chiedi all’AI una strofa più vuota, otto battute di attesa e il rientro di tutti gli strumenti.'],
  ['library', 'Una stella, un suono',
    'In Libreria puoi partire da un suono vicino a quello che hai in mente. Se chiedi all’AI di crearne uno nuovo e aggiungerlo alla libreria, lo ritrovi fra le stelle.'],
  ['constellation', 'Cambia gli strumenti',
    'Segui la stella degli accordi. In Costellazione gli strumenti cambiano intorno a quel timbro. Ascolta come la stessa partitura passa da Ombra a Metallo.'],
  ['voice', 'Trova il posto per la voce',
    'Sulla Tela puoi registrare una linea vocale, fare più prove e scegliere le frasi migliori. Qui vedi dove entrerà la prima take. Il microfono resta spento.'],
  ['mix', 'Ascolta il mix',
    'Auto prepara un primo bilanciamento. In Suono puoi rifinirlo o chiedere all’AI «Porta la voce più avanti e togli un po’ di basse alla base».'],
  ['versions', 'Due idee, due versioni',
    'Il dischetto salva una nuova versione. Dal numero accanto al titolo puoi riaprire la precedente e confrontare le tue scelte prima di decidere quale tenere.'],
  ['master', 'Il master sul vinile',
    'Quando hai scelto, chiedi all’AI il master di quella versione. Il vinile serve a riascoltare il risultato finale. Le tracce del progetto restano modificabili.'],
  ['finale', 'La corona è tua.',
    'Il gusto ce lo metti tu. Alla produzione ci pensa la tua AI. Copia la richiesta e incollala nella chat collegata a Roccia MCP per iniziare un brano tuo.'],
];

const prompt = 'Con Roccia MCP crea un nuovo progetto originale in Sol minore a 136 BPM. Inizia con cassa e basso in levare. Aggiungi accordi scuri con eco, rullante e hi-hat. Mostrami ogni passaggio in diretta su Studio. Salva il giro di otto battute in una prima versione, poi proponi una seconda Costellazione con altri strumenti sullo stesso ritmo. Lascia spazio alla mia voce.';
const pad = n => String(n).padStart(2, '0');
const clamp = (x, max) => Math.min(Math.max(0, x), max);

// Some targets are DOM controls, others are live regions in Studio's canvas.
export function spotlight(rect, width, height) {
  if (!rect || !(rect.width > 0 && rect.height > 0)) return null;
  const x = rect.left ?? rect.x, y = rect.top ?? rect.y;
  if (![x,y].every(Number.isFinite)) return null;
  const l = clamp(x - 7, width), r = clamp(x + rect.width + 7, width);
  const t = clamp(y - 7, height), b = clamp(y + rect.height + 7, height);
  if (r <= l || b <= t) return null;
  return {x:l, y:t, w:r-l, h:b-t};
}

const controls = `
  <div class="dt-spot" hidden aria-hidden="true"></div>
  <div class="dt-cursor" hidden aria-hidden="true">
    <svg viewBox="0 0 24 24" width="27" height="27"><path d="M3 2 21 13l-9 1-4 8Z" stroke-linejoin="round" fill="black" stroke="currentColor" stroke-width="1.6"/></svg>
    <span>AI</span>
  </div>
  <section class="dt-panel">
    <div class="dt-head">
      <span class="dt-index">Demo</span>
      <button data-tour="audio" aria-label="Audio" title="Audio" aria-pressed="true" hidden>
        <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
          <path d="M3 9h4l5-4v14l-5-4H3Z"/><path class="dt-on" d="M15 8q4 4 0 8M18 5q7 7 0 14"/><path class="dt-off" d="m15 9 6 6m-6 0 6-6"/>
        </svg>
      </button>
      <button data-tour="exit" aria-label="Chiudi demo" title="Esci dalla demo (Esc)">×</button>
    </div>
    <div class="dt-progress" aria-hidden="true">${steps.map(() => '<i></i>').join('')}</div>
    <div aria-live="polite" aria-atomic="true">
      <h2 id="dt-title">Apro il progetto…</h2>
      <p id="dt-body"></p>
    </div>
    <button data-tour="copy" aria-live="polite" hidden>Copia la richiesta per l’AI</button>
    <textarea readonly aria-label="Richiesta da copiare" hidden></textarea>
    <div class="dt-actions">
      <button data-tour="back" aria-label="Indietro" title="Indietro (←)" disabled>←</button>
      <button data-tour="auto" aria-label="Avanzamento automatico"></button>
      <button class="pieno" data-tour="next" disabled autofocus>Avanti →</button>
    </div>
  </section>`;

let active = false;
export async function startTour() {
  if (active) return;
  active = true;
  const previous = document.activeElement;
  const dialog = document.createElement('dialog');
  dialog.className = 'demo-tour';
  dialog.setAttribute('aria-label', 'Demo interattiva di Roccia MCP');
  dialog.setAttribute('aria-describedby', 'dt-body');
  dialog.innerHTML = controls;
  document.body.append(dialog);
  const find = sel => dialog.querySelector(sel);
  const action = id => find('[data-tour="'+id+'"]');
  const next = action('next'), back = action('back'), auto = action('auto'), audio = action('audio');
  const spot = find('.dt-spot'), cursor = find('.dt-cursor'), card = find('.dt-panel');
  const progress = [...dialog.querySelectorAll('.dt-progress i')];
  let session, target, tick, timer, started, remaining = 0, index = -1;
  let closed = false, busy = true, muted = false, automatic = true, failed = false;
  const last = () => index === steps.length-1;

  function frame() {
    if (closed) return;
    const elem = typeof target === 'function' ? target() : target;
    const box = spotlight(elem?.getBoundingClientRect?.() ?? elem, innerWidth, innerHeight);
    const pos = box ? [index,box.x,box.y,box.w,box.h].join(',') : '';
    if (spot.dataset.bounds !== pos) {
      spot.dataset.bounds = pos;
      spot.hidden = cursor.hidden = !box;
      dialog.classList.toggle('dt-covered', !box);
      if (box) {
        const {x,y,w,h} = box;
        Object.assign(spot.style,{left:x+'px', top:y+'px', width:w+'px', height:h+'px'});
        // Point just outside the active edge to avoid obscuring notes and labels.
        const side = [0.18,0.42,0.55,0.61,0.73,0.36,0.51,0.86,0.73,0.66,0.50,0.19][index];
        cursor.style.transform = 'translate('+clamp(x+w-4,innerWidth-52)+'px,'+clamp(y+h*side,innerHeight-42)+'px)';
      }
    }
    tick = requestAnimationFrame(frame);
  }

  function clock() {
    if (timer != null) {
      clearTimeout(timer);
      timer = null;
      remaining = Math.max(0, remaining - (performance.now() - started));
    }
    auto.setAttribute('aria-pressed',String(automatic));
    auto.textContent = last() ? 'Rivedi' : automatic ? 'Ⅱ Pausa' : '▶ Auto';
    auto.setAttribute('aria-label',last() ? 'Rivedi la demo' : 'Avanzamento automatico');
    auto.title = last() ? 'Ricomincia' : automatic ? 'Ferma i passaggi automatici' : 'Riprendi i passaggi automatici';
    const running = !closed && !busy && !failed && automatic && !last() && !document.hidden;
    dialog.classList.toggle('dt-running', running);
    if (!running) return;
    started = performance.now();
    timer = setTimeout(() => go(index+1), remaining);
  }

  function sound() {
    if (!session || closed) return;
    const play = index > 0 && !document.hidden && !muted && !failed;
    if (play) session.play()?.catch(() => {
      if (!closed && !muted) { muted = true; sound(); }
    });
    else session.pause();
    audio.setAttribute('aria-pressed', String(!muted));
    audio.title = muted ? 'Riattiva audio' : 'Disattiva audio';
  }

  function end() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    cancelAnimationFrame(tick);
    window.removeEventListener('keydown', keys, true);
    window.removeEventListener('pagehide', end);
    document.removeEventListener('visibilitychange', visibility);
    try { session?.close(); }
    finally {
      dialog.close();
      dialog.remove();
      active = false;
      const button = previous?.isConnected && previous !== document.body ? previous : document.querySelector('[data-az="demo"]');
      button?.focus({preventScroll:true});
    }
  }

  function error(err) {
    if (closed) return;
    console.error('Demo Roccia MCP', err);
    failed = true;
    target = null;
    clock(); sound();
    find('#dt-title').textContent = 'Demo non disponibile';
    find('#dt-body').textContent = 'Riapri la pagina per riprovare. I tuoi progetti restano invariati.';
    back.hidden = auto.hidden = audio.hidden = true;
    next.disabled = false;
    next.textContent = 'Chiudi';
    next.focus();
  }

  async function go(to) {
    if (closed || failed || !session || busy || to < 0 || to === index) return;
    if (to >= steps.length) return end();
    busy = true;
    clock();
    const [stage,title,body] = steps[to];
    target = null;
    try {
      const area = await session.stage(stage);
      if (closed) return;
      index = to;
      target = area;
      find('.dt-index').textContent = 'Demo · '+pad(to+1)+' / '+pad(steps.length);
      find('#dt-title').textContent = title;
      find('#dt-body').textContent = body;
      action('copy').hidden = !last();
      action('copy').textContent = 'Copia la richiesta per l’AI';
      find('textarea').hidden = true;
      remaining = Math.max(6700,body.split(/\s+/).length * 279);
      card.style.setProperty('--dt-time',remaining+'ms');
      progress.forEach((bar,i) => bar.className = i<to || last() ? 'done' : i===to ? 'now' : '');
      back.disabled = to===0;
      next.disabled = audio.hidden = false;
      next.textContent = last() ? 'Fine →' : 'Avanti →';
      if (to===0 || (back.disabled && document.activeElement===back)) next.focus({preventScroll:true});
      card.scrollTop = 0;
      sound();
      busy = false;
      clock();
    } catch (err) { error(err); }
  }

  function visibility() { clock(); sound(); }
  function keys(e) {
    e.stopPropagation();
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key==='Escape') { e.preventDefault(); end(); }
    else if (e.target?.tagName !== 'TEXTAREA' && ['ArrowLeft','ArrowRight'].includes(e.key)) {
      e.preventDefault();
      if (!e.repeat) go(index + (e.key==='ArrowRight' ? 1 : -1));
    } else if (e.key==='Tab') {
      const buttons = [...dialog.querySelectorAll('button:not([disabled]):not([hidden]),textarea:not([hidden])')];
      const at = buttons.indexOf(document.activeElement);
      e.preventDefault();
      buttons[(at+(e.shiftKey ? -1 : 1)+buttons.length)%buttons.length]?.focus();
    }
  }

  action('copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      action('copy').textContent = 'Richiesta copiata ✓';
    } catch {
      if (closed || !last()) return;
      const field = find('textarea');
      field.value = prompt;
      field.hidden = false;
      field.focus();
      field.select();
    }
  };
  action('exit').onclick = end;
  back.onclick = () => go(index-1);
  next.onclick = () => failed ? end() : go(index+1);
  audio.onclick = () => { muted = !muted; sound(); };
  auto.onclick = () => {
    if (last()) { automatic = true; go(0); }
    else { automatic = !automatic; clock(); }
  };
  dialog.addEventListener('cancel',e => { e.preventDefault(); end(); });
  dialog.addEventListener('close',end);
  window.addEventListener('keydown',keys,true);
  window.addEventListener('pagehide',end);
  document.addEventListener('visibilitychange',visibility);
  try {
    dialog.showModal();
    frame(); clock();
    const {createDemoProject} = await import('./demo-project.js');
    if (closed) return;
    session = await createDemoProject();
    if (closed) { session.close(); return; }
    busy = false;
    await go(0);
  } catch (err) { error(err); }
}
