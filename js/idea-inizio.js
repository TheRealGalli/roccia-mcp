// A project without a single note: three ways to begin instead of an empty page. app.js shows it when there is nothing
// to draw and takes it away as soon as the first version opens.
import { clock } from './idea-testo.js';

function askText(store, project) {
  const title = project.progetto?.title || project.p.split('/').pop();
  return `Usa Roccia MCP nella cartella ${store.state.folder?.nome || 'Roccia MCP'}. Il progetto “${title}” (${project.p}) è vuoto: ` +
    'componi tu la prima versione, salvala modificabile e senza render. Se serve, fammi una sola domanda prima di cominciare.\n\nLa base che voglio: ';
}

export function createStart(store) {
  const { actions } = store.services;
  const el = document.createElement('section');
  el.className = 'idea-inizio';
  el.hidden = true;
  el.setAttribute('aria-label', 'Inizia il progetto');
  document.body.append(el);
  let shown = null;
  let ideas = [];
  let drawn = '';
  let revision = 0;

  function button(label, run, css) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (css) b.className = css;
    b.onclick = run;
    return b;
  }

  async function chat() {
    try {
      await navigator.clipboard.writeText(askText(store, store.state.project));
      actions.toast('Copiato. Incollalo in chat e completa l’ultima riga.', 'ok');
    } catch { actions.toast('Il browser non mi lascia copiare. Scrivi alla tua AI il titolo del progetto e la base che vuoi.', 'errore'); }
  }

  function draw() {
    const project = store.state.project;
    if (!project) return;
    const waiting = (store.state.requests || []).some((r) => r.stato === 'aperta' && r.progetto === project.p);
    const last = ideas.at(-1);
    const server = store.services.api?.mode !== 'cartella';
    const key = JSON.stringify([project.p, waiting, last?.n, !!last?.analisi, server]);
    if (key === drawn) return;
    const focused = el.contains(document.activeElement);
    drawn = key;
    el.innerHTML = '<strong></strong><p></p><div></div>';
    const [title, text, row] = el.children;
    title.textContent = last ? `Idea ${last.n} registrata · ${clock(last.durata_s)}` : 'Da dove vuoi iniziare?';
    if (last && !server) {
      text.textContent = last.analisi ? 'La tua AI l’ha ascoltata. La prima versione comparirà qui.' :
        'Incolla la richiesta nella chat della tua AI. La prima versione comparirà qui.';
    } else if (last) text.textContent = 'Guarda cosa ho capito e costruisci la base.';
    else if (waiting) text.textContent = 'La tua AI ha una richiesta aperta: le prime note compariranno qui. Intanto puoi cominciare tu.';
    else text.textContent = 'Racconta la base con la voce, oppure chiedila nella chat della tua AI.';
    text.classList.toggle('ii-attesa', waiting || (!!last && !server));
    if (last) row.append(button('Apri l’idea', () => actions.recordIdea({ n: last.n }), 'pieno'), button('Registrane un’altra', () => actions.recordIdea(), 'punto-rec'));
    else row.append(button('Registra l’idea', () => actions.recordIdea(), 'pieno punto-rec'), button('Chiedi in chat', chat));
    row.append(button('Inizia vuoto', () => actions.startEmpty()));
    if (focused) row.firstChild.focus();
  }

  async function read() {
    const p = store.state.project?.p;
    if (!p || !store.services.api?.listIdeas) return;
    const mine = ++revision;
    const rows = await store.services.api.listIdeas(p).then((r) => r.idee, () => []);
    if (mine !== revision || p !== shown || p !== store.state.project?.p) return;
    ideas = rows;
    draw();
  }

  const offs = [
    store.on('ideas', (p) => { if (p === shown) read(); }),
    store.on('files', (paths) => { if (shown && paths?.some((f) => f.startsWith(`${shown}/references/`))) read(); }),
  ];
  return {
    show() {
      const p = store.state.project?.p;
      if (p !== shown) { shown = p; ideas = []; drawn = ''; read(); }
      draw();
      if (!el.hidden) return;
      el.hidden = false;
      if (document.activeElement === document.body) el.querySelector('button')?.focus({ preventScroll: true });
    },
    hide() {
      el.hidden = true;
      shown = null;
      ideas = [];
      ++revision;
    },
    get visible() { return !el.hidden; },
    remove() { ++revision; for (const off of offs) off(); el.remove(); },
  };
}
