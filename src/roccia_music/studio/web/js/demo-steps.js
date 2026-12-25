// Run only in the temporary Studio frame. The guide owns the card and the
// navigation. The project, transport, views and controls belong to Studio.
import { rowText } from './row-refs.js';
import { store } from './store.js';
import { emptySelection, selRows, telaLayout } from './vista-geo.js';
import { mapArea } from './costellazione-geo.js';
import { showGuide } from './portal.js';

const find = selector => document.querySelector(selector);
const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
const monitor = '#pannello [data-act="monitor"]';
const album = 'dialog.vinile[open]';
const setupGuide = 'dialog.king-guide[open]';
const clipboardGuide = 'dialog.row-copy[open]';
const armVoice = new Set(['voice','input','start']);
const projectRow = '#avvio .av-brano[data-az="segui"]';
let stopped = false;

// Recompute from the same layout as Tela when the viewport or a voice lane
// changes. Leave space beside a tall group of rows on short laptop screens.
function timeline(name) {
  const { model, voiceDrafts } = store.state;
  if (!model) return null;
  const { left, top, width, height } = find('#tela').getBoundingClientRect();
  const grid = telaLayout(model, width, height, undefined, { voiceDrafts });
  const byID = id => grid.rows.find(row => row.id === id);
  function number(row) {
    if (!row) return null;
    // On a tall voice lane the number is *above* the input controls.
    // Aim at the label, keeping even the padded spotlight clear of REC.
    const above = row.voice && !grid.sideGrip;
    const center = above ? row.y - row.h/2 + 12 : row.y;
    const h = Math.min(row.h, above ? 12 : 20);
    return new DOMRect(left+grid.gridL-39, top+center-h/2, 31, h);
  }
  if (name === 'lines') return new DOMRect(left + grid.gridL-41, top+grid.gridT, 33, grid.gridB-grid.gridT);
  if (name === 'chat') return number(byID('bass'));
  if (name === 'vocalchat') return number(grid.rows.find(row => row.slot === 2));
  const row = name === 'voice' ? grid.drafts[0] :
    name === 'comp' ? grid.rows.find(row => row.slot === 1) :
      byID(name === 'music' ? 'chord' : name === 'solo' ? 'bass' : name);
  const y = row ? row.y - row.h / 2 : grid.gridT;
  const h = row ? row.h : (name === 'stems' ? grid.bottom : grid.gridB) - grid.gridT;
  const limit = Math.max(y, height-y-h) < 362 && width > 740 ? width - 410 : width;
  return new DOMRect(left + 12, top + y, Math.min(grid.gridR, limit) - 12, h);
}

function surface(name) {
  const { left, top, width, height } = find('#tela').getBoundingClientRect();
  const chat = find('#claude');
  const start = chat?.childElementCount && chat.offsetWidth ? chat.getBoundingClientRect().right + 16 : 28;
  const limit = width > 740 ? width - 410 : width - 28;
  if (name === 'library') {
    const { x0, x1, y0, y1 } = mapArea(width, height, { left:start, right:28, top:104, bottom:128 });
    return new DOMRect(left + x0, top + y0, Math.min(x1,limit)-x0, y1-y0);
  }
  const end = find('#pannello.mix-elenco')?.getBoundingClientRect().left || width;
  return new DOMRect(left + start, top + 70, Math.min(end-10,limit)-start, height-134);
}

function targetOf(name) {
  // When clipboard permission is unavailable the real row menu exposes a
  // selectable fallback. Follow this modal as well, so the text is readable.
  const copying = find(clipboardGuide+' textarea');
  if (copying) return copying;
  switch (name) {
    case 'project': return find(projectRow);
    case 'setup': return find(setupGuide+' p:first-of-type');
    case 'library': case 'mix': return surface(name);
    case 'constellation': return find(monitor);
    case 'save': return find('.hud-salva');
    case 'input': return find('.voice-row .voice-input');
    case 'start': return find('.voice-row .voice-start');
    case 'takes': return find('.voice-row:not(.doppie) select[data-take-id]');
    case 'doubles': return find('.voice-row.doppie select[data-take-id]');
    case 'auto': return find('.gain-auto');
    case 'versions': {
      // Keep space for the card next to the numbered titles, even when
      // switching vocal takes added extra entries to the history.
      const list = find('#avvio .av-storia .av-lista');
      if (!list || innerWidth <= 740) return list;
      const { left, top, width, height } = list.getBoundingClientRect();
      return new DOMRect(left, top, Math.min(width, innerWidth-left-410), height);
    }
    case 'daw': return find('#palette .pal-voce.attiva');
    case 'master': return find(album+' .disc-deck') || find('.hud-vinile');
    case 'finale': return find('.hud-play');
    default: return timeline(name);
  }
}

