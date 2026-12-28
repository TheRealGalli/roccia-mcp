// Only render/export jobs belong on the canvas. Conversations stay in the menu.
import { versionLabel, escapeHtml as esc } from './model.js';

const WATCH = ['jobs', 'project', 'view'];

function elapsed(job) {
  // the server's times are local ISO strings ("inizio" only once the job has started)
  const t = typeof job.inizio === 'number' ? job.inizio * 1000 : Date.parse(job.inizio || '');
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function initClaude({ store, el }) {
  if (!el) return { render() {} };
  let timer = null;
  let folded = false;
  let previousNotice = '';

  function render() {
    const st = store.state;
    const proj = st.project;
    const jobs = (st.jobs || []).filter(j => !proj || j.p === proj.p);
    const notice = JSON.stringify([proj?.p, jobs.map(j => [j.id, j.stato])]);
    if (notice !== previousNotice) folded = false;
    previousNotice = notice;
    el.hidden = st.view === 'registra';
    const parts = [];

    if (jobs.length) {
      parts.push(`<section class="cl-blocco">
        ${jobs.map((j) => `<div class="cl-lavoro ${j.stato === 'errore' ? 'errore' : j.stato === 'fatto' ? 'fatto' : 'gira'}">
          <span class="cl-giro">${j.stato === 'fatto' ? '✓' : j.stato === 'errore' ? '✗' : '◌'}</span>
          ${esc(String(j.tipo || 'lavoro').toUpperCase())}${j.versione ? ` ${esc(versionLabel(j.versione))}` : ''} · ${esc(String(j.stato || '').toUpperCase())}${j.stato === 'in corso' ? ` · ${elapsed(j)}` : ''}
          ${j.stato === 'errore' && j.errore ? `<p class="cl-frase">${esc(j.errore)}</p>` : ''}
          ${j.tipo === 'esporta' && j.risultato ? `<p class="cl-frase">${esc(j.p)}/${esc(j.risultato.cartella)} · ${j.risultato.file} file</p>
            ${j.risultato.avvisi.map(w => `<p class="cl-nota">${esc(w)}</p>`).join('')}` : ''}
        </div>`).join('')}
      </section>`);
    }

    el.innerHTML = parts.length ? `<button class="cl-toggle" data-az="pannello" aria-expanded="${!folded}">${folded ? '＋ MOSTRA ATTIVITÀ' : '− RIDUCI'}</button>${folded ? '' : parts.join('')}` : '';
    const busy = jobs.some((j) => j.stato === 'in corso') ;
    clearTimeout(timer);
    if (busy) timer = setTimeout(render, 1000);
  }

  el.addEventListener('click', (e) => {
    if (!e.target.closest('[data-az="pannello"]')) return;
    folded = !folded;
    render();
  });

  const off = store.on('change', (keys) => {
    if (keys.some((k) => WATCH.includes(k))) render();
  });
  render();
  return {
    render,
    stop() {
      clearTimeout(timer);
      off();
    },
  };
}

export default { initClaude };
