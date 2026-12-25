// The Studio running inside the demo frame owns the project and every control.
// The guide follows its live DOM and canvas geometry, even across a redraw.
export const steps = [
  ['project', 'Parti dalla chat',
    'Chiedi un beat in chat e la tua AI crea il progetto qui. Seleziona Supercastle per entrare nello Studio. In questa demo il progetto è temporaneo e gli interventi dell’AI sono già pronti.'],
  ['kick', 'Segui la cassa',
    'Ogni punto sulla Tela è un colpo di cassa. Quando lavori con la tua AI vedi le note arrivare in tempo reale. Usa il tasto in basso per fermare e riprendere il giro a 136 BPM.'],
  ['bass', 'Lascia spazio al basso',
    '«Metti il basso fra i colpi di cassa.» Segui la nuova riga. Le note entrano in levare, così i due strumenti si distinguono anche quando suonano forte.'],
  ['music', 'Dai un colore al giro',
    'Entrano gli accordi in Sol minore. Per cambiare l’atmosfera puoi chiedere nella chat «Accorcia il secondo accordo e lascia più eco sull’ultimo».'],
  ['full', 'Costruisci il brano',
    'Ora senti sei tracce in otto battute. Per sviluppare il giro chiedi all’AI una strofa più vuota, quattro battute di attesa e il rientro di tutti gli strumenti.'],
  ['library', 'Una stella, un suono',
    'Passa su una stella per ascoltare il suono. Fai clic per sceglierlo. Puoi anche chiedere all’AI di creare un timbro nuovo e aggiungerlo alla Libreria. Lo ritroverai qui.'],
  ['constellation', 'Stesse note, altri strumenti',
    'Ascolta come cambia lo stesso giro da Ombra a Metallo. Premi il pulsante per passare dalla musica al suono singolo e poi all’intera Costellazione.'],
  ['voice', 'Dai spazio alla voce',
    'Sulla Tela puoi registrare più volte la stessa frase e tenere le parti migliori. Qui vedi dove entrerà la voce. Nella demo il microfono resta spento.'],
  ['mix', 'Ascolta il mix',
    'Auto prepara un primo bilanciamento. In Suono puoi rifinirlo o chiedere all’AI «Porta la voce più avanti e togli un po’ di basse alla base».'],
  ['versions', 'Confronta due versioni',
    'Il dischetto salva una nuova versione. Dal numero accanto al titolo puoi riaprire la precedente e confrontare le tue scelte prima di decidere quale tenere.'],
  ['master', 'Il master sul vinile',
    'Chiedi all’AI il master della versione scelta. Trascina il bordo del vinile per riascoltare un punto preciso. Le tracce del progetto restano modificabili.'],
  ['finale', 'La corona è tua.',
    'Tu scegli come deve suonare. Alla produzione pensa la tua AI. Copia questa richiesta nella chat collegata a Roccia MCP e cambiala finché il beat ti somiglia.'],
];

const prompt = 'Con Roccia MCP crea un nuovo progetto originale in Sol minore a 136 BPM. Inizia con cassa e basso in levare. Aggiungi accordi scuri con eco, rullante e hi-hat. Mostrami ogni passaggio in diretta su Studio. Salva il giro di otto battute in una prima versione, poi proponi una seconda Costellazione con altri strumenti sullo stesso ritmo. Lascia spazio alla mia voce.';
const pad = n => String(n).padStart(2, '0');
const clamp = (x, max, min = 0) => Math.max(min, Math.min(x, max));

export function spotlight(rect, width, height) {
  if (!rect || !(rect.width > 0 && rect.height > 0)) return null;
  const x = rect.left ?? rect.x, y = rect.top ?? rect.y;
  if (![x, y, rect.width, rect.height].every(Number.isFinite)) return null;
  const l = clamp(x - 7, width), r = clamp(x + rect.width + 7, width);
  const t = clamp(y - 7, height), b = clamp(y + rect.height + 7, height);
  if (r <= l || b <= t) return null;
  return {x:l, y:t, w:r-l, h:b-t};
}

// Prefer an unobstructed side of the control. On very small screens, choose
// the edge that leaves most of the highlighted area visible.
export function positionCard(box, width, height, w, h) {
  const edge = 12, gap = 16;
  if (!box) return {x:(width-w)/2, y:(height-h)/2, arrow:'none'};
  const cx = box.x + box.w/2, cy = box.y + box.h/2;
  const minX = edge, maxX = width-w-edge, minY = edge, maxY = height-h-edge;
  const options = [
    {x:cx-w/2, y:box.y+box.h+gap, arrow:'top', room:maxY-box.y-box.h-gap},
    {x:cx-w/2, y:box.y-h-gap, arrow:'bottom', room:box.y-h-gap-edge},
    {x:box.x+box.w+gap, y:cy-h/2, arrow:'left', room:maxX-box.x-box.w-gap},
    {x:box.x-w-gap, y:cy-h/2, arrow:'right', room:box.x-w-gap-edge},
  ];
  const best = options.find(o => o.room >= 0) || options.sort((a,b) => b.room-a.room)[0];
  const x = clamp(best.x,maxX,minX), y = clamp(best.y,maxY,minY);
  return {x, y, arrow:best.room < 0 ? 'none' : best.arrow,
    ax:clamp(cx-x,w-24,24), ay:clamp(cy-y,h-24,24)};
}

