// A throwaway production. Use the same model, transport and Tela geometry as
// Studio, but never borrow its project, library, folder API or event listeners.
import {store, TOKENS as T, hitColor} from './store.js';
import {buildModel} from './model.js';
import {createAudio} from './audio.js';
import {encodeWav} from './wav.js';
import {createGlyphs} from './glyph.js';
import {telaLayout, stepToX, fitCam} from './vista-geo.js';
import {skyMap, paintSky, home} from './cielo.js';

const stages = ['project','kick','bass','music','full','library','constellation','voice','mix','versions','master','finale'];
const parts = [
  // id, label, category, bus, MIDI root, gain, pan, length
  ['kick','Cassa','drums','drums',31,-5,0,.43],
  ['bass','Basso','bass','bass',31,-8,0,.33],
  ['chord','Accordi','keys','music',55,-16,-.16,1.35],
  ['snare','Rullante','drums','drums',null,-11,.06,.25],
  ['hat','Hi-hat','perc','drums',null,-14,.27,.15],
  ['glass','Vetro','synth','music',67,-14,.36,1.65],
];
const ref = (id, number) => 'prova-' + id + '-' + number + '.wav';
const bpm = 136;
const project = 'demo-supercastle';
const chords = [[50,58,65,69],[51,58,62,67],[53,57,60,67],[50,58,62,65]];

function score(id) {
  const hits = [];
  for (let b=0;b<8;b++) {
    const hit = (s,v,n,d) => hits.push(n == null ? [b,s,v] : [b,s,v,n,d]);
    if (id==='kick') for (const s of [0,4,8,12]) hit(s, s ? .94 : 1);
    if (id==='bass') {
      for (const s of [2,6,10,14]) hit(s,.92, b%4===3 && s>=10 ? 29 : 31,1.78);
      if (b%2) hit(5,.54,34,.81);
    }
    if (id==='chord') {
      const phrase = b%4;
      for (const s of [[0,7,12],[3,10],[2,11],[3,9]][phrase])
        for (const n of chords[phrase]) hit(s,s===7 ? .49 : .72,n,s===7?2:5);
    }
    if (id==='snare') {
      hit(4,.89); hit(12,.99);
      if (b%4===3) {hit(13,.45); hit(15,.61);}
    }
    if (id==='hat') for (let s=1;s<16;s++) {
      if (s%2===0 && s%4) hit(s,.92);
      else if (s%2) hit(s+.11,s%4===1?.36:.52);
    }
    if (id==='glass' && b%2) {
      hit(2,.68,74,7); hit(9,.81,b===7 ? 77 : 70,5); hit(14,.46,67,6);
    }
  }
  return hits;
}

export function demoArrangement(stage) {
  const i = stages.indexOf(stage);
  if (i<0) throw new RangeError(stage);
  const bank = i>=stages.indexOf('constellation') ? 1 : 0;
  const sounds = {};
  const tracks = parts.slice(0,i<4?i:parts.length).map(([id,,category,bus,root,gain_db,pan])=>{
    sounds[id] = {file:ref(id,bank),root_midi:root,role:category};
    return {id,bus,sound:id,pan,gain_db,choke:id==='bass',parts:[{hits:score(id)}]};
  });
  return {schema:'roccia.arrangement/1',title:'Supercastle',bpm,bars:8,key:'G minor',
    end:{bar:8,tail_s:0},sections:{Giro:[0,4],Risposta:[4,8]},sounds,tracks};
}

