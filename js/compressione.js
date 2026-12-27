import {busParams,busSettings} from './bus-compressor.js';

// Always target an existing bus for the whole song. A selection identifies
// candidate buses, never a request to regroup tracks or change their routing.
export function busTargets(arr,rows) {
  const ids=new Set(rows.map(r=>r.id));
  const names=new Set(arr.tracks.filter(t=>ids.has(t.id) && t.bus).map(t=>t.bus));
  const targets=[];
  for (const name of names) {
    const members=arr.tracks.filter(t=>t.bus===name).map(t=>t.id);
    const saved=arr.buses?.[name]?.compressor;
    if (members.length<2 && !saved) continue;
    const locked=members.filter(id=>arr.meta?.roccia_locks?.[id]?.includes('inserts'));
    targets.push({name,members,saved,locked,others:members.filter(id=>!ids.has(id))});
  }
  return targets;
}

function add(parent,tag,text='',cls='') {
  const e=document.createElement(tag);
  e.textContent=text;
  if (cls) e.className=cls;
  parent.appendChild(e);
  return e;
}

export function busEditor(dialog,store,rows,arr,trial) {
  const targets=busTargets(arr,rows);
  if (!targets.length || store.state.version==='live') return;
  const {audio,actions}=store.services;
  const model=store.state.model;
  const details=add(dialog,'details','','forma-editor');
  add(details,'summary','Compressione della somma · bus');
  const field=add(details,'fieldset','','forma-field');
  add(field,'small','Un compressore ascolta tutte le righe del bus insieme per l’intero brano. Per comprimere una riga da sola usa la sua catena.');
  if (trial) {
    add(field,'small','Tieni o annulla la prova di Forma per modificare il bus.');
    return;
  }
  const select=add(add(field,'label','Bus'),'select');
  for(const [i,t] of targets.entries()) {
    add(select,'option',t.name+' · '+t.members.length+' righe'+(t.saved?' · attivo':'')).value=i;
  }
  const controls=add(details,'fieldset','','forma-field');
  let active=null;
  function reset() {
    if (active && store.state.model===model) audio.previewBus?.(active);
    active=null;
  }
  dialog.addEventListener('forma-close',reset);
  dialog.addEventListener('close',reset);
  function paint() {
    reset();
    controls.replaceChildren();
    const {name,members,saved,locked,others}=targets[Number(select.value) || 0];
    add(controls,'small',members.join(' · '));
    if (locked.length) {
      add(controls,'small','Effetti protetti su '+locked.join(', ')+'. Sblocca prima di cambiare il bus.');
      return;
    }
    const cfg=busSettings(saved || {});
    const group=add(controls,'article');
    let consent;
    if (others.length) {
      const allow=add(group,'button','Includi anche '+others.join(', '));
      allow.type='button';
      allow.onclick=()=>{ consent=true; allow.remove(); draw(); };
    } else consent=true;
    function draw() {
      if (!consent) return;
      const button=(label,fn)=>{
        const el=add(group,'button',label);
        el.type='button';
        el.onclick=fn;
        return el;
      };
      function preview(enable) {
        if (store.state.model!==model) return dialog.close();
        active=name;
        audio.previewBus?.(name,enable ? {...cfg} : null);
        status.textContent=enable ? 'B · Somma compressa' : 'A · Somma diretta';
      }
      for(const [key,[label,min,max,step]] of Object.entries(busParams)) {
        const input=add(add(group,'label',label),'input');
        Object.assign(input,{type:'number',min,max,step,value:cfg[key]});
        input.oninput=()=>{
          if (!Number.isFinite(input.valueAsNumber)) return;
          cfg[key]=Math.max(min,Math.min(max,input.valueAsNumber));
          preview(true);
        };
        input.onchange=()=>{input.value=cfg[key];};
      }
      const status=add(group,'small',saved?'Versione attuale · compressione attiva':'Versione attuale · somma diretta');
      button('A · Diretta',()=>preview(false));
      button('B · Compressa',()=>preview(true));
      button('Play / pausa',()=>{if (!store.state.voiceRec) actions.togglePlay();});
      function commit(enable) {
        if (store.state.model!==model) return dialog.close();
        dialog.dispatchEvent(new Event('forma-close'));
        if (actions.apply('Compressione bus · '+name,a=>{
          const bus={...a.buses?.[name]};
          if (enable) bus.compressor={...cfg};
          else delete bus.compressor;
          a.buses={...a.buses,[name]:bus};
          return a;
        })!==null) dialog.close();
      }
      button('Tieni B su '+name,()=>commit(true));
      if (saved) button('Rimuovi compressione',()=>commit(false));
      add(group,'small','Le mandate live esterne al bus restano separate. Chiudi per annullare la prova.');
    }
    draw();
  }
  select.onchange=paint;
  details.ontoggle=()=>{if (details.open) paint(); else reset();};
}
