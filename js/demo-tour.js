// The guide follows the live Studio in its isolated frame. Only the steps
// explicitly carrying an example offer to copy a request to the user's chat.
import { installation } from './portal.js';

export const chapters = [
  ['project', 'Primi passi'], ['kick', 'Beat'], ['lines', 'Righe e chat'],
  ['library', 'Suoni'], ['voice', 'Registrare'], ['doubles', 'Doppie'],
  ['mix', 'Mix'], ['master', 'Consegna'], ['finale', 'Tocca a te'],
];

export const steps = [
  ['project', 'Apri Supercastle',
    'Chiedi un beat alla tua AI e il progetto compare qui. Seleziona Supercastle. Usi lo Studio vero con un progetto temporaneo e interventi già preparati per la demo.'],
  ['setup', 'Collega la tua AI',
    'Sul computer scarica Roccia MCP sulla Scrivania. Incolla le istruzioni nella chat di un’AI con accesso ai file e al terminale. In Apri cartella scegli Roccia MCP, la cartella che contiene motore.',
    installation],
  ['kick', 'Segui la cassa',
    'Ogni punto sulla Tela è un colpo. Mentre l’AI compone, vedi le note apparire in tempo reale. In basso puoi fermare e riavviare il giro.',
    'Crea un progetto techno a 136 BPM. Parti da otto battute di cassa dritta e mostrami il giro in diretta.'],
  ['bass', 'Ascolta il basso',
    'Guarda la nuova riga. Il basso entra fra due colpi di cassa. In chat puoi descrivere il ritmo anche senza conoscere le note.',
    'Metti il basso negli spazi fra i colpi di cassa. Lascia libero il primo colpo di ogni battuta.'],
  ['music', 'Dai colore al giro',
    'Entrano gli accordi in Sol minore. Per cambiare l’atmosfera indica quale suono vuoi modificare e in quale punto.',
    'Accorcia il secondo accordo e lascia più eco sull’ultimo. Tieni il ritmo di cassa e basso.'],
  ['full', 'Dal giro al brano',
    'Ora senti sei strumenti. Per trasformare le otto battute in una canzone, descrivi in chat dove vuoi lasciare spazio e dove alzare l’energia.',
    'Espandi il giro in una strofa di sedici battute con spazio per la voce. Fai rientrare tutti gli strumenti nel ritornello. Salva una nuova versione.'],
  ['lines', 'Leggi le righe',
    'A sinistra trovi il numero di ogni riga. Qui il basso è sulla riga 04. Se cambi versione o riordini gli strumenti, controlla di nuovo i numeri prima di scrivere in chat.'],
  ['chat', 'Indica la traccia esatta',
    'Clic destro sul numero 04. Incolla in chat il riferimento con progetto, versione e ID. Poi aggiungi la richiesta. Per più righe usa Menu → Copia righe per l’AI.',
    'Modifica solo il basso della riga indicata. Nelle ultime due battute fallo rispondere alla cassa. Salva una nuova versione.'],
  ['solo', 'Isola il basso',
    'Ora senti il basso da solo. Clicca sul numero arancione per tornare al mix. Nella Tela del tuo progetto puoi aggiungere altre righe all’ascolto con un clic su ciascun numero.'],
  ['library', 'Prova una stella',
    'In Libreria passa su una stella per ascoltare quel timbro nella base. Clicca per fissare la scelta. Puoi anche chiedere un suono nuovo in chat.',
    'Crea un suono metallico con un attacco morbido e una coda corta. Aggiungilo alla Libreria e provalo sugli accordi in una nuova versione.'],
  ['constellation', 'Cambia gli strumenti',
    'Premi la nota per passare tra Musica, Solo suono e Costellazione. In Costellazione una stella cambia più strumenti insieme. Confronta Ombra e Metallo sullo stesso giro.'],
  ['save', 'Conserva una variante',
    'Nel tuo progetto clicca sul titolo per rinominare la versione. Dopo una modifica, premi il dischetto per salvarne una nuova. Annota il numero da indicare alla tua AI.'],
  ['voice', 'Prepara la voce',
    'Sulla Tela il tasto rosso prepara Voce e Doppie. Scegli la battuta da cui partire. Nella demo il microfono resta spento e ascolterai vocalizzi sintetici.'],
  ['input', 'Imposta le cuffie',
    'Nel tuo progetto premi la freccia accanto al punto rosso. Scegli microfono, canale e uscita cuffie, poi Applica. Se il browser usa l’uscita di sistema, regolala dal computer.'],
  ['start', 'Registra una frase',
    'In cuffia, premi il punto rosso e autorizza il microfono. Canta dopo il conto alla rovescia, poi scegli Ferma e tieni. Se vedi picchi rossi, abbassa il gain sulla scheda e riprova.'],
  ['takes', 'Confronta le take',
    'Ogni prova è una take. Sulla riga 07, Voce, passa da T1 a T2. Restano entrambe disponibili. Nel tuo progetto il cursore Voce accanto a Play regola solo l’ascolto in cuffia.'],
  ['doubles', 'Rinforza la voce',
    'Registra di nuovo la frase sulla riga verde Doppie per affiancarla alla voce principale. Qui cambia la take delle Doppie e ascolta come le due linee si sommano.'],
  ['comp', 'Unisci due prove',
    'La Tela parte da zero. Sulla riga Voce, T3 unisce le battute 0–3 di T1 alle 4–7 di T2. Le prime due take restano disponibili. Per un montaggio simile, salva e scrivi in chat.',
    'Monta la voce principale dalle prime quattro battute della take 1 e dalle quattro successive della take 2. Conserva entrambe le originali e salva una nuova versione.'],
  ['vocalchat', 'Dirigi le doppie',
    'Salva le take nel tuo progetto. Clic destro su 08 e incolla il riferimento in chat. Specifica quando far entrare le doppie e quali parti lasciare intatte.',
    'Sulla riga indicata tieni le doppie solo nella seconda metà del giro. Abbassale di 3 dB e lascia intatta la voce principale. Mostrami la proposta e aspetta il mio via prima di salvare una nuova versione.'],
  ['mix', 'Scolpisci il mix',
    'In Suono trascina una fascia verso l’alto o il basso per regolarne il livello. Nel tuo progetto usa le frecce accanto a Base per passare a Voce, poi scegli Principale o Doppie.',
    'Confronta le frasi della voce principale con la base. Proponimi dove ridurre gli strumenti che la coprono, senza cambiare cassa e basso. Aspetta la mia conferma prima di salvare.'],
  ['auto', 'Bilancia voce e base',
    'Premi Auto e attendi l’analisi. Lo Studio confronta la voce con la base negli stessi punti e regola i livelli. Spegni e riaccendi Auto per sentire la differenza.'],
  ['versions', 'Ritrova una versione',
    'Apri la cronologia dal numero accanto al titolo. Confronta Voce, Doppie e Montaggio. Quando chiedi il master indica titolo e versione. Alcuni effetti dell’AI si sentono solo nel render.'],
  ['master', 'Ascolta il master',
    'Menu → Render finale copia la richiesta da incollare in chat. Quando è pronto, apri il vinile della versione scelta. Trascina il bordo per spostarti nel brano.'],
  ['stems', 'Separa le parti',
    'Gli stem sono file audio separati per gruppo, prima del master. Chiedili alla tua AI specificando quali parti vuoi poter regolare separatamente.',
    'Esporta gli stem WAV prima del master, allineati dalla prima battuta. Tieni base, voce principale e doppie su gruppi separati. Conserva gli originali.'],
  ['daw', 'Prosegui in un’altra DAW',
    'Nel tuo progetto scegli Menu → Esporta file già pronti. Se appare un comando, eseguilo dal Terminale in Roccia MCP. In REAPER apri il .rpp. In FL Studio imposta il tempo e allinea i WAV da 01 alla prima battuta.',
    'Prepara il pacchetto DAW della versione scelta con stem allineati, note MIDI, master di riferimento e progetto REAPER. Indicami la cartella e i BPM.'],
  ['finale', 'La corona è tua.',
    'Tu scegli come deve suonare. Alla produzione pensa la tua AI. Copia la richiesta, cambia il ritmo o gli strumenti e incollala nella chat collegata a Roccia MCP.',
    'Con Roccia MCP crea un nuovo progetto originale in Sol minore a 136 BPM. Parti con cassa dritta e basso in levare. Aggiungi accordi scuri con eco, rullante e hi-hat. Mostrami ogni passaggio in diretta nello Studio. Salva il giro di otto battute, poi proponi una seconda Costellazione con altri strumenti sullo stesso ritmo. Lascia spazio per la mia voce.'],
];

