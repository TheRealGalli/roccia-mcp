// One surface per selection. Keep the actual tracks separate for the
// scheduler, the undo stack and the renderer, even for a many-layer double.
import {voiceGroups,voiceSlot} from './vista-geo.js';
import {createMixLive} from './mix-live.js';

export function songSurface(ctx,initial=0) {
  const {store,canvas,panel}=ctx;
  let lane=initial, lastVoice=initial || 1, child, model, chooser, title, empty;
  const make=(tag,parent,cls,text)=>{
    const el=document.createElement(tag);
    el.className=cls;
    el.textContent=text;
    parent.appendChild(el);
    return el;
  };
  function choose(next) {
    if (child?.pending) return store.services.actions.toast?.('Tieni o scarta prima la prova.');
    if (store.state.voiceRec || !store.state.model) return;
    if (next) lastVoice=next;
    lane=next;
    rebuild();
  }
  function toggle() {
    const groups=voiceGroups(store.state.model);
    choose(lane ? 0 : groups[lastVoice-1].length ? lastVoice : groups[0].length ? 1 : groups[1].length ? 2 : 1);
  }
  if (typeof document!=='undefined' && canvas?.parentNode) {
    chooser=make('nav',canvas.parentNode,'sc-source','');
    chooser.setAttribute('aria-label','Sorgente da scolpire');
    for (const [label,text] of [['Sorgente precedente','‹'],['Cambia sorgente','Base'],['Sorgente successiva','›']]) {
      const b=make('button',chooser,'',text);
      b.type='button';
      b.setAttribute('aria-label',label);
      b.onclick=toggle;
      if (text==='Base') title=b;
    }
  }
  function rebuild() {
    child?.unmount();
    model=store.state.model;
    if (!model) { child=null; return; }
    const groups=voiceGroups(model);
    const tracks=lane ? groups[lane-1] : model.tracks.filter(t=>!voiceSlot(t));
    empty=!tracks.some(t=>t.ref);
    if (title) {
      title.textContent=lane ? 'Voce' : 'Base';
      title.setAttribute('aria-label',lane?'Voce · passa alla base':'Base · passa alla voce');
    }
    child=createMixLive({...ctx,chooser,lane}, !lane && tracks.length===model.tracks.length ? null : tracks.map(t=>t.id));
    if (ctx.chain) ctx.chain.hidden=empty;
    if (!lane || !panel || typeof document==='undefined') return;
    panel.classList.add('mix-elenco');
    panel.replaceChildren();
    make('header',panel,'','LINEE VOCALI');
    groups.forEach((g,i)=>{
      const b=make('button',panel,'sc-linea','');
      b.type='button';
      b.setAttribute('aria-pressed',String(i+1===lane));
      make('span',b,'',i?'Doppie':'Principale');
      make('small',b,'',g.length ? String(g.length).padStart(2,'0') : '—');
      if (g.length) b.title=g.map(t=>t.id+' · '+t.bus).join('\n');
      b.onclick=()=>choose(i+1);
    });
  }
  return {
    frame(now) {
      if (model!==store.state.model) rebuild();
      child?.frame(now);
    },
    get lane(){return lane;},
    choose, toggle, keep:()=>child?.keep(), undoTrial:()=>child?.undoTrial(),
    get pending(){return child?.pending;},
    get strips(){return child?.strips || [];},
    key:e=>child?.key(e), pointer:e=>{if (!empty) child?.pointer(e);},
    resize:()=>child?.resize(),
    unmount(){child?.unmount();chooser?.remove();}
  };
}
