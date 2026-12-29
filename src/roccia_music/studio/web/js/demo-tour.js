import { t } from './lingua.js';
// The guide runs only inside the isolated demo frame.
export const steps = [
  ['project', t('Prova Supercastle','Try Supercastle'),
    t('Non ti serve una cartella. Questo progetto è temporaneo e si chiude con la demo. Seleziona Supercastle o premi Avanti.',
      'You can start without a folder. This temporary project disappears when you close the demo. Select Supercastle or click Next.')],
  ['setup', t('Un brano, più versioni','One song, several versions'),
    t('Qui ritrovi le versioni dello stesso brano. Partiamo dalla prima e ascoltiamo cosa cambia aggiungendo uno strumento alla volta.',
      'All versions of a song live here. Start with the first and listen as each instrument joins the loop.')],
  ['kick', t('Segui la cassa','Follow the kick'),
    t('Ogni punto sulla Tela è un colpo. Mentre l’AI compone, vedi le note apparire in tempo reale. In basso puoi fermare e riavviare il giro.',
      'Each dot on the Canvas is a hit. Watch the notes appear as your AI writes them. Use the controls at the bottom to pause and restart the loop.')],
  ['bass', t('Ascolta il basso','Listen for the bass'),
    t('Guarda la nuova riga. Il basso entra fra due colpi di cassa. In chat puoi descrivere il ritmo anche senza conoscere le note.',
      'Watch the new row. The bass comes in between two kick hits. Describe the rhythm in chat even if you don’t know the notes.')],
  ['music', t('Dai colore al giro','Color the loop'),
    t('Entrano gli accordi in Sol minore. Per cambiare l’atmosfera indica quale suono vuoi modificare e in quale punto.',
      'Here come the G minor chords. To change the mood, tell your AI which sound to change and where.')],
  ['full', t('Dal giro al brano','From loop to song'),
    t('Ora senti sei strumenti. Per trasformare le otto battute in una canzone, descrivi in chat dove vuoi lasciare spazio e dove alzare l’energia.',
      'Now you hear six instruments. To turn these eight bars into a song, tell your AI where to leave space and where to build energy.')],
  ['lines', t('Leggi le righe','Find a row'),
    t('A sinistra trovi il numero di ogni riga. Qui il basso è sulla riga 04. Se cambi versione o riordini gli strumenti, controlla di nuovo i numeri prima di scrivere in chat.',
      'Each row has a number on the left. The bass is on row 04 here. Check the numbers again before you chat if you switch versions or reorder tracks.')],
  ['chat', t('Indica la traccia esatta','Point to a track'),
    t('Fai clic destro sul numero 04 per copiare il riferimento al basso. Nel tuo progetto incollalo in chat e chiedi, per esempio, di accorciare solo le ultime due note.',
      'Right-click 04 to copy the bass reference. In your own project, paste it into chat and ask your AI to shorten just the last two notes.')],
  ['solo', t('Isola il basso','Solo the bass'),
    t('Ora senti il basso da solo. Clicca sul numero arancione per tornare al mix. Nella Tela del tuo progetto puoi aggiungere altre righe all’ascolto con un clic su ciascun numero.',
      'Now you hear just the bass. Click the orange number to hear the full mix. On your own Canvas, click more row numbers to hear those tracks together.')],
  ['library', t('Prova una stella','Try a star'),
    t('In Libreria passa su più stelle per confrontare i timbri nella base. Clicca per fermare l’anteprima su una stella. Nel tuo progetto premi Tab per tenere il suono o Esc per annullare.',
      'In Library, hover over several stars to compare sounds in the mix. Click to pin a preview. In your own project, press Tab to keep the sound or Esc to cancel.')],
  ['constellation', t('Cambia gli strumenti','Swap instruments'),
    t('Premi la nota per passare tra Musica, Solo suono e Costellazione. In Costellazione una stella cambia più strumenti insieme. Confronta Ombra e Metallo sullo stesso giro.',
      'Click the music note to switch between Music, Solo sound and Constellation. In Constellation, one star changes several instruments. Compare Shadow and Metal on the same loop.')],
  ['save', t('Conserva una variante','Keep a variation'),
    t('Nel tuo progetto clicca sul titolo per rinominare la versione. Dopo una modifica, premi il dischetto per salvarne una nuova. Annota il numero da indicare alla tua AI.',
      'In your own project, click the title to rename a version. After an edit, click the floppy disk to save a new one. Use its number when talking to your AI.')],
  ['voice', t('Prepara la voce','Set up vocals'),
    t('Sulla Tela il tasto rosso prepara Voce e Doppie. Scegli la battuta da cui partire. Nella demo il microfono resta spento e ascolterai vocalizzi sintetici.',
      'On the Canvas, the red button prepares Voice and Doubles. Choose your starting bar. The demo keeps your microphone off and plays synthetic vocals.')],
  ['input', t('Imposta le cuffie','Set up headphones'),
    t('Nel tuo progetto premi la freccia accanto al punto rosso. Scegli microfono, canale e uscita cuffie, poi Applica. Se il browser usa l’uscita di sistema, regolala dal computer.',
      'In your own project, click the arrow beside the red dot. Choose your microphone, channel and headphone output, then click Apply. Adjust the system output on your computer if your browser uses it.')],
  ['start', t('Registra una frase','Record a line'),
    t('In cuffia, premi il punto rosso e autorizza il microfono. Canta dopo il conto alla rovescia, poi scegli Ferma e tieni. Se vedi picchi rossi, abbassa il gain sulla scheda e riprova.',
      'Put on headphones, click the red dot and allow microphone access. Sing after the count-in, then click Stop and keep. If peaks turn red, turn down the input gain and try again.')],
  ['takes', t('Confronta le take','Compare takes'),
    t('Ogni prova è una take. Sulla riga 07, Voce, passa da T1 a T2. Restano entrambe disponibili. Nel tuo progetto il cursore Voce accanto a Play regola solo l’ascolto in cuffia.',
      'Each recording is a take. On Voice, row 07, switch from T1 to T2. You can keep both. In your own project, the Voice slider next to Play adjusts your headphone mix.')],
  ['doubles', t('Rinforza la voce','Double your vocals'),
    t('Registra di nuovo la frase sulla riga verde Doppie per affiancarla alla voce principale. Qui cambia la take delle Doppie e ascolta come le due linee si sommano.',
      'Sing the line again on the green Doubles row to back up your lead vocal. Here, switch the Doubles take and hear how the voices blend.')],
  ['comp', t('Unisci due prove','Combine two takes'),
    t('La Tela parte da zero. Sulla riga Voce, T3 unisce le battute 0–3 di T1 alle 4–7 di T2. Le prime due take restano disponibili. Per un montaggio simile, salva e scrivi in chat.',
      'The Canvas counts from zero. On the Voice row, T3 combines bars 0–3 of T1 with bars 4–7 of T2. Both originals are still available. Save and ask in chat to try this yourself.')],
  ['vocalchat', t('Dirigi le doppie','Direct the doubles'),
    t('Nel tuo progetto fai clic destro su 08 e incolla il riferimento in chat. Puoi chiedere di far entrare le doppie a metà giro o di trasformarle in un synth con il vocoder.',
      'In your project, right-click 08 and paste the reference into chat. Ask for the doubles to come in halfway through the loop or turn them into a synth with a vocoder.')],
  ['mix', t('Scolpisci il mix','Shape the mix'),
    t('In Suono trascina una fascia verso l’alto o il basso per regolarne il livello. Nel tuo progetto usa le frecce accanto a Base per passare a Voce, poi scegli Principale o Doppie.',
      'In Sound, drag a band up or down to change its level. In your own project, use the arrows next to Backing to switch to Voice, then choose Main or Doubles.')],
  ['auto', t('Bilancia voce e base','Balance the vocals'),
    t('Premi Auto e attendi l’analisi. Lo Studio confronta la voce con la base negli stessi punti e regola i livelli. Spegni e riaccendi Auto per sentire la differenza.',
      'Click Auto and wait for the analysis. Studio compares vocals and backing at the same points in the song and adjusts their levels. Toggle Auto to hear the difference.')],
  ['versions', t('Ritrova una versione','Find a version'),
    t('Dal numero accanto al titolo puoi riaprire una versione. Confronta Voce, Doppie e Montaggio. Per il master scegli la versione che vuoi tenere.',
      'Click the number beside the title to reopen a version. Compare Voice, Doubles and Comp. Pick the version you want to master.')],
  ['master', t('Ascolta il master','Play your master'),
    t('Quando il master è pronto, compare il vinile accanto al titolo. Qui trascina il bordo del vinile per spostarti nel brano.',
      'When the master is ready, a vinyl record appears beside the title. Here, drag its edge to skip through the song.')],
  ['stems', t('Separa le parti','Separate the parts'),
    t('Gli stem sono file audio separati per gruppo, prima del master. Chiedili alla tua AI specificando quali parti vuoi poter regolare separatamente.',
      'Stems are separate audio files for groups of tracks before mastering. Ask your AI for stems and say which parts you want to adjust separately.')],
  ['daw', t('Prosegui in un’altra DAW','Open in another DAW'),
    t('Nel tuo progetto scegli Menu → Esporta file già pronti. Se appare un comando, eseguilo dal Terminale in Roccia MCP. In REAPER apri il .rpp. In FL Studio imposta il tempo e allinea i WAV da 01 alla prima battuta.',
      'In your own project, choose Menu → Export ready files. If a command appears, run it from the Roccia MCP folder in your terminal. In REAPER, open the .rpp. In FL Studio, set the tempo and line up the WAVs starting with 01 at bar one.')],
  ['finale', t('Ora crea il tuo brano','Make your own song'),
    t('Premi Fine per tornare alla schermata iniziale. Scarica Roccia MCP e chiedi a Claude di installarlo e creare il tuo primo brano. Con Apri cartella scegli Roccia MCP per vederlo in I tuoi progetti.',
      'Click Finish to go back. Download Roccia MCP and ask Claude to install it and make your first song. Choose Open folder and select Roccia MCP to see the song under Your projects.')],
];

