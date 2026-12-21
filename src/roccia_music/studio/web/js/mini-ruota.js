// One transport for Tela, Suono and Libreria. The rim covers the whole
// arrangement, the concentric families share one local musical cycle.
import {songGrid, ringGroups, selRows, stepAngle, barAngle, angleToBar, chooseWindow, SPB, stepLen, clamp} from './vista-geo.js';

// Rebuild the span from the anchor, including rings skipped by fast moves.
export function ringSpan(groups,tracks,start,end) {
  return new Set(groups.slice(Math.min(start,end),Math.max(start,end)+1)
    .flatMap(g=>g.rings.map(i=>tracks[i].id)));
}

export function createMini(store,view) {
  if (!globalThis.document?.body?.append) return;
  const canvas=document.createElement('canvas'), g=canvas.getContext?.('2d');
  if (!g?.arc) return;
  canvas.className='mini-ruota';
  canvas.tabIndex=0;
  canvas.setAttribute('role','button');
  canvas.setAttribute('aria-label','Ripeti il giro. Frecce per battuta, parentesi quadre per giro.');
  document.body.append(canvas);
  const {audio,actions}=store.services;
  let length=4, model, grid, groups=[], hover=null, down=null, radius=0, gap=0;
  const gold='#fff3c4', orange='#ff822d', tau=2*Math.PI;
  const current=()=>Math.max(0,(audio.position?.() || 0)/model.barS);
  function cycle() {
    const loop=store.state.loop;
    if (loop) return {from:loop[0],len:loop[1]-loop[0]};
    const win=chooseWindow(model,{playBar:current(),len:length},grid);
    return {from:win.from,len:Math.min(grid.bars,win.len)};
  }
  function toggle() {
    const {from,len}=cycle();
    view.takeTransport?.();
    if (store.state.loop) return audio.setLoop(null);
    audio.setLoop([from,from+len]);
    if (!store.state.playing) audio.play(from*model.barS);
  }
  function seek(bar) {
    const {from,len}=cycle();
    view.takeTransport?.();
    bar=clamp(bar,0,grid.bars-1);
    if (store.state.loop && (bar<from || bar>=from+len)) {
      const start=Math.min(bar,grid.bars-len);
      audio.setLoop([start,start+len]);
    }
    audio.seekBar(bar);
  }
  function resize(len) {
    length=len;
    if (!store.state.loop) return;
    const start=clamp(Math.floor(current()/len)*len,0,Math.max(0,grid.bars-len));
    audio.setLoop([start,Math.min(grid.bars,start+len)]);
  }
  function key(e) {
    if (!model || e.metaKey || e.ctrlKey || e.altKey || store.state.voiceRec) return false;
    const k=e.key;
    if (e.shiftKey && /^Digit[124]$/.test(e.code)) resize(+e.code.at(-1));
    else if (e.shiftKey) return false;
    else if (k==='ArrowLeft' || k==='ArrowRight') seek(Math.floor(current()+1e-6)+(k==='ArrowLeft'?-1:1));
    else if (k==='[' || k===']') {
      const {from,len}=cycle();
      seek(from+(k==='['?-len:len));
    } else if (k==='l' || (e.target===canvas && k==='Enter')) {
      if (!e.repeat) toggle();
    } else return false;
    return true;
  }
  function hit(e) {
    const b=canvas.getBoundingClientRect();
    const x=e.clientX-b.left-b.width/2,y=e.clientY-b.top-b.height/2;
    const r=Math.hypot(x,y);
    return {part:r<20 ? 'loop' : r>=radius-14 ? 'rim' : Math.floor((r-20)/gap),
      bar:angleToBar(Math.atan2(y,x),grid.bars)};
  }
  function move(e) {
    if (!model || store.state.voiceRec) return;
    hover=hit(e);
    const group=groups[hover.part];
    canvas.title=group?.name || (hover.part==='loop' ? 'Loop · '+cycle().len+' battute' : 'Battuta '+hover.bar);
    if (down?.part==='rim' && down.bar!==hover.bar) {
      down.bar=hover.bar;
      seek(down.bar);
    }
    if (down?.ids && groups.length) {
      const end=group ? hover.part : hover.part==='loop' ? 0 : groups.length-1;
      down.moved ||= end!==down.part;
      down.ids=ringSpan(groups,model.tracks,down.part,end);
    }
  }
  canvas.onpointermove=move;
  canvas.onpointerleave=()=>{hover=null;};
  canvas.onpointerdown=e=>{
    if (!model || e.button || store.state.voiceRec) return;
    canvas.setPointerCapture(e.pointerId);
    down=hit(e);
    if (down.part==='rim') seek(down.bar);
    if (groups[down.part]) down.ids=new Set();
    move(e);
  };
  canvas.onpointerup=e=>{
    if (down?.ids) move(e);
    const d=down;
    down=null;
    if (!d || store.state.voiceRec) return;
    if (d.part==='loop' && hit(e).part==='loop') toggle();
    if (d.ids?.size) {
      if (view.editing) return actions.toast('Tieni o scarta prima la prova.');
      const previous=store.state.selection?.tracks || [];
      let ids=[...d.ids];
      if (!d.moved && (store.state.quickSolo || e.shiftKey)) {
        ids=ids.every(id=>previous.includes(id)) ? previous.filter(id=>!d.ids.has(id)) : [...previous,...ids];
      }
      const sel=selRows(ids);
      if (e.shiftKey) actions.select(sel);
      else actions.quickSolo(sel);
    }
  };
  canvas.onlostpointercapture=()=>{down=null;};
  canvas.onwheel=e=>{
    if (!model || store.state.voiceRec || !e.deltaY) return;
    e.preventDefault();
    resize(stepLen(cycle().len,Math.sign(e.deltaY)));
  };
  function dot(r,a,size,color,alpha=1) {
    g.globalAlpha=alpha;
    g.beginPath(); g.arc(r*Math.cos(a),r*Math.sin(a),size,0,tau);
    g.fillStyle=color; g.fill();
  }
  function frame() {
    const st=store.state;
    if (model!==st.model) {
      model=st.model;
      grid=songGrid(model);
      groups=grid ? ringGroups(model).slice(1) : [];
      hover=down=null;
    }
    if (!grid) return;
    const w=canvas.clientWidth;
    if (!w) return;
    const dpr=Math.min(devicePixelRatio,2);
    if (canvas.width!==Math.round(w*dpr)) canvas.width=canvas.height=Math.round(w*dpr);
    radius=w/2;
    gap=(radius-34)/Math.max(1,groups.length);
    g.setTransform(dpr,0,0,dpr,radius*dpr,radius*dpr);
    g.clearRect(-radius,-radius,w,w);
    const {from,len}=cycle(), pos=current(), steps=len*SPB;
    const ink=st.loop ? orange : gold;
    canvas.setAttribute('aria-pressed',String(!!st.loop));
    for (let b=0;b<grid.bars;b+=Math.ceil(grid.bars/160)) {
      const active=b>=from && b<from+len;
      dot(radius-6,barAngle(b,grid.bars),active?1.9:1.15,ink,active?1:.36);
    }
    dot(radius-6,barAngle(pos,grid.bars),3,orange);
    const selected=down?.ids ? [...down.ids] : st.selection?.tracks || [];
    const play=Math.floor((pos-from)*SPB);
    groups.forEach(({rings},i)=>{
      const r=20+gap*(i+.5);
      const hot=hover?.part===i || down?.ids?.has(model.tracks[rings[0]].id);
      g.beginPath();g.arc(0,0,r,0,tau);g.lineWidth=.8;
      g.strokeStyle=gold;g.globalAlpha=hot?.74:.15;g.stroke();
      for (let j=0;j<rings.length;j++) {
        const row=grid.tracks[rings[j]];
        const lit=selected.includes(row.id);
        const lane=r+gap*.68*((j+.5)/rings.length-.5);
        for (let k=0;k<steps;k++) {
          const v=row.vel[from*SPB+k];
          if (!v) continue;
          const live=st.playing && k===play && !st.mute?.includes(row.id) && (!st.solo?.length || st.solo.includes(row.id));
          dot(lane,stepAngle(k+(row.offsets?.[from*SPB+k]||0),steps),live?2.45:.66+.63*v,
            live || lit || hot ? orange : gold,live || hot || lit ? 1 : selected.length ? .29 : .65);
        }
      }
    });
    dot(radius-15,stepAngle((pos-from)*SPB,steps),1.9,gold);
    g.globalAlpha=1;
    g.strokeStyle=hover?.part==='loop' ? orange : ink;g.lineWidth=1.6;
    for (let j=0;j<2;j++) {
      g.rotate(Math.PI);
      g.beginPath();g.moveTo(-8,1);g.arcTo(-8,-5,-3,-5,4);g.lineTo(7,-5);
      g.moveTo(4,-8);g.lineTo(7,-5);g.lineTo(4,-2);g.stroke();
    }
  }
  return {frame,key,destroy:()=>canvas.remove()};
}
