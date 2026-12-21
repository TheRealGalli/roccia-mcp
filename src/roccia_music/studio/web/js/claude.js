// Roccia Studio: the Claude panel (#claude, left edge). Small, and empty when there is nothing:
// open requests (blue, ✗ cancels), answers (for a few minutes), Claude's proposals (TIENI TUTTO / UNA ALLA VOLTA /
// RIFIUTA, with the tracks Claude changed or deleted), running jobs. Everything here comes from store.state and goes
// back through store.services.actions.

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

function changeLine(d) {
  if (d.isNew) return 'nuova';
  const bits = [];
  if (d.added.length) bits.push(`+${d.added.length}`);
  if (d.removed.length) bits.push(`−${d.removed.length}`);
  if (d.sound) bits.push('suono');
  if (d.params.length) bits.push(d.params.join(' '));
  return bits.join(' · ');
}

export function initClaude({ store, actions, el }) {
  if (!el) return { render() {} };
  const ui = { version: null, una: false, scelte: new Map(), guarda: false };
  let timer = null;
  let folded = false;
  let previousNotice = '';

  function render() {
    const st = store.state;
    const proj = st.project;
    const now = Date.now();
    if (ui.version !== st.version) {
      ui.version = st.version;
      ui.una = false;
      ui.scelte = new Map();
      ui.guarda = false;
    }
    const reqs = (st.requests || []).filter((r) => !proj || !r.progetto || r.progetto === proj.p);
    const open = reqs.filter((r) => r.stato === 'aperta');
    const answered = reqs.filter((r) => r.stato === 'fatta' && r._finoA && r._finoA > now);
    const pending = (actions.proposals && actions.proposals()) || [];
    const shown = !!(actions.isProposal && actions.isProposal(st.version));
    const jobs = (st.jobs || []).filter(j => !proj || j.p === proj.p);
    const notice = JSON.stringify([proj?.p, open.map(q => q.id), answered.map(q => q.id), pending.map(v => v.nome),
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

    if (pending.length && shown && st.diff) {
      const d = st.diff;
      const ids = Object.keys(d.tracks);
      const all = [...ids, ...d.gone];
      const first = !st.base || !st.base.tracks.length;
      const n = pending.length;
      const sotto = first
        ? `${versionLabel(st.version)} · PRIMA BOZZA · ${ids.length} TRACCE`
        : `${versionLabel(st.version)} · ${all.length} ${all.length === 1 ? 'TRACCIA CAMBIATA' : 'TRACCE CAMBIATE'}`;
      let lista = '';
      if (ui.una) {
        const row = (id, cosa, tolta) => {
          const c = ui.scelte.get(id);
          return `<li class="${tolta ? 'tolta' : ''}${c === true ? ' si' : c === false ? ' no' : ''}">
            <button class="cl-nome" data-az="seleziona" data-id="${esc(id)}">${esc(id)}</button>
            <span class="cl-cosa">${esc(cosa)}</span>
            <button class="cl-ok" data-az="si" data-id="${esc(id)}" aria-label="tieni ${esc(id)}">✓</button>
            <button class="cl-x" data-az="no" data-id="${esc(id)}" aria-label="lascia ${esc(id)}">✗</button>
          </li>`;
        };
        const yes = all.filter((id) => ui.scelte.get(id) === true).length;
        lista = `<ul class="cl-tracce">${ids.map((id) => row(id, changeLine(d.tracks[id]), false)).join('')}${d.gone.map((id) => row(id, 'tolta', true)).join('')}</ul>
          ${d.globals.length ? `<p class="cl-nota">tempo, bus e master restano quelli tenuti: per quelli serve TIENI TUTTO</p>` : ''}
          <div class="cl-bottoni"><button data-az="conferma" class="pieno">TIENI LE ✓ (${yes})</button><button data-az="chiudi-una">INDIETRO</button></div>`;
      } else if (d.gone.length) {
        lista = `<p class="cl-tolte">TOLTE DALL’AI: ${d.gone.map(esc).join(', ')}</p>`;
      }
      parts.push(`<section class="cl-blocco blu cl-proposte">
        <div class="cl-etichetta">● ${n === 1 ? 'UNA PROPOSTA' : `${n} PROPOSTE`} DELL’AI</div>
        <p class="cl-sotto">${esc(sotto)}${st.dirty ? ' · CON LE TUE MODIFICHE' : ''}</p>
        ${ui.una ? '' : `<div class="cl-bottoni">
          <button data-az="tieni" class="pieno" title="INVIO">TIENI TUTTO</button>
          <button data-az="una">UNA ALLA VOLTA</button>
          <button data-az="rifiuta">RIFIUTA</button>
        </div>`}
        ${lista}
      </section>`);
    } else if (pending.length) {
      const last = pending[pending.length - 1];
      parts.push(`<section class="cl-blocco blu cl-proposte">
        <div class="cl-etichetta">● ${pending.length === 1 ? 'UNA PROPOSTA' : `${pending.length} PROPOSTE`} DELL’AI</div>
        <p class="cl-sotto">${esc(versionLabel(last.nome))}${st.dirty ? ' · SALVA O ANNULLA LE TUE MODIFICHE PER VEDERLA' : ''}</p>
        <div class="cl-bottoni">${ui.guarda
          ? `<span class="cl-domanda">PERDI LE MODIFICHE?</span><button data-az="guarda-si" data-v="${esc(last.nome)}">SÌ</button><button data-az="guarda-no">NO</button>`
          : `<button data-az="guarda" data-v="${esc(last.nome)}">GUARDA</button>`}</div>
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
      case 'versione':
        await actions.openVersion(b.dataset.v);
        break;
      case 'tieni':
        actions.keep();
        break;
      case 'rifiuta':
        await actions.reject();
        break;
      case 'una':
        ui.una = true;
        render();
        break;
      case 'chiudi-una':
        ui.una = false;
        render();
        break;
      case 'si':
      case 'no': {
        const v = az === 'si';
        ui.scelte.set(id, ui.scelte.get(id) === v ? undefined : v);
        render();
        break;
      }
      case 'seleziona':
        actions.select({ tracks: [id], bars: null, cell: null });
        break;
      case 'conferma': {
        const keep = [...ui.scelte.entries()].filter(([, v]) => v === true).map(([k]) => k);
        await actions.keepTracks(keep);
        break;
      }
      case 'guarda':
        if (store.state.dirty) {
          ui.guarda = true;
          render();
        } else {
          await actions.openVersion(b.dataset.v);
        }
        break;
      case 'guarda-si':
        store.set({ dirty: false });
        ui.guarda = false;
        await actions.openVersion(b.dataset.v);
        break;
      case 'guarda-no':
        ui.guarda = false;
        render();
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