const readOnly = new Set(['setup','save','voice','input','start','comp','versions','stems','daw']);
const noTransport = new Set(['project','setup','versions','master','daw','finale']);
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
        <button data-tour="exit" aria-label="${t('Chiudi demo','Close demo')}" aria-keyshortcuts="Escape" title="${t('Chiudi demo','Close demo')} (Esc)">×</button>
      </div>
      <div class="dt-progress" aria-hidden="true"><i></i></div>
      <div aria-live="polite" aria-atomic="true">
        <h2 id="dt-title">${t('Apro il progetto…','Opening project…')}</h2>
        <p id="dt-body"></p>
      </div>
      <div class="dt-actions">
        <button data-tour="back" aria-keyshortcuts="ArrowLeft" title="${t('Indietro','Back')} (←)" disabled>← ${t('Indietro','Back')}</button>
        <button class="pieno" data-tour="next" aria-keyshortcuts="ArrowRight" title="${t('Avanti','Next')} (→)" disabled>${t('Avanti','Next')} →</button>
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
  const next = action('next'), back = action('back');
  const spot = find('.dt-spot'), mask = find('.dt-mask'), shade = find('.dt-shade'), panel = find('.dt-panel');
  const progress = find('.dt-progress i');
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
    const play = host === document.body && transport();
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
      progress.style.width = (to+1)*100/steps.length+'%';
      back.disabled = to===0;
      next.textContent = last ? t('Fine →','Finish →') : t('Avanti →','Next →');
      next.title = last ? t('Fine (→)','Finish (→)') : t('Avanti (→)','Next (→)');
    } catch (err) {
      if (closed) return;
      console.error('Demo Roccia MCP', err);
      failed = true;
      target = null;
      find('#dt-title').textContent = t('Demo non disponibile','Demo unavailable');
      find('#dt-body').textContent = t('Chiudi la demo e riaprila per riprovare. I tuoi progetti restano invariati.','Close the demo and reopen it to try again. Your projects are unchanged.');
      back.hidden = true;
      next.textContent = next.title = t('Chiudi','Close');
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

  action('exit').onclick = end;
  back.onclick = () => go(index-1);
  next.onclick = () => failed ? end() : go(index+1);
  window.addEventListener('click',openProject,true);
  window.addEventListener('keydown',keys,true);
  window.addEventListener('pagehide',end);
  follow();
  await go(0);
}
