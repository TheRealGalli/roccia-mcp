// Requests, replies and jobs. Version changes follow the project watcher.

import { versionLabel, barsLabel, escapeHtml as esc } from './model.js';

const WATCH = ['requests', 'jobs', 'project', 'version', 'base', 'diff', 'dirty', 'model', 'view'];

function elapsed(job) {
  // the server's times are local ISO strings ("inizio" only once the job has started)
  const t = typeof job.inizio === 'number' ? job.inizio * 1000 : Date.parse(job.inizio || '');
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function contextLine(c) {
  if (!c) return '';
  const bits = [];
  if (Number.isFinite(c.secondi)) bits.push(c.secondi.toFixed(1) + ' s');
  if (c.tracce && c.tracce.length) bits.push(c.tracce.join(', '));
  if (c.battute) bits.push(`battute ${barsLabel(c.battute)}`);
  if (c.colpi && c.colpi.length) bits.push(c.colpi.length === 1 ? '1 colpo' : `${c.colpi.length} colpi`);
  else if (c.cella && c.cella.battuta !== undefined) bits.push(`battuta ${c.cella.battuta} passo ${c.cella.passo}`);
  return bits.join(' · ');
}

export function initClaude({ store, actions, el }) {
  if (!el) return { render() {} };
  let timer = null;
  let folded = false;
  let previousNotice = '';

  function render() {
    const st = store.state;
    const proj = st.project;
    const now = Date.now();
    const reqs = (st.requests || []).filter((r) => !proj || !r.progetto || r.progetto === proj.p);
    const open = reqs.filter((r) => r.stato === 'aperta');
    const answered = reqs.filter((r) => r.stato === 'fatta' && r._finoA && r._finoA > now);
    const jobs = (st.jobs || []).filter(j => !proj || j.p === proj.p);
    const notice = JSON.stringify([proj?.p, open.map(q => q.id), answered.map(q => q.id),
      jobs.map(j => [j.id, j.stato])]);
    if (notice !== previousNotice) folded = false;
    previousNotice = notice;
    el.hidden = st.view === 'registra';
    const parts = [];

    if (open.length) {
      parts.push(`<section class="cl-blocco blu">
        <div class="cl-etichetta">● ${open.length === 1 ? 'UNA RICHIESTA' : `${open.length} RICHIESTE`} ALL’AI</div>
        ${open.map((r) => `<div class="cl-richiesta">
          <p class="cl-frase">${esc(r.testo)}</p>
          ${contextLine(r.contesto) ? `<span class="cl-ctx">${esc(contextLine(r.contesto))}</span>` : ''}
          ${store.services.api?.propose ? `<button class="cl-chat" data-az="chat" data-id="${esc(r.id)}">Usa in chat ↗</button>` : ''}
          <button class="cl-x" data-az="annulla" data-id="${esc(r.id)}" title="annulla la richiesta" aria-label="annulla la richiesta">✗</button>
        </div>`).join('')}
      </section>`);
    }

    for (const r of answered) {
      parts.push(`<section class="cl-blocco blu cl-risposta">
        <div class="cl-etichetta">✓ RISPOSTA AI</div>
        <p class="cl-frase">${esc(r.risposta || r.testo)}</p>
        ${r.versione_risposta && r.versione_risposta !== st.version
          ? `<button data-az="versione" data-v="${esc(r.versione_risposta)}">${esc(versionLabel(r.versione_risposta))}</button>` : ''}
      </section>`);
    }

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
    const needTick = busy || answered.length;
    clearTimeout(timer);
    if (needTick) timer = setTimeout(render, busy ? 1000 : 30000);
  }

  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-az]');
    if (!b || !el.contains(b)) return;
    const az = b.dataset.az;
    const id = b.dataset.id;
    switch (az) {
      case 'pannello':
        folded = !folded;
        render();
        break;
      case 'chat': {
        const request = store.state.requests.find(r => r.id === id);
        try {
          const { openChat } = await import('./chat.js');
          await openChat(store, request);
        } catch (error) {
          actions.toast(error.message, 'errore');
        }
        break;
      }
      case 'annulla':
        await actions.cancelRequest(id);
        break;
      default:
    }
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