function cutouts(...rects) {
  const holes = rects.filter(Boolean);
  return holes.length ? 'polygon(evenodd,0 0,100% 0,100% 100%,0 100%,0 0' +
    holes.map(({x,y,w,h}) => `,${x}px ${y}px,${x+w}px ${y}px,${x+w}px ${y+h}px,${x}px ${y+h}px,${x}px ${y}px,0 0`).join('') + ')' : '';
}

const controls = `
  <div class="dt-shade" aria-hidden="true"></div>
  <div class="dt-mask" aria-hidden="true"></div>
  <div class="dt-spot" hidden aria-hidden="true"></div>
  <section class="dt-panel" role="dialog" aria-labelledby="dt-title" aria-describedby="dt-body">
    <div class="dt-card">
      <div class="dt-head">
        <span class="dt-index">Demo</span>
        <button data-tour="exit" aria-label="Chiudi demo" aria-keyshortcuts="Escape" title="Chiudi demo (Esc)">×</button>
      </div>
      <div class="dt-progress" aria-hidden="true">${steps.map(() => '<i></i>').join('')}</div>
      <div aria-live="polite" aria-atomic="true">
        <h2 id="dt-title">Apro il progetto…</h2>
        <p id="dt-body"></p>
      </div>
      <button data-tour="copy" aria-live="polite" hidden>Copia la richiesta per l’AI</button>
      <textarea readonly aria-label="Richiesta da copiare" hidden></textarea>
      <div class="dt-actions">
        <button data-tour="back" aria-keyshortcuts="ArrowLeft" title="Indietro (←)" disabled>← Indietro</button>
        <button class="pieno" data-tour="next" aria-keyshortcuts="ArrowRight" title="Avanti (→)" disabled>Avanti →</button>
      </div>
    </div>
  </section>`;

const focusable = 'button,a[href],input,textarea,select,[tabindex],[contenteditable="true"]';

