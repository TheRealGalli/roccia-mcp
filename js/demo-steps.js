// Run only in the temporary Studio frame. The guide owns the card and the
// navigation. The project, transport, views and controls belong to Studio.
import { store } from './store.js';
import { emptySelection, telaLayout } from './vista-geo.js';
import { mapArea } from './costellazione-geo.js';

const find = selector => document.querySelector(selector);
const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
const monitor = '#pannello [data-act="monitor"]';
const album = 'dialog.vinile[open]';
const projectRow = '#avvio .av-brano[data-az="segui"]';
let stopped = false;

// Recompute from the same layout as Tela when the viewport or a voice lane
// changes. Leave space beside a tall group of rows on short laptop screens.
function timeline(name) {
  const { model, voiceDrafts } = store.state;
  if (!model) return null;
  const { left, top, width, height } = find('#tela').getBoundingClientRect();
  const grid = telaLayout(model, width, height, undefined, { voiceDrafts });
  const row = name === 'voice' ? grid.drafts[0] :
    grid.rows.find(r => r.id === (name === 'music' ? 'chord' : name));
  const y = row ? row.y - row.h / 2 : grid.gridT;
  const h = row ? row.h : grid.gridB - grid.gridT;
  const limit = Math.max(y, height-y-h) < 310 && width > 740 ? width - 410 : width;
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
  switch (name) {
    case 'project': return find(projectRow);
    case 'library': case 'mix': return surface(name);
    case 'constellation': return find(monitor);
    case 'versions': return find('#avvio .av-storia .av-lista');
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
    store.services.ascolta?.stop();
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
  find(album)?.close();
  for (const draft of store.state.voiceDrafts) actions.removeVoiceDraft(draft.slot);
  if (name === 'project') {
    audio.stop();
    demo.stage(name,false);
    actions.showProjects();
    await frame();
    find(projectRow)?.scrollIntoView({ block:'center', behavior:'instant' });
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
    if (name === 'voice') {
      // Only arm a draft. Recording and input selection require user consent.
      await actions.addVoice();
      actions.positionVoice(1, 0);
    }
    if (name === 'versions') find('.hud-numero').click();
  }
  if (stopped) return area;
  audio.setLoop([0,store.state.model.bars]);
  if (!store.state.playing) {
    // A browser can suspend Web Audio indefinitely. Don't block navigation.
    Promise.resolve(audio.play(0)).catch(() => {
      if (!stopped) actions.toast('Per ascoltare, attiva l’audio del browser.');
    });
  }
  await frame();
  return area;
}

export function disposeSteps() {
  const { api, audio } = store.services;
  if (!api?.demo) return;
  stopped = true;
  find(album)?.close();
  audio.stop();
}
