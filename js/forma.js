// The choice belongs to the mounted sound view, never to the next project.
import { savedSculpt, saveSculpt, sculptBlock } from './gesto.js';

export function brushSettings() {
  return {explore:false, radius:0, tool:'auto', native:false, align:'relative'};
}

export function localEdit(buffer, out, {at,radius,db,tone,tool}) {
  const n=buffer.length, pos=at*(n-1), span=Math.max(1,radius*n);
  const a=Math.max(0,Math.ceil(pos-span)), b=Math.min(n,Math.floor(pos+span)+1);
  const sr=buffer.sampleRate;
  const amount=Math.max(-1,Math.min(1,tone+db/(db<0?15:7)));
  const alpha=1-Math.exp(-2*Math.PI*(tool==='body'?360:2600)/sr);
  const gain=10**(db/20);
  for (let ch=0;ch<buffer.numberOfChannels;ch++) {
    const src=buffer.getChannelData(ch), dst=out.getChannelData(ch);
    const other=buffer.getChannelData((ch+1)%buffer.numberOfChannels);
    dst.set(src);
    if (tool!=='volume' && amount===0) continue;
    let lp=src[a] || 0;
    for(let i=a;i<b;i++) {
      const v=src[i], w=(1-((i-pos)/span)**2)**2;
      lp+=alpha*(v-lp);
      let target;
      switch(tool) {
        case 'body': target=v+amount*.85*lp; break;
        case 'light': target=v+amount*(v-lp); break;
        case 'attack': target=v*(1+amount*Math.exp(-Math.abs(i-pos)/(sr*.018))*1.5); break;
        case 'tail': target=v*10**(amount*.6*(i-a)/(b-a)); break;
        case 'texture': target=amount<0?v+amount*(v-lp):Math.tanh(v*(1+5*amount))/(1+amount); break;
        case 'space': {
          const delay=Math.max(1,Math.round(Math.min(sr*.043,(b-a)*.3)));
          const tap=i-a>=delay?other[i-delay]:0;
          target=v+.42*amount*tap;
          break;
        }
        case 'width': target=v+amount*.5*(v-other[i]); break;
        case 'motion': target=v*(1+.65*amount*Math.sin(2*Math.PI*(i-a)*4/sr)); break;
        case 'clean': target=v*Math.min(1,Math.abs(v)/(.0001+.05*Math.abs(amount))); break;
        default: target=v*gain;
      }
      dst[i]=v+w*(target-v);
    }
  }
  return out;
}

// Audition trim on the selected PCM only. Never write the trim to the score.
export function matchDb(a,b) {
  let x=0,y=0;
  for (let c=0;c<a.numberOfChannels;c++) {
    const left=a.getChannelData(c),right=b.getChannelData(c%b.numberOfChannels);
    const n=Math.min(left.length,right.length);
    for(let i=0;i<n;i++) { x+=left[i]*left[i]; y+=right[i]*right[i]; }
  }
  return x>1e-10 && y>1e-10 ? Math.min(12,Math.max(-12,10*Math.log10(x/y))) : 0;
}

export const tools={auto:'Forma completa',volume:'Volume',body:'Corpo',light:'Luce',attack:'Attacco',tail:'Coda',
  texture:'Materia',space:'Spazio · eco breve',width:'Ampiezza stereo',motion:'Movimento · tremolo',clean:'Pulizia · soglia'};