// Small, deterministic local instruments. The library stars are variations
// of these patches. Studio handles pitch, envelopes, scheduling and mixing.
export function demoSample(file) {
  const [,id,num] = file.split(/[.-]/);
  const spec = parts.find(p=>p[0]===id);
  if (!spec || file!==ref(id,Number(num))) throw new Error('Suono di prova sconosciuto');
  const rate = 44100, a = new Float32Array(Math.round(rate*spec[7]));
  const alt = Number(num)%2, shade = 1+Math.floor(Number(num)/2)*.012;
  const {exp,sin,tanh,PI} = Math, tau = PI*2;
  let seed = 10876 + Number(num), last = 0;
  for (let i=0;i<a.length;i++) {
    const t = i/rate, angle = tau*t, lo = angle*49, mid = lo*4;
    seed = (Math.imul(seed,1664525)+1013904223)>>>0;
    const noise = seed/2147483648-1, air = noise-last;
    last = noise;
    let v;
    switch (id) {
      case 'kick': {
        const sweep = (alt ? 1.77 : 2.45)*shade;
        const body = sin(lo+tau*sweep*(1-exp(-t*64)));
        v = .85*tanh(body*(alt?3.6:1.75))*exp(-t*(alt?6:8))+.19*air*exp(-t*470);
        break;
      }
      case 'bass':
        v = .66*tanh(1.7*sin(lo)+(.14+alt*.52)*sin(lo*2)+.18*shade*sin(lo*3))*exp(-t*4);
        break;
      case 'chord': {
        const p = mid + (alt?1.8:.3)*shade*sin(mid*2)*exp(-t*14);
        v = (.5*sin(p)+.31*sin(mid*1.005)+.16*sin(p*2))*exp(-t*(alt?7:4));
        break;
      }
      case 'snare':
        v = (.54*noise+.15*air)*exp(-t*(alt?24:16))+.38*sin(mid*shade)*exp(-t*36);
        break;
      case 'hat':
        v = (.48*air+.14*sin(angle*6628*shade))*exp(-t*(alt?84:44));
        break;
      case 'glass': {
        const p = 2*mid;
        v = (.55*sin(p)+.26*sin(p*(alt?3.02:2.01)*shade)+.11*sin(p*4.8))*exp(-t*(alt?3.5:5));
        break;
      }
    }
    a[i] = v*Math.min(1,t*(spec[4] && id!=='kick' ? 240 : 2500),(a.length-i)/600);
  }
  if (id==='chord' || id==='glass') {
    // Reflections baked into the patch are cut by the same note bounds as
    // the dry sound. Stagger the channels without widening the low end.
    const right = a.slice();
    const leftTap = Math.round(rate*(id==='chord' ? .037:.163));
    const rightTap = Math.round(rate*(id==='chord' ? .053:.247));
    for (let i=leftTap;i<a.length;i++) {
      a[i] += right[i-leftTap]*.29;
      if (i>=rightTap) right[i] += a[i-rightTap]*.28;
    }
    return encodeWav([a,right],rate,16);
  }
  return encodeWav([a],rate,16);
}

function memoryStore() {
  const handlers = new Map();
  return {
    state:{project:{p:project,progetto:{title:'Supercastle',bpm},versioni:[]},
      mode:'anteprima',liveOnly:true,playing:false,loop:[0,8],mute:[],solo:[],dirty:false},
    services:{api:{readSound:async file=>demoSample(file)}},
    set:store.set,
    on(key,fn) {
      if (!handlers.has(key)) handlers.set(key,new Set());
      handlers.get(key).add(fn);
      return ()=>handlers.get(key).delete(fn);
    },
    emit(key,event) { for (const fn of handlers.get(key) || []) fn(event); },
  };
}

function timeline(G,model,pos,stage,reveal,playing) {
  const voice = stage==='voice', grid = telaLayout(model,G.w+18,G.h+95,undefined,
    {voiceDrafts:voice?[{slot:1}]:[]});
  const cam = fitCam(grid.total);
  const x = step=>stepToX(grid,cam,step);
  for (let b=0;b<=model.bars;b++) {
    const bx = x(b*16);
    G.line(bx,29,bx,G.h-9,T.grigio3,b%4 ? .52 : 1,1);
    if (b<model.bars) G.text(bx,14,b+1,{align:'center',color:T.grigio2,size:11});
  }
  if (!model.tracks.length) {
    G.text(G.w/2,G.h/2,'+  PROGETTO CREATO',{align:'center',color:T.crema,spacing:2});
    return;
  }
  const time = pos/model.stepS;
  for (const row of grid.rows) {
    const tr = model.tracks[row.ti], y = row.y-65;
    const fresh = stage==='full' ? row.ti>=3 : row.ti===model.tracks.length-1 && ['kick','bass','music'].includes(stage);
    G.line(grid.gridL,y,grid.gridR,y,T.grigio3,.66,1);
    G.text(3,y,parts[row.ti][1],{color:fresh?T.arancio:T.testo2,size:Math.min(13,row.h+1),font:'sans'});
    for (const e of tr.events) {
      const step = e.t/model.stepS;
      if (fresh && step>grid.total*reveal) continue;
      const lit = playing && time>=step && time-step<1;
      const cy = y+(tr.id==='chord' ? (59-e.note)*row.h/25 : 0);
      if (e.durSteps) G.line(x(step),cy,x(Math.min(grid.total,step+e.durSteps)),cy,lit?T.arancio:T.crema,.48,1);
      G.hit(x(step),cy,e.vel,lit?T.arancio:hitColor(e.vel),Math.min(16,row.h*.86,grid.gridW/31));
    }
  }
  if (voice) {
    const d = grid.drafts[0], y = d.y-65;
    G.text(3,y,'Voce 1',{font:'sans',color:T.arancio});
    G.rect(grid.gridL,y-d.h/2,grid.gridW,d.h,T.arancio,.08);
    G.text(grid.gridL+9,y,'+  PRIMA TAKE',{color:T.crema,size:11});
  }
  if (playing) G.line(x(time),25,x(time),G.h-10,T.arancio,.95,1.5);
}

