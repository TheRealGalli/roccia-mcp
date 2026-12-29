import { language, t } from './lingua.js';
// Only the files are temporary. Studio opens, edits, plays and saves them
// with its production folder backend. No DOM, no global store or picker.
import {folderApi, ApiError, isoNow} from './api.js';
import {localLibrary} from './libreria-locale.js';
import {buildModel, nextVersionName} from './model.js';
import {planSound, planStem, stemPlacements, dbToLin} from './audio.js';
import {setVoiceTake} from './linee-voce.js';
import {saveMontage, spliceTake} from './take-montage.js';
import {encodeWav, parseWav} from './wav.js';

const stages = [
  'project','setup','kick','bass','music','full','lines','chat','solo','library','constellation','save',
  'voice','input','start','takes','doubles','comp','vocalchat','mix','auto','versions','master','stems','daw','finale',
];
const parts = [
  // id, label, category, bus, MIDI root, gain, pan, length
  ['kick',t('Cassa','Kick'),'drums','drums',31,-5,0,.43],
  ['bass',t('Basso','Bass'),'bass','bass',31,-8,0,.33],
  ['chord',t('Accordi','Chords'),'keys','music',55,-16,-.16,1.35],
  ['snare',t('Rullante','Snare'),'drums','drums',null,-11,.06,.25],
  ['hat','Hi-hat','perc','drums',null,-14,.27,.15],
  ['glass',t('Vetro','Glass'),'synth','music',67,-14,.36,1.65],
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

// The studio stores alternatives in meta.voice_takes, with exactly one
// active stem per lane. Times inside a montage recipe are song seconds.
const layers = ['full','constellation','takes','doubles','comp'];
const labels = [t('Ombra','Shadow'),t('Metallo','Metal'),t('Voce','Voice'),t('Doppie','Doubles'),t('Montaggio','Comp')];
const layerAt = step => layers.findLastIndex(name=>step>=stages.indexOf(name));
const lead = ['parts/voce-t1.wav','parts/voce-t2.wav','parts/voce-montaggio.wav'];
const doubles = ['parts/doppie-t1.wav','parts/doppie-t2.wav'];
const rate = 44100;
const bar = 240/bpm;
const take = stem=>({stem,parts:[{from:0,to:8,length_bars:8}]});
function vocals(arr,layer) {
  function line(id,files,role,gain_db,pan) {
    arr.tracks.push({id,role,bus:'vocals',gain_db,pan,...take(files[0])});
    arr=setVoiceTake(arr,id,null,take(files[1]));
    arr=setVoiceTake(arr,id,0);
  }
  if (layer>=2) line('voce',lead,'lead',-7,0);
  if (layer>=3) line('voce-2',doubles,'doubles',-12,.22);
  if (layer>=4) {
    const base=take(lead[0]);
    const step={action:'replace',from:4*bar,to:8*bar,source:take(lead[1])};
    arr=saveMontage(arr,'voce',lead[2],{base,steps:[step],parts:base.parts,bpm});
  }
  return arr;
}

// A glottal pulse and three parallel formants produce wordless open vowels.
// The takes differ in phrasing, timing, breath, pitch drift and vowel shape.
// The quieter backing part answers the lead, with no microphone or network.
function sing(back,alt) {
  const pcm=new Float32Array(Math.round(8*bar*rate));
  const {sin,cos,exp,PI,round}=Math;
  const vowels=[[680,1120,2540],[455,830,2490],[350,1550,2340],[570,1720,2590]];
  const phrase=[
    [0,2,7,55,0],[0,11,3,58,1],[1,1,11,62,1],
    [2,3,5,60,2],[2,9,4,57,1],[3,2,10,55,0],
    [4,2,6,58,3],[4,10,4,62,0],[5,1,11,63,1],
    [6,3,4,60,0],[6,9,4,57,2],[7,1,12,55,1],
  ];
  let seed=back?179:751;
  if (alt) seed+=11;
  for (const [b,step,beats,note,vowel] of phrase) {
    if (back && b%2===0 && step<8) continue;
    const start=round(rate*((b+step/16)*bar+(back ? .025:0)+(alt ? .017:0)));
    const duration=(beats+(alt && b%2 ? 1:0))*bar/16;
    const pitch=note + (back && b%2 ? -12:0) + (alt && b===5 ? -5 : 0);
    const hz=440*2**((pitch-69)/12);
    const formants=vowels[(vowel+(alt?1:0)+(back?1:0))%vowels.length];
    const filters=formants.map((f,i)=>{
      const r=exp(-PI*[90,118,180][i]/rate);
      const w=2*PI*f*(back ? .95:1)/rate;
      return {a:2*r*cos(w),b:r*r,c:(1-r)*sin(w)*[1,.74,.34][i],u:0,v:0};
    });
    let phase=0, peak=.0001;
    const length=round(rate*duration);
    for (let i=0;i<length;i++) {
      const t=i/rate;
      const vibrato=.006*sin(2*PI*(alt?5.4:5.1)*t+b)*Math.min(1,t*3);
      phase+=hz*(1+vibrato-.04*exp(-t*48)+(back ? .003:0))/rate;
      if (phase>=1) phase-=1;
      const pulse=phase<.46 ? sin(PI*phase/.46) : phase<.68 ? -2.09*sin(PI*(phase-.46)/.22) : 0;
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      const drive=pulse+(seed/2147483648-1)*(.055+.33*exp(-t*26));
      let sample=0;
      for (let k=0;k<3;k++) {
        const f=filters[k];
        const filtered=f.c*drive+f.a*f.u-f.b*f.v;
        f.v=f.u;
        f.u=filtered;
        sample+=filtered;
      }
      const env=Math.min(1,t/.052,(duration-t)/.119)*(.87+.13*sin(PI*t/duration));
      pcm[start+i]=sample*env;
      peak=Math.max(peak,Math.abs(sample));
    }
    const gain=(step>8 ? .57:.77)/peak;
    for (let i=0;i<length;i++) pcm[start+i]*=gain;
  }
  const tap=round(rate*bar*3/16);
  for (let i=tap;i<pcm.length;i++) {
    pcm[i]=(pcm[i]+.23*pcm[i-tap])*Math.min(1,(pcm.length-i)/3000);
  }
  return pcm;
}

function voiceFiles() {
  const cache=new Map();
  return function read(file) {
    if (!cache.has(file)) {
      let pcm;
      if (file===lead[2]) {
        const base=parseWav(read(lead[0])).channels;
        const donor=parseWav(read(lead[1])).channels[0].subarray(Math.round(4*bar*rate));
        pcm=spliceTake(base,[donor],{action:'replace',from:4*bar,to:8*bar},rate,0);
      } else {
        pcm=[sing(doubles.includes(file),file===lead[1] || file===doubles[1])];
      }
      cache.set(file,encodeWav(pcm,rate,16));
    }
    return cache.get(file).slice(0);
  };
}

export function demoArrangement(stage) {
  const i = stages.indexOf(stage);
  if (i<0) throw new RangeError(stage);
  const layer = layerAt(i);
  const bank = layer>=1 ? 1 : 0;
  const sounds = {};
  const count = layer<0 ? Math.max(0,i-stages.indexOf('setup')) : parts.length;
  const tracks = parts.slice(0,count).map(([id,,category,bus,root,gain_db,pan])=>{
    sounds[id] = {file:ref(id,bank),root_midi:root,role:roleOf(id),category};
    return {id,bus,sound:id,pan,gain_db,choke:id==='bass',parts:[{hits:score(id)}]};
  });
  return vocals({schema:'roccia.arrangement/1',title:'Supercastle',bpm,bars:8,key:'G minor',
    end:{bar:8,tail_s:0},sections:{[t('Giro','Loop')]:[0,4],[t('Risposta','Response')]:[4,8]},sounds,tracks},layer);
}

// Small, deterministic local instruments. The library stars are variations
// of these patches. Studio handles pitch, envelopes, scheduling and mixing.
export function demoSample(file) {
  const [,id,num] = file.split(/[/.]/);
  const spec = parts.find(p=>p[0]===id);
  if (!spec || !Number.isInteger(+num) || +num<0 || +num>=patchCount || file!==ref(id,+num)) throw new Error(t('Suono di prova sconosciuto','Unknown demo sound'));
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
  const tones = [t('Ombra','Shadow'),t('Metallo','Metal')];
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
        credit:'Supercastle · Roccia MCP',description:t('Sintesi locale · ','Local synthesis · ')+tone,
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
  const root = directory(t('Supercastle · Prova temporanea','Supercastle · Temporary demo'));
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
function printMix(arr,readVoice) {
  const model = buildModel(arr);
  const frames = Math.round(model.durationS*rate);
  const out = [new Float32Array(frames),new Float32Array(frames)];
  for (const tr of model.tracks) {
    const stem=tr.kind==='stem';
    const {channels,sampleRate} = parseWav(stem ? readVoice(tr.ref) : demoSample(tr.ref));
    const bufDur=channels[0].length/sampleRate;
    const hits = stem ? planStem(stemPlacements(tr.loops,model.barS,bufDur),bufDur,model.durationS)
      : planSound(tr.events,{bufDur,root_midi:tr.root_midi,
          soundGain:dbToLin(tr.sound_gain_db),endS:model.durationS});
    for (const hit of hits) {
      const at = Math.round(hit.start*rate);
      const n = Math.min(frames-at,Math.round(hit.dur*rate));
      const fade = hit.fade*rate;
      for (let side=0;side<2;side++) {
        const input = channels[side] || channels[0], output = out[side];
        const pan = (1+(side ? tr.pan : -tr.pan))*Math.PI/4;
        const level = Math.sin(pan)*hit.gain*dbToLin(tr.gain_db);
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
    genre:'Techno',created:isoNow(),language,
  });
  fs.put(project+'/NOTES.md',t('Supercastle · 8 battute in Sol minore. Stessa partitura, due costellazioni.','Supercastle · 8 bars in G minor. One score, two constellations.'));
  const api = folderApi(fs.root,localLibrary(index));
  // These are the only two folderApi methods that can acquire an external
  // directory (via IndexedDB or a picker). The demo never calls either one.
  api.init = async()=>{ api.first=await api.status(); };
  api.setupFolder = async()=>{ throw new ApiError(t('Chiudi la demo per cambiare cartella.','Close the demo to switch folders.'),409); };
  Object.assign(api.caps,{libreria:true,scolpisci:true,registra:false});

  const watchers = new Set();
  api.watch = cb=>{
    watchers.add(cb);
    return ()=>watchers.delete(cb);
  };
  const draft = project+'/arrangements/live.json';
  const fileFor = version=>project+'/arrangements/'+version+'.json';
  const recordings = [];
  const readVoice = voiceFiles();
  let active, revision = 0;
  function stage(name,notify=true) {
    const step = stages.indexOf(name);
    if (step<0) throw new RangeError(name);
    const changed = [];
    function write(path,data) { fs.put(path,data); changed.push(path); }
    function remove(path) { if (fs.remove(path)) changed.push(path); }
    let version = 'live';
    const bank=layerAt(step);
    if (bank<0) {
      const arrangement = demoArrangement(name);
      const messages = [t('Progetto creato','Project created'),t('136 BPM · Sol minore','136 BPM · G minor'),t('Cassa','Kick'),t('Basso','Bass'),t('Accordi','Chords')];
      arrangement.meta = {roccia_live:{revision:++revision,message:messages[step]}};
      write(draft,arrangement);
    } else {
      remove(draft);
      for (let i=0;i<=bank;i++) {
        // Keep every manual save, even when it occupies the next number.
        if (recordings[i] && fs.has(fileFor(recordings[i].version))) continue;
        const arrangement = demoArrangement(layers[i]);
        arrangement.title += ' · '+labels[i];
        for (const takes of Object.values(arrangement.meta?.voice_takes || {})) {
          for (const {stem} of takes) {
            if (!fs.has(project+'/'+stem)) write(project+'/'+stem,()=>readVoice(stem));
          }
        }
        const version = nextVersionName(fs.versions());
        write(fileFor(version),arrangement);
        recordings[i] = {version,arrangement};
      }
      version = recordings[bank].version;
    }
    if (recordings[layers.length-1]) {
      const {version:final,arrangement} = recordings[layers.length-1];
      const mix = project+'/renders/'+final+'/mix.wav';
      const marker = project+'/.studio-final.json';
      if (step>=stages.indexOf('master')) {
        if (!fs.has(mix)) {
          let wav;
          write(mix,()=>{ wav ||= printMix(arrangement,readVoice); return wav.slice(0); });
          write(marker,{base:recordings[1].version,final});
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
