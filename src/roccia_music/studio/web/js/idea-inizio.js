// A project without a single note: three ways to begin instead of an empty page. app.js shows it when there is nothing
// to draw and takes it away as soon as the first version opens.
import { chatRequest } from './idea-testo.js';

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
  el.setAttribute('aria-live', 'polite');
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
    const name = project.progetto?.title || project.p.split('/').pop();
    const key = JSON.stringify([project.p, name, waiting, last?.n]);
    if (key === drawn) return;
    const focused = el.contains(document.activeElement);
    drawn = key;
    el.innerHTML = '<strong></strong><p></p>';
    const [title, text] = el.children;
    if (last) {
      title.textContent = 'Idea salvata';
      text.textContent = chatRequest({ p: project.p, title: name, n: last.n });
      return;
    }
    title.textContent = 'Da dove vuoi iniziare?';
    text.textContent = waiting ? 'La tua AI ha una richiesta aperta. Le prime note compariranno qui. Intanto puoi cominciare tu.' :
      'Racconta la base con la voce, oppure chiedila nella chat della tua AI.';
    text.classList.toggle('ii-attesa', waiting);
    const row = document.createElement('div');
    el.append(row);
    row.append(button('Registra l’idea', () => actions.recordIdea(), 'pieno punto-rec'), button('Chiedi in chat', chat));
    row.append(button('Inizia vuoto', () => actions.startEmpty()));
    if (focused) row.firstChild.focus();
  }

  async function read() {
    const p = store.state.project?.p;
    if (!p || !store.services.api?.listIdeas) return;
    const mine = ++revision;
    // The first paint after saving uses the confirmed WAV number, even if the next read is slow.
    const saved = store.services.savedIdea;
    delete store.services.savedIdea;
    const rows = saved?.project === store.state.project ? [saved] :
      await store.services.api.listIdeas(p).then((r) => r.idee, () => ideas);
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