function add(root,tag,text='',cls='') {
  const el=document.createElement(tag);
  el.textContent=text;
  if (cls) el.className=cls;
  root.appendChild(el);
  return el;
}
function button(root,label,fn) {
  const b=add(root,'button',label);
  b.type='button'; b.onclick=fn;
  return b;
}
function options(root,title,values,current,fn) {
  const label=add(root,'label',title);
  const sel=add(label,'select');
  for(const [k,v] of Object.entries(values)) {
    const opt=add(sel,'option',v); opt.value=k;
  }
  sel.value=current;
  sel.onchange=()=>fn(sel.value);
  return sel;
}
export function brushPanel(root,settings,{wave,native,change,compare,cancelNative}) {
  const field=add(root,'fieldset','','forma-field');
  add(field,'legend','Forma');
  const mode=options(field,'Timbro',{model:'Modella · conserva',explore:'Esplora · varia'},settings.explore?'explore':'model',v=>{
    settings.explore=v==='explore';
    if (settings.explore) settings.tool='auto';
    if (tool) tool.value=settings.tool;
    change();
  });
  let tool;
  if (wave) {
    tool=options(field,'Pennello',tools,settings.tool,v=>{
      settings.tool=v;
      if (v!=='auto') {settings.explore=false;mode.value='model';}
      change();
    });
    const label=add(field,'label','Raggio · ms');
    const r=add(label,'input');
    Object.assign(r,{type:'number',min:0,max:10000,step:1,value:settings.radius});
    r.onchange=()=>{settings.radius=Math.max(0,Math.min(10000,Math.round(Number(r.value)||0)));r.value=settings.radius;change();};
    options(field,'Allinea',{relative:'Per forma',time:'Stesso istante',peak:'Al picco'},settings.align,v=>{settings.align=v;});
    if (native) options(field,'Nota synth',{off:'Immediata',on:'Ricalcola in locale'},settings.native?'on':'off',v=>{settings.native=v==='on';});
    add(field,'small','Raggio 0 automatico. I pennelli specifici agiscono solo sulla zona del file. Forma completa può modificare anche EQ e catena della riga.');
    if (compare) {
      const ab=button(field,'A · Originale',()=>{ab.textContent=compare()?'B · Prova':'A · Originale';});
      add(field,'small','Confronto della zona nella traccia. Pareggio RMS del campione in prova, massimo ±12 dB. Gli insert possono cambiare il livello.');
    }
    if (cancelNative) button(field,'Usa subito l’ascolto corrente',cancelNative);
  } else add(field,'small','Esplora può sostituire fino a due strumenti compatibili. Modella mantiene le sorgenti.');
}

export const controls={
  saturate:{drive:['Drive',1,12,.01,1.3]},
  compressor:{threshold_db:['Soglia dB',-80,0,.1,-18],ratio:['Rapporto',1,20,.1,3],attack_ms:['Attacco ms',.1,500,.1,12],release_ms:['Rilascio ms',1,1000,1,90]},
  gain:{db:['Livello dB',-80,24,.1,0]},
  reverb:{room:['Stanza',0,1,.01,.45],wet:['Mandata',0,1,.01,.1],damping:['Smorzamento',0,1,.01,.55],hp:['Taglio Hz',20,5000,1,240]}
};
const names={saturate:'Saturazione',compressor:'Compressore',gain:'Livello',reverb:'Riverbero'};
const defaults=effect=>({effect,params:Object.fromEntries(Object.entries(controls[effect]).map(([k,a])=>[k,a[4]]))});

