// Read-only monitors. Mixing stays in the arrangement, independent of recording.
import { isVoice } from './vista-geo.js';

const instances = new WeakMap();

export function initKnobs(store) {
  if (instances.has(store)) return instances.get(store);
  const el = (parent, tag, cls, text) => {
    const node = document.createElement(tag);
    node.className = cls;
    if (text) node.textContent = text;
    return parent.appendChild(node);
  };
  const strip = document.getElementById('basso').querySelector('.hud-manopole');
  strip.hidden = true;
  const monitor = el(strip,'canvas','voice-monitor');
  const recStrip = document.getElementById('basso').querySelector('.presa-voce');
  const liveMonitor = recStrip && el(recStrip,'canvas','voice-monitor');
  for (const canvas of [monitor,liveMonitor]) if (canvas) {
    canvas.title = 'Voce · blu bassi · turchese medi · verde alti · rosso a fondo scala';
    canvas.setAttribute?.('aria-label',canvas.title);
  }
  store.services.voiceMonitor = recording => recording ? liveMonitor : monitor;
  let ids = [];
  function refresh() {
    const {model,view,voiceRec} = store.state;
    strip.hidden = view !== 'tela' || !!voiceRec || !ids.some(id => {
      const track = model?.byId.get(id);
      return track && isVoice(track);
    });
  }
  const off = [
    store.on('voiceRows', rows => {
      ids = (rows || []).map(r => r.trackId).filter(Boolean);
      refresh();
    }),
    ...['model','view','voiceRec'].map(k => store.on(k,refresh)),
  ];
  const stop = () => {
    off.forEach(f => f());
    delete store.services.voiceMonitor;
    liveMonitor?.remove();
    strip.hidden = true;
    strip.innerHTML = '';
    instances.delete(store);
  };
  instances.set(store,stop);
  return stop;
}