export function chapterFor(index) {
  return chapters.findLast(([id]) => steps.findIndex(([name]) => name === id) <= index)?.[0];
}

const readOnly = new Set(['setup','save','voice','input','start','comp','versions','stems','daw']);
const noTransport = new Set(['project','setup','versions','master','daw']);
const copyTitle = id => id === 'setup' ? 'Copia istruzioni' : id === 'finale' ? 'Copia richiesta' : 'Copia esempio';
const pad = n => String(n).padStart(2, '0');
const clamp = (x, max, min = 0) => Math.max(min, Math.min(x, max));

export function spotlight(rect, width, height, padding = 7) {
  if (!rect || !(rect.width > 0 && rect.height > 0)) return null;
  const x = rect.left ?? rect.x, y = rect.top ?? rect.y;
  if (![x, y, rect.width, rect.height].every(Number.isFinite)) return null;
  const l = clamp(x - padding, width), r = clamp(x + rect.width + padding, width);
  const t = clamp(y - padding, height), b = clamp(y + rect.height + padding, height);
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
        <select data-tour="chapter" aria-label="Vai al capitolo" title="Scegli un capitolo">
          ${chapters.map(([id,label]) => `<option value="${id}">${label}</option>`).join('')}
        </select>
        <button data-tour="exit" aria-label="Chiudi demo" aria-keyshortcuts="Escape" title="Chiudi demo (Esc)">×</button>
      </div>
      <div class="dt-progress" aria-hidden="true">${chapters.map(() => '<i></i>').join('')}</div>
      <div aria-live="polite" aria-atomic="true">
        <h2 id="dt-title">Apro il progetto…</h2>
        <p id="dt-body"></p>
      </div>
      <div class="dt-example" hidden>
        <button data-tour="read" aria-controls="dt-example" aria-expanded="false">Leggi</button>
        <button data-tour="copy" aria-live="polite">Copia esempio</button>
      </div>
      <textarea id="dt-example" readonly aria-label="Richiesta da copiare in chat" hidden></textarea>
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
  const next = action('next'), back = action('back'), copy = action('copy'), chapter = action('chapter');
  const spot = find('.dt-spot'), mask = find('.dt-mask'), shade = find('.dt-shade'), panel = find('.dt-panel');
  const read = action('read'), field = find('#dt-example'), example = find('.dt-example');
  const progress = [...layer.querySelectorAll('.dt-progress i')];
  let target, tick, box, previous, index = -1;
  let closed = false, busy = false, failed = false;
  const stage = () => steps[index]?.[0];
  const canEdit = () => !busy && !failed && !readOnly.has(stage());
  const transport = () => index >= 0 && !busy && !failed && !noTransport.has(stage())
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
    const rect = el?.getBoundingClientRect?.() ?? el;
    box = spotlight(rect, innerWidth, innerHeight);
    const play = host === document.body && stage() !== 'finale' && transport();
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
    // Never open the padding around a take selector to the adjacent REC button.
    const hit = el?.matches?.('select[data-take-id]') ? spotlight(rect,innerWidth,innerHeight,0) : box;
    mask.style.clipPath = cutouts(canEdit() && hit,button);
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
    chapter.disabled = read.disabled = copy.disabled = back.disabled = next.disabled = true;
    target = null;
    const [name,title,body,request] = steps[to];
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
      example.hidden = !request;
      copy.textContent = copyTitle(name);
      field.value = area.reference ? area.reference+'\n\n'+request : request || '';
      preview(false);
      chapter.value = chapterFor(to);
      const current = chapter.selectedIndex;
      progress.forEach((bar,i) => bar.className = i<current ? 'done' : i===current ? 'now' : '');
      chapter.disabled = read.disabled = copy.disabled = false;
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
      chapter.hidden = back.hidden = example.hidden = field.hidden = true;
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
      if (el === transport() && layer.parentElement === document.body) return true;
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
    if (el === chapter) {
      e.stopPropagation();
      return;
    }
    if (e.key===' ' && layer.parentElement === document.body && transport() && !el.closest?.('button,textarea,a')) {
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

  function preview(show) {
    field.hidden = !show;
    read.setAttribute('aria-expanded',String(show));
    read.textContent = show ? 'Riduci' : 'Leggi';
  }
  read.onclick = () => preview(field.hidden);
  chapter.onchange = () => go(steps.findIndex(([id]) => id === chapter.value));
  copy.onclick = async () => {
    const [id,,,request] = steps[index];
    if (!request || busy) return;
    try {
      await navigator.clipboard.writeText(field.value);
      if (!closed && stage() === id) copy.textContent = 'Richiesta copiata ✓';
    } catch {
      if (closed || stage() !== id) return;
      preview(true);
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