async function loadStep(name, demo, actions) {
  const state = store.state;
  const version = demo.stage(name, false);
  const open = state.project?.p === demo.project && state.model && find('#avvio').hidden;
  const view = store.services.views?.[state.view];
  const editing = state.dirty || view?.editing || view?.movingHit?.();
  if (!open || editing || name === 'master') {
    // Drop an unconfirmed trial in the sandbox before changing chapters.
    await actions.openProject(demo.project, version, { confirmed:true });
  } else {
    actions.select(emptySelection());
    const before = state.model;
    // The same reload used by the file watcher, awaited to keep navigation
    // and audio synchronized even on a slow frame or a rapid double click.
    await actions.refreshAI();
    if (stopped) return;
    if (version === 'live' && before === state.model) {
      await actions.openProject(demo.project, version, { confirmed:true });
    } else if (state.version !== version) {
      // Back can select a previous version even without any new file events.
      await actions.openVersion(version);
    }
  }
  if (!state.model || state.version !== version) throw new Error('Versione demo non disponibile');
}

export async function showStep(name) {
  const { api, audio, actions } = store.services;
  const demo = api?.demo;
  if (!demo?.stageNames.includes(name) || stopped) throw new Error('Sessione demo non disponibile');
  const area = { target: () => targetOf(name) };
  // Choosing a take automatically writes a numbered snapshot. Join that
  // write before allocating the next version, including during chapter jumps.
  if (store.state.dirty && ['takes','doubles'].includes(demo.current())) {
    await actions.save();
    if (stopped) return area;
  }
  find(album)?.close();
  find(setupGuide)?.close();
  find(clipboardGuide)?.close();
  find('#palette:not([hidden]) .pal-close')?.click();
  store.services.ascolta?.stop();
  for (const draft of store.state.voiceDrafts) actions.removeVoiceDraft(draft.slot);
  if (name === 'project' || name === 'setup') {
    audio.stop();
    demo.stage(name,false);
    actions.showProjects();
    // Keep the guide separate from #avvio, which rerenders on file updates.
    if (name === 'setup') showGuide(document.body);
    await frame();
    area.target()?.scrollIntoView({ block:'center', behavior:'instant' });
    return area;
  }

  // Unlock during the user's click, before reading any project files.
  audio.unlock();
  await loadStep(name, demo, actions);
  if (stopped) return area;
  if (name === 'master') {
    audio.stop();
    await actions.vinyl();
    return area;
  }

  if (name === 'library' || name === 'constellation') {
    await actions.openView('costellazione',{track:'chord'});
    await frame();
    // Use the real three-state monitor switch: Musica → Solo → Costellazione.
    if (name === 'constellation') {
      for (let i=0; i<2 && find(monitor)?.dataset.mode !== 'constellation'; i++) {
        find(monitor)?.click();
      }
    }
  } else if (name === 'mix') {
    await actions.openView('scolpisci',{mix:true});
  } else {
    await actions.openView('tela');
    if (name === 'solo') actions.quickSolo(selRows(['bass']),true);
    if (armVoice.has(name)) {
      // Only arm a draft. Recording and input selection require user consent.
      await actions.addVoice();
      actions.positionVoice(1, 0);
    }
    if (name === 'versions') find('.hud-numero').click();
    if (name === 'daw') actions.palette('REAPER');
  }
  if (stopped) return area;
  audio.setLoop([0,store.state.model.bars]);
  if (!store.state.playing && !store.state.ascolta) {
    // A browser can suspend Web Audio indefinitely. Don't block navigation.
    Promise.resolve(audio.play(0)).catch(() => {
      if (!stopped) actions.toast('Per ascoltare, attiva l’audio del browser.');
    });
  }
  await frame();
  if (name === 'chat' || name === 'vocalchat') {
    area.reference = rowText({...store.state, demo:true}, name==='chat' ? 4 : 8);
  }
  return area;
}

export function disposeSteps() {
  const { api, audio } = store.services;
  if (!api?.demo) return;
  stopped = true;
  find(album)?.close();
  find(setupGuide)?.close();
  find(clipboardGuide)?.close();
  audio.stop();
}