export function rackEditor(section,dialog,store,id,arr,trial) {
  const row=arr.tracks.find(t=>t.id===id);
  if (!row) return;
  const block=sculptBlock(arr,id);
  const external=(row.inserts || []).filter((_,i)=>!block || i<block.index || i>=block.index+block.steps.length);
  for(const s of external) add(section,'small',(s.bypass || s.mix===0?'Escluso':'Motore / stampa')+' · '+(s.effect==='plugin'?s.params?.name:s.effect));
  if (block) add(section,'small', 'Forma · anteprima Web Audio · '+(arr.meta?.roccia_rack?.[id]?.order==='post_eq'?'dopo EQ':'ordine precedente nel render'));
  if (arr.meta?.roccia_locks?.[id]?.includes('inserts')) {
    add(section,'small','Effetti bloccati · sblocca in Tela → Azioni → Alternative e blocchi.');
    return;
  }
  if (trial || store.state.version==='live') return;
  if (!block && arr.meta?.roccia_sculpt?.[id]?.length) {
    add(section,'small','Catena cambiata o ambigua · verifica gli insert prima di modificare Forma.');
    return;
  }
  const details=add(section,'details','','forma-editor');
  add(details,'summary','Modifica catena · riga intera');
  const field=add(details,'fieldset','','forma-field');
  const original=structuredClone(savedSculpt(arr,id) || []);
  let steps=structuredClone(original);
  const lock=new Set(arr.meta?.roccia_rack?.[id]?.locked || []);
  const {audio,actions}=store.services;
  const model=store.state.model;
  let changed=false, originalOn=false;
  const reset=()=>{
    if (changed && store.state.model===model) audio.setLive(id,null);
    changed=false;
  };
  dialog.addEventListener('close',reset);
  dialog.addEventListener('forma-close',reset);
  const preview=()=>{
    if (store.state.model!==model) return dialog.close();
    changed=true;
    audio.setLive(id,{sculpt:structuredClone(originalOn?original:steps)},true);
    if (!store.state.playing && row.sound) audio.playHit?.(id,1);
  };
  const paint=()=>{
    field.replaceChildren();
    for(const [i,s] of steps.entries()) {
      if (!Object.hasOwn(controls,s.effect)) continue;
      s.params ??= {};
      const line=add(field,'article');
      add(line,'strong',names[s.effect]);
      const fixed=arr.meta?.roccia_rack?.[id]?.locked?.includes(s.effect);
      if(fixed) {
        button(line,lock.has(s.effect)?'Sblocca':'Annulla sblocco',()=>{
          if(lock.has(s.effect)) lock.delete(s.effect); else lock.add(s.effect);
          paint();
        });
        add(line,'small','Per modificare sblocca e conferma con Tieni catena.');
        continue;
      }
      button(line,s.bypass?'Attiva':'Bypass',()=>{s.bypass=!s.bypass;paint();preview();});
      button(line,lock.has(s.effect)?'Sblocca':'Blocca',()=>{
        if(lock.has(s.effect)) lock.delete(s.effect); else lock.add(s.effect);
        paint();
      });
      if (i && s.effect!=='reverb') button(line,'↑',()=>{steps.splice(i,1);steps.splice(i-1,0,s);paint();preview();});
      button(line,'Rimuovi',()=>{steps.splice(i,1);lock.delete(s.effect);paint();preview();});
      for (const [k,[label,lo,hi,step,fallback]] of Object.entries(controls[s.effect])) {
        const input=add(add(field,'label',label),'input');
        Object.assign(input,{type:'number',min:lo,max:hi,step,value:s.params[k]??fallback});
        input.oninput=()=>{
          if(!Number.isFinite(input.valueAsNumber)) return;
          s.params={...s.params,[k]:Math.max(lo,Math.min(hi,input.valueAsNumber))};
          preview();
        };
        input.onchange=()=>{input.value=s.params[k]??fallback;};
      }
    }
    for (const [effect,label] of Object.entries(names)) if (!steps.some(s=>s.effect===effect))
      button(field,'+ '+label,()=>{steps.splice(steps.at(-1)?.effect==='reverb'?steps.length-1:steps.length,0,defaults(effect));paint();preview();});
    add(field,'small','Blocca conserva i valori nei gesti successivi. Il riverbero resta in mandata. Chiudi per annullare.');
    button(field,originalOn?'B · Modifica':'A · Salvata',()=>{originalOn=!originalOn;paint();preview();});
    button(field,'Copia rack',()=>{store.services.formaClipboard=structuredClone(steps);actions.toast?.('Catena copiata');});
    if(!arr.meta?.roccia_rack?.[id]?.locked?.length && store.services.formaClipboard) button(field,'Incolla',()=>{steps=structuredClone(store.services.formaClipboard);lock.clear();paint();preview();});
    button(field,'Salva preset',()=>{
      const name=window.prompt('Nome del preset');
      if(!name?.trim()) return;
      try{localStorage.setItem('roccia.rack.'+name.trim(),JSON.stringify(steps));paint();}catch{actions.toast?.('Memoria locale non disponibile.');}
    });
    try {
      const keys=Object.keys(localStorage).filter(k=>k.startsWith('roccia.rack.'));
      if(keys.length && !arr.meta?.roccia_rack?.[id]?.locked?.length) options(field,'Preset',{'':'Scegli…',...Object.fromEntries(keys.map(k=>[k,k.slice(12)]))},'',key=>{
        if(!key) return;
        try{
          const source=JSON.parse(localStorage.getItem(key));
          if(!Array.isArray(source) || source.length>4 || new Set(source.map(s=>s.effect)).size!==source.length) throw Error();
          const restored=source.map(s=>{
            if(!Object.hasOwn(controls,s.effect)) throw Error();
            const r=defaults(s.effect);
            for(const [k,[,lo,hi]] of Object.entries(controls[s.effect])) {
              const v=s.params[k]??r.params[k];
              if(!Number.isFinite(v) || v<lo || v>hi) throw Error();
              r.params[k]=v;
            }
            return {...r,bypass:!!s.bypass};
          });
          steps=restored;lock.clear();paint();preview();
        }catch{actions.toast?.('Preset non valido.');}
      });
    } catch { /* local storage can be disabled */ }
    button(field,'Tieni catena',()=>{
      if(store.state.model!==model) return dialog.close();
      dialog.dispatchEvent(new Event('forma-close'));
      if(actions.apply('Catena · '+id,a=>{saveSculpt(a,id,steps,{replace:true,locked:[...lock]});return a;})!==null) dialog.close();
    });
  };
  details.ontoggle=()=>{ if (details.open) paint(); else {reset();steps=structuredClone(original);originalOn=false;
    lock.clear();for(const name of arr.meta?.roccia_rack?.[id]?.locked || []) lock.add(name);} };
}