function library(G) {
  const sounds = parts.flatMap(([id,,category],j)=>Array.from({length:64},(_,i)=>({
    ref:ref(id,i),category,star:i<2,x:((i*37+j*11)%67)/67,y:((i*7+j*19)%71)/71,
  })));
  const sky = skyMap(sounds,{x0:16,x1:G.w-16,y0:14,y1:G.h-14});
  const all = new Set(sky.points.keys());
  return (model,linked,reduced)=>{
    const points = model.tracks.map(t=>sky.points.get(t.ref));
    paintSky(G,sky,all,home,points[2],reduced);
    for (const [j,p] of points.entries()) {
      if (!linked && j!==2) continue;
      if (linked) G.line(p.x,p.y,points[2].x,points[2].y,T.crema,.58);
      G.ring(p.x,p.y,8,j===2?T.arancio:T.crema,.92,1.3);
      if (j===2) G.text(p.x,p.y-21,'ACCORDI',{color:T.crema,align:'center',size:10});
    }
  };
}

function levels(G,model,meter) {
  const l = 82, r = G.w-68, h = G.h/9;
  for (const [i,tr] of model.tracks.entries()) {
    const y = (i+.65)*h;
    G.text(3,y,parts[i][1],{font:'sans'});
    G.line(l,y,r,y,T.grigio3,1,2);
    const x = l+(r-l)*(tr.gain_db+24)/24;
    G.line(l,y,x,y,T.crema,.83,2);
    G.rect(x-2,y-6,4,12,T.crema);
    G.text(G.w-3,y,tr.gain_db+' dB',{align:'right',size:11});
  }
  for (const [i,ch] of ['l','r'].entries()) {
    const y = (7+i*.65)*h;
    G.text(3,y,ch.toUpperCase(),{color:T.arancio});
    G.rect(l,y-3,G.w-l,6,T.grigio3);
    G.rect(l,y-3,(G.w-l)*Math.min(1,meter[ch]),6,T.arancio);
  }
}

function versions(G,models) {
  for (const [i,m] of models.entries()) {
    const y = G.h*(.29+.42*i), color = i ? T.arancio : T.testo;
    G.text(4,y,'V'+(i+1),{font:'title',size:32,color});
    G.text(58,y-12,i?'Metallo':'Ombra',{font:'sans',size:16,color});
    G.text(58,y+14,m.tracks.length+' tracce · '+m.bars+' battute',{size:11});
    if (G.w>420) m.tracks.forEach((tr,t)=>{
      const x = 225+((G.w-250)/m.tracks.length)*(t+.5);
      G.ring(x,y,10,color,.62);
      G.hit(x,y,1,color,10);
    });
  }
  G.line(3,G.h/2,G.w-3,G.h/2,T.grigio3);
}

function vinyl(G,pos) {
  const x = G.w/2,y = G.h/2,r = Math.min(x,y)-5;
  for (let i=r;i>r*.38;i-=3) G.ring(x,y,i,T.grigio2,.21+.2*Math.sin(i/9));
  G.ring(x,y,r,T.crema,.77);
  G.ring(x,y,r*.36,T.arancio,.88,r*.15);
  G.ring(x,y,4,T.crema);
  const a = pos*3.49;
  G.hit(x+Math.cos(a)*r*.66,y+Math.sin(a)*r*.66,1,T.crema,11);
}

