// Only the files are temporary. Studio opens, edits, plays and saves them
// with its production folder backend. No DOM, no global store or picker.
import {folderApi, ApiError, isoNow} from './api.js';
import {localLibrary} from './libreria-locale.js';
import {buildModel, nextVersionName} from './model.js';
import {planSound, dbToLin} from './audio.js';
import {encodeWav, parseWav} from './wav.js';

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
const patchCount = 64;
const ref = (id, number) => 'pack:supercastle/' + id + '/' + number + '.wav';
const roleOf = id => ({chord:'keys',glass:'synth'})[id] || id;
const bpm = 136;
const project = 'progetti/demo-supercastle';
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
      else if (s%2) hit(s+.11,s%4===1 ? .36 : .52);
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
    sounds[id] = {file:ref(id,bank),root_midi:root,role:roleOf(id),category};
    return {id,bus,sound:id,pan,gain_db,choke:id==='bass',parts:[{hits:score(id)}]};
  });
  return {schema:'roccia.arrangement/1',title:'Supercastle',bpm,bars:8,key:'G minor',
    end:{bar:8,tail_s:0},sections:{Giro:[0,4],Risposta:[4,8]},sounds,tracks};
}

// Small, deterministic local instruments. The library stars are variations
// of these patches. Studio handles pitch, envelopes, scheduling and mixing.
export function demoSample(file) {
  const [,id,num] = file.split(/[/.]/);
  const spec = parts.find(p=>p[0]===id);
  if (!spec || !Number.isInteger(+num) || +num<0 || +num>=patchCount || file!==ref(id,+num)) throw new Error('Suono di prova sconosciuto');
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

function catalog() {
  const tones = ['Ombra','Metallo'];
  const suoni = parts.flatMap(([id,label,category,,root_midi,,,duration_s],j)=>
    Array.from({length:patchCount},(_,i)=>{
      const tone = tones[i%2], shade = Math.floor(i/2);
      const brightness = [.14,.18,.49,.61,.8,.66][j];
      return {
        ref:ref(id,i),file:'motore/suoni/'+id+'/'+i+'.wav',
        name:label+' · '+tone+(shade ? ' '+(shade+1) : ''),
        category, role:roleOf(id), kind:'one_shot', root_midi, duration_s,
        x:brightness+.05*(i%2)+.13*shade/(patchCount/2),y:duration_s/1.8,
        genre_tags:['techno'],star:i<2,licence:'Roccia MCP',music_use:'free',
        credit:'Supercastle · Roccia MCP',description:'Sintesi locale · '+tone,
      };
    }));
  return {schema:'roccia.library/1',suoni};
}

// A dedicated File System Access tree per iframe. Only its root is passed to
// folderApi. Writes become visible atomically at close, including JSONL appends.
function memoryFolder() {
  let stamp = Date.now();
  function file(name,value='') {
    function snapshot(data) {
      stamp = Math.max(Date.now(),stamp+1);
      const metadata = {name,lastModified:stamp};
      // Indexing a directory must not synthesize hundreds of one-shots.
      if (typeof data==='function') {
        return {...metadata,
          get size() { return data().byteLength; },
          arrayBuffer:async()=>data(),
          text:async()=>new TextDecoder().decode(data()),
        };
      }
      return Object.assign(new Blob([data]),metadata);
    }
    let body = snapshot(value);
    return {
      name,kind:'file',getFile:async()=>body,
      async createWritable({keepExistingData}={}) {
        let data = keepExistingData ? body : new Blob(), pos = 0;
        return {
          async seek(n) { pos=n; },
          async write(chunk) {
            const bytes = new Blob([chunk]);
            data = new Blob([data.slice(0,pos),bytes,data.slice(pos+bytes.size)]);
            pos += bytes.size;
          },
          async close() { body=snapshot(data); },
          async abort() { data=null; },
        };
      },
    };
  }
  function directory(name) {
    const children = new Map();
    function child(key,kind,create) {
      if (!children.has(key) && create) children.set(key,kind==='file'?file(key):directory(key));
      const entry = children.get(key);
      if (!entry || entry.kind!==kind)
        throw new DOMException(key,entry?'TypeMismatchError':'NotFoundError');
      return entry;
    }
    return {
      name,kind:'directory',children,
      entries:()=>children.entries(),values:()=>children.values(),
      getFileHandle:async(k,o)=>child(k,'file',o?.create),
      getDirectoryHandle:async(k,o)=>child(k,'directory',o?.create),
      async removeEntry(k) { children.delete(k); },
      sub:k=>child(k,'directory',true),
    };
  }
  const root = directory('Supercastle · Prova temporanea');
  function parent(path) {
    const segments = path.split('/');
    const key = segments.pop();
    const dir = segments.reduce((d,k)=>d.sub(k),root);
    return [dir.children,key];
  }
  return {
    root,
    put(path,data) {
      const [children,name] = parent(path);
      children.set(name,file(name,typeof data==='object'?JSON.stringify(data):data));
    },
    has(path) { const [children,name]=parent(path); return children.has(name); },
    remove(path) { const [children,name]=parent(path); return children.delete(name); },
    versions() {
      const [entries]=parent(project+'/arrangements/live.json');
      const trash=entries.get('.cestino')?.children;
      const names=[...entries.keys(),...(trash?.keys() || [])];
      return names.filter(k=>/^v\d+\.json$/.test(k)).map(k=>k.slice(0,-5));
    },
  };
}

// Render the exact selected score for the vinyl player. Reuse Studio's event
// plan (pitch, choke and note cutoffs), then pan and soft-limit the stereo bus.
function printMix(arr) {
  const model = buildModel(arr), rate = 44100;
  const frames = Math.round(model.durationS*rate);
  const out = [new Float32Array(frames),new Float32Array(frames)];
  for (const tr of model.tracks) {
    const {channels,sampleRate} = parseWav(demoSample(tr.ref));
    const hits = planSound(tr.events,{
      bufDur:channels[0].length/sampleRate,root_midi:tr.root_midi,
      soundGain:dbToLin(tr.gain_db+tr.sound_gain_db),endS:model.durationS,
    });
    for (const hit of hits) {
      const at = Math.round(hit.start*rate);
      const n = Math.min(frames-at,Math.round(hit.dur*rate));
      const fade = hit.fade*rate;
      for (let side=0;side<2;side++) {
        const input = channels[side] || channels[0], output = out[side];
        const pan = (1+(side ? tr.pan : -tr.pan))*Math.PI/4;
        const level = Math.sin(pan)*hit.gain;
        for (let i=0;i<n;i++) {
          const s=i*hit.rate, k=Math.floor(s);
          if (k>=input.length) break;
          const sample = input[k]+((input[k+1] || 0)-input[k])*(s-k);
          output[at+i] += level*sample*(fade ? Math.min(1,(n-i)/fade) : 1);
        }
      }
    }
  }
  for (const channel of out) {
    for (let i=0;i<frames;i++) channel[i]=.91*Math.tanh(channel[i]*1.95);
  }
  return encodeWav(out,rate,16);
}

export function createDemoAPI() {
  const fs = memoryFolder(), index = catalog();
  fs.put('motore/libreria.json',index);
  for (const item of index.suoni) fs.put(item.file,()=>demoSample(item.ref));
  fs.put(project+'/project.json',{
    schema:'roccia.project/1',title:'Supercastle',bpm,key:'G minor',
    genre:'Techno',created:isoNow(),language:'it',
  });
  fs.put(project+'/NOTES.md','Supercastle · 8 battute in Sol minore. Stessa partitura, due costellazioni.');
  const api = folderApi(fs.root,localLibrary(index));
  // These are the only two folderApi methods that can acquire an external
  // directory (via IndexedDB or a picker). The demo never calls either one.
  api.init = async()=>{ api.first=await api.status(); };
  api.setupFolder = async()=>{ throw new ApiError('Chiudi la demo per cambiare cartella.',409); };
  Object.assign(api.caps,{libreria:true,scolpisci:true,registra:false});

  const watchers = new Set();
  api.watch = cb=>{
    watchers.add(cb);
    return ()=>watchers.delete(cb);
  };
  const draft = project+'/arrangements/live.json';
  const fileFor = version=>project+'/arrangements/'+version+'.json';
  const recordings = [];
  let active, revision = 0;
  function stage(name,notify=true) {
    const step = stages.indexOf(name);
    if (step<0) throw new RangeError(name);
    const changed = [];
    function write(path,data) { fs.put(path,data); changed.push(path); }
    function remove(path) { if (fs.remove(path)) changed.push(path); }
    let version = 'live';
    if (step<4) {
      const arrangement = demoArrangement(name);
      const messages = ['Progetto creato','Cassa','Basso','Accordi'];
      arrangement.meta = {roccia_live:{revision:++revision,message:messages[step]}};
      write(draft,arrangement);
    } else {
      remove(draft);
      const bank = step>=stages.indexOf('constellation') ? 1 : 0;
      for (let i=0;i<=bank;i++) {
        // Keep every manual save, even when it occupies the next number.
        if (recordings[i] && fs.has(fileFor(recordings[i].version))) continue;
        const arrangement = demoArrangement(i?'constellation':'full');
        arrangement.title += i ? ' · Metallo' : ' · Ombra';
        const version = nextVersionName(fs.versions());
        write(fileFor(version),arrangement);
        recordings[i] = {version,arrangement};
      }
      version = recordings[bank].version;
    }
    if (recordings[1]) {
      const {version:final,arrangement} = recordings[1];
      const mix = project+'/renders/'+final+'/mix.wav';
      const marker = project+'/.studio-final.json';
      if (step>=stages.indexOf('master')) {
        if (!fs.has(mix)) {
          let wav;
          write(mix,()=>{ wav ||= printMix(arrangement); return wav.slice(0); });
          write(marker,{base:recordings[0].version,final});
        }
      } else {
        remove(mix);
        remove(marker);
      }
    }
    active = name;
    if (notify && changed.length) for (const cb of watchers) cb(changed,{reset:false});
    return version;
  }
  api.demo = {project,stageNames:[...stages],stage,current:()=>active};
  stage('project',false);
  return api;
}