export async function startTour({stop}) {
  if (document.querySelector('.demo-tour')) return;
  const {showStep, disposeSteps} = await import('./demo-steps.js');
  const layer = document.createElement('div');
  layer.className = 'demo-tour';
  layer.innerHTML = controls;
  const find = sel => layer.querySelector(sel);
  const action = id => find('[data-tour="'+id+'"]');
  const next = action('next'), back = action('back'), copy = action('copy');
  const spot = find('.dt-spot'), mask = find('.dt-mask'), shade = find('.dt-shade'), panel = find('.dt-panel');
  const progress = [...layer.querySelectorAll('.dt-progress i')];
  let target, tick, box, previous, index = -1;
  let closed = false, busy = false, failed = false;
  const stage = () => steps[index]?.[0];
  const canEdit = () => !busy && !failed && !['voice','versions'].includes(stage());
  const transport = () => index >= 0 && !busy && !failed && !['project','versions','master'].includes(stage())
    ? document.querySelector('.hud-play') : null;

  function layout() {
    // When Studio opens a native dialog the rest of the DOM becomes inert.
    // Keep the guide inside the active top layer, with viewport coordinates.
    const host = [...document.querySelectorAll('dialog[open]')].at(-1) || document.body;
    if (layer.parentElement !== host) {
      host.append(layer);
      if (host !== document.body && layer.showPopover) {
        layer.popover = 'manual';
        layer.showPopover();
      } else layer.removeAttribute('popover');
      previous = '';
    }
    if (busy && index >= 0) return;
    const el = target?.();
    box = spotlight(el?.getBoundingClientRect?.() ?? el, innerWidth, innerHeight);
    const play = stage() !== 'finale' && transport();
    const button = play && spotlight(play.getBoundingClientRect(),innerWidth,innerHeight);
    const w = panel.offsetWidth, h = panel.offsetHeight;
    const key = [index,busy,innerWidth,innerHeight,w,h,box?.x,box?.y,box?.w,box?.h,button?.x,button?.y].join(',');
    if (key === previous) return;
    previous = key;
    spot.hidden = !box;
    if (box) {
      const {x,y,w,h} = box;
      Object.assign(spot.style,{left:x+'px', top:y+'px', width:w+'px', height:h+'px'});
    }
    // A real opening in the hit-test mask gives access to Studio and Play.
    // The voice and version previews must not start a take or delete a file.
    shade.style.clipPath = cutouts(box,button);
    mask.style.clipPath = canEdit() ? shade.style.clipPath : cutouts(button);
    const p = positionCard(box,innerWidth,innerHeight,w,h);
    panel.style.left = p.x+'px';
    panel.style.top = p.y+'px';
    panel.style.setProperty('--ax',(p.ax ?? 0)+'px');
    panel.style.setProperty('--ay',(p.ay ?? 0)+'px');
    panel.dataset.arrow = p.arrow;
  }

  function follow() {
    if (closed) return;
    layout();
    tick = requestAnimationFrame(follow);
  }

  function end() {
    if (closed) return;
    closed = true;
    cancelAnimationFrame(tick);
    window.removeEventListener('click',openProject,true);
    window.removeEventListener('keydown', keys, true);
    window.removeEventListener('pagehide', end);
    layer.remove();
    try { disposeSteps(); } finally { stop(); }
  }

  async function go(to) {
    if (closed || busy || failed || to < 0 || to === index) return;
    if (to >= steps.length) return end();
    busy = true;
    panel.setAttribute('aria-busy','true');
    mask.style.clipPath = '';
    back.disabled = next.disabled = true;
    target = null;
    const [name,title,body] = steps[to];
    const last = to === steps.length-1;
    try {
      const area = await showStep(name);
      if (closed) return;
      index = to;
      layer.dataset.stage = name;
      target = area.target;
      find('.dt-index').textContent = 'Demo · '+pad(to+1)+' / '+pad(steps.length);
      find('#dt-title').textContent = title;
      find('#dt-body').textContent = body;
      copy.hidden = !last;
      copy.textContent = 'Copia la richiesta per l’AI';
      find('textarea').hidden = true;
      progress.forEach((bar,i) => bar.className = i<to ? 'done' : i===to ? 'now' : '');
      back.disabled = to===0;
      next.textContent = last ? 'Fine →' : 'Avanti →';
      next.title = last ? 'Fine (→)' : 'Avanti (→)';
    } catch (err) {
      if (closed) return;
      console.error('Demo Roccia MCP', err);
      failed = true;
      target = null;
      find('#dt-title').textContent = 'Demo non disponibile';
      find('#dt-body').textContent = 'Chiudi la demo e riaprila per riprovare. I tuoi progetti restano invariati.';
      back.hidden = copy.hidden = find('textarea').hidden = true;
      next.textContent = next.title = 'Chiudi';
    }
    next.disabled = busy = false;
    panel.removeAttribute('aria-busy');
    find('.dt-card').scrollTop = 0;
    layout();
    next.focus({preventScroll:true});
  }

  function tabStops() {
    return [...document.querySelectorAll(focusable)].filter(el => {
      if (el.tabIndex < 0 || el.disabled || !el.getClientRects().length) return false;
      if (layer.contains(el)) return true;
      if (el === transport()) return true;
      if (!box || !canEdit()) return false;
      const rect = el.getBoundingClientRect();
      const x = rect.left+rect.width/2, y = rect.top+rect.height/2;
      return x>=box.x && x<=box.x+box.w && y>=box.y && y<=box.y+box.h &&
        el.contains(document.elementFromPoint(x,y));
    });
  }

  function keys(e) {
    if (e.isComposing) return;
    if (e.key==='Escape') {
      e.stopPropagation();
      e.preventDefault();
      return end();
    }
    if (e.key==='Tab') {
      e.stopPropagation();
      e.preventDefault();
      const all = tabStops(), at = all.indexOf(document.activeElement);
      all[(at+(e.shiftKey ? -1 : 1)+all.length)%all.length]?.focus();
      return;
    }
    // Keep native keyboard editing and slider shortcuts. Don't send global
    // app shortcuts (record, delete, switch view...) into the guided project.
    const el = e.target;
    if (el.closest?.('input,textarea,select,[contenteditable=true],[role=slider]') && !layer.contains(el)) return;
    if (e.key===' ' && transport() && !el.closest?.('button,textarea,a')) {
      e.stopPropagation();
      e.preventDefault();
      if (!e.repeat) transport().click();
      return;
    }
    e.stopPropagation();
    if (e.altKey || e.ctrlKey || e.metaKey || e.target.tagName === 'TEXTAREA') return;
    if (['ArrowLeft','ArrowRight'].includes(e.key)) {
      e.preventDefault();
      if (!e.repeat) go(index + (e.key==='ArrowRight' ? 1 : -1));
    }
  }

  function openProject(e) {
    if (stage() !== 'project' || !e.target.closest?.('#avvio .av-brano')) return;
    e.stopPropagation();
    e.preventDefault();
    go(1);
  }

  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      copy.textContent = 'Richiesta copiata ✓';
    } catch {
      if (closed || index !== steps.length-1) return;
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
  window.addEventListener('click',openProject,true);
  window.addEventListener('keydown',keys,true);
  window.addEventListener('pagehide',end);
  follow();
  await go(0);
}