const labels = {
  project:'Progetto temporaneo',kick:'Tela · Cassa',bass:'Tela · Basso',music:'Tela · Accordi',
  full:'Tela · Giro completo',library:'Libreria',constellation:'Costellazione · Metallo',
  voice:'Voce · Microfono spento',mix:'Mix · Livelli',versions:'Versioni',master:'Vinile · Anteprima del mix',
  finale:'Tela · Supercastle',
};

export function createDemoProject() {
  const local = memoryStore();
  const audio = createAudio(local);
  const previous = store.state.playing ? store.services.audio : null;
  const previousModel = store.state.model;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const screen = document.createElement('div');
  screen.className = 'demo-project';
  screen.innerHTML = `
    <div class="dp-studio">
      <header><span>Supercastle</span><em></em><small>136 BPM · SOL MIN</small></header>
      <section><div class="dp-meta"><strong></strong><span></span></div>
        <canvas aria-label="Anteprima di Supercastle"></canvas>
      </section>
      <footer><span>Prova · Solo in memoria</span><span>8 battute</span></footer>
    </div>`;
  const panel = screen.querySelector('.dp-studio');
  const view = panel.querySelector('section');
  const G = createGlyphs(view.querySelector('canvas'));
  const models = new Map();
  let current, frame, closed = false, changeAt = 0, stars;
  function modelFor(stage) {
    const key = stages.indexOf(stage)>=stages.indexOf('constellation') ? 'constellation'
      : stage==='library' ? 'full' : stage;
    if (!models.has(key)) {
      const version = key==='constellation' ? 'v2' : key==='full' ? 'v1' : 'live';
      models.set(key,buildModel(demoArrangement(key),{project,version}));
    }
    return models.get(key);
  }
  function draw() {
    const {model,playing} = local.state;
    const pos = local.clock() || 0;
    G.clear();
    switch (current) {
      case 'library': case 'constellation':
        stars ||= library(G);
        stars(model,current==='constellation',reduced); break;
      case 'mix': levels(G,model,audio.meter()); break;
      case 'versions': versions(G,[modelFor('full'),modelFor('constellation')]); break;
      case 'master': vinyl(G,reduced?0:pos); break;
      default: timeline(G,model,pos,current,reduced?1:(performance.now()-changeAt)/550,playing);
    }
  }
  function resize() {
    stars = null;
    G.resize();
    if (!closed && current) draw();
  }
  const observer = new ResizeObserver(resize);
  function paint() {
    if (closed) return;
    if (performance.now()-changeAt<800 || (local.state.playing && current!=='versions')) draw();
    frame = requestAnimationFrame(paint);
  }
  function stage(name) {
    if (closed) return;
    if (!stages.includes(name)) throw new RangeError(name);
    if (name==='project' && current && current!=='project') {
      audio.stop();
      audio.seek(0);
    }
    current = name;
    const model = modelFor(name);
    local.set({version:model.version,model});
    // Prepare each replacement before the guide reveals it, so the clock
    // never has to wait on a decode at the constellation switch.
    if (name==='project' || name==='library') {
      const next = modelFor(name==='project' ? 'full' : 'constellation');
      for (const track of next.tracks) audio.prepareHover(track.ref);
    }
    const count = model.tracks.length;
    panel.querySelector('em').textContent = model.version==='live' ? 'LIVE' : model.version.toUpperCase();
    view.querySelector('strong').textContent = labels[name];
    view.querySelector('span').textContent = count===1 ? '1 traccia' : count+' tracce';
    changeAt = performance.now();
    draw();
    return ()=>name==='project'||name==='finale'?panel:view;
  }
  function close() {
    if (closed) return;
    closed = true;
    cancelAnimationFrame(frame);
    observer.disconnect();
    screen.remove();
    audio.update(null);
    audio.ctx?.close().catch(()=>{});
    if (previous && previousModel===store.state.model && !store.state.playing &&
        previous===store.services.audio && !document.hidden) previous.play();
  }
  try {
    previous?.stop();
    document.body.append(screen);
    audio.unlock();
    resize();
    observer.observe(G.canvas);
    stage('project');
    paint();
  } catch (error) {
    close();
    throw error;
  }
  return {
    stage,
    play() { if (!closed && current!=='project') return audio.play(); },
    pause() { if (!closed) { audio.stop(); draw(); } },
    close,
  };
}
