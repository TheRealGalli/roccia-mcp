// The files already share a listening level. Do not send them through the
// mixer or Auto a second time. Keep transport and fades identical to masters.
import { checkTrialAudio, masterPlayer } from './master-prove.js';

const seconds=t=>t.toFixed(2).replace('.',',')+' s';

function add(parent,tag,text='',css='') {
  const item=document.createElement(tag);
  item.textContent=text;
  item.className=css;
  if (tag==='button') item.type='button';
  parent.append(item);
  return item;
}

// A report supplies opaque clip objects, never paths. Obtain the frame count
// from the actual WAV chunk, including when a metadata chunk precedes it.
export async function decodeEffect(ctx,wav) {
  if (!(wav instanceof ArrayBuffer) || wav.byteLength>6*48000*30+4096) throw Error();
  const data=new DataView(wav);
  let frames=0;
  for (let i=12;i+8<=wav.byteLength;) {
    const n=data.getUint32(i+4,true);
    if (data.getUint32(i)===0x64617461) { frames=n/6; break; }
    i+=8+n+n%2;
  }
  if (!Number.isInteger(frames) || frames<1) throw Error();
  const buffer=await ctx.decodeAudioData(checkTrialAudio(wav,frames));
  if (buffer.numberOfChannels!==2 || Math.abs(buffer.length/buffer.sampleRate-frames/48000)>2/buffer.sampleRate) throw Error();
  const edge=Math.min(Math.round(buffer.sampleRate*.002),Math.floor(buffer.length/2));
  for (let c=0;c<2;c++) {
    const samples=buffer.getChannelData(c);
    for (let j=0;j<edge;j++) {
      samples[j]*=j/edge;
      samples[buffer.length-1-j]*=j/edge;
    }
  }
  return buffer;
}

export function openEffects(store,report) {
  const {project,model,version}=store.state;
  const {api,audio,actions,midi}=store.services;
  const same=()=>{
    const s=store.state;
    return s.project?.p===project?.p && s.model===model && s.version===version &&
      !s.dirty && !s.voiceRec && !s.demo && !api?.demo && !midi?.pending?.length;
  };
  if (document.querySelector('dialog[open]')) return;
  if (!project?.p || !model || !same() || report?.base!==version || !api?.effectAudio ||
      !Array.isArray(report?.clips) || report.clips.length<2 || report.clips.length>4)
    return actions.toast('Apri la versione salvata della prova per confrontare gli effetti.');

  const dialog=add(document.body,'dialog','','mix-finale confronto-effetti');
  dialog.setAttribute('aria-labelledby','ce-title');
  const exit=add(dialog,'button','×');
  exit.setAttribute('aria-label','Chiudi confronto effetti');
  add(dialog,'div',version+' · '+report.track,'mf-eyebrow');
  add(dialog,'h2','Confronta effetti').id='ce-title';
  const pair=report.scope==='pair';
  add(dialog,'p',pair ? 'Due sorgenti insieme. Cambia solo il trattamento della traccia indicata.' :
    'Sorgente isolata, prima degli insert e del mix. A è l’originale.');
  const list=add(dialog,'div','','ce-list');
  const choices=report.clips.map((clip,i)=>{
    const choice=add(list,'button','','ce-clip');
    choice.dataset.id=clip.id;
    choice.setAttribute('aria-pressed',String(!i));
    add(choice,'strong',clip.id);
    add(choice,'span',clip.label);
    choice.disabled=true;
    choice.onclick=()=>listen(i);
    return choice;
  });
  const controls=add(dialog,'div','','ce-controls');
  const play=add(controls,'button','Ascolta','ce-play');
  const seek=add(controls,'input','','ce-seek');
  Object.assign(seek,{type:'range',min:'0',step:'0.001',value:'0'});
  seek.setAttribute('aria-label','Posizione nel passaggio');
  const clock=add(controls,'span','—','ce-clock');
  play.disabled=seek.disabled=true;
  const message=add(dialog,'p','Carico le prove…','ce-status');
  message.setAttribute('role','status');
  const retry=add(controls,'button','Riprova','ce-retry');
  retry.hidden=true;
  add(dialog,'p','Loop a volume pareggiato. Cambia prova allo stesso istante e indica la scelta in chat. Qui ascolti soltanto.','mf-note');

  let active=true, token=0, frame, selected=0, player=null;
  function paint() {
    cancelAnimationFrame(frame);
    if (!active || !player) return;
    const position=player.position();
    seek.value=String(position);
    clock.textContent=seconds(position)+' / '+seconds(player.duration);
    play.textContent=player.playing?'Pausa':'Ascolta';
    if (player.playing) frame=requestAnimationFrame(paint);
  }
  function stop() {
    token++;
    player?.pause();
    paint();
  }
  function close() {
    if (!active) return;
    active=false;
    stop();
    off();
    window.removeEventListener('pagehide',close);
    if (dialog.open) dialog.close();
    dialog.remove();
    player=null;
  }
  async function listen(index) {
    if (!active || !player || !same()) return;
    const ticket=++token;
    try {
      if (!player.playing) {
        audio.stop?.();
        audio.preview?.(null);
        await audio.unlock?.();
        if (!active || ticket!==token || !same() || store.state.playing) return;
        if (audio.ctx.state!=='running') throw Error();
      }
      selected=index;
      player.select(index);
      if (!player.playing) player.play();
      choices.forEach((choice,i)=>choice.setAttribute('aria-pressed',String(i===index)));
      message.textContent='In ascolto · '+report.clips[index].id;
      paint();
    } catch {
      if (!active || ticket!==token) return;
      stop();
      message.textContent='Controlla l’uscita audio e premi Ascolta per riprovare.';
    }
  }
  async function load() {
    const ticket=++token;
    retry.hidden=true;
    message.textContent='Carico le prove…';
    try {
      const ctx=audio.ctx;
      const buffers=await Promise.all(report.clips.map(async clip=>{
        const wav=await api.effectAudio(report,clip);
        if (active && ticket===token) return decodeEffect(ctx,wav);
      }));
      if (!active || ticket!==token || !same()) return;
      player=masterPlayer(ctx,buffers);
      choices.forEach(choice=>choice.disabled=false);
      play.disabled=seek.disabled=false;
      seek.max=String(player.duration);
      message.textContent='Scegli una prova per ascoltarla.';
      paint();
    } catch {
      if (!active || ticket!==token) return;
      message.textContent='Prove non disponibili o non allineate. Verifica la versione con l’AI.';
      retry.hidden=false;
    }
  }
  const off=store.on('change',()=>{
    if (!same()) close();
    else if (store.state.playing && player) {
      stop();
      message.textContent='Prova in pausa · il brano è in riproduzione.';
    }
  });
  seek.oninput=()=>{player?.seek(Number(seek.value));paint();};
  retry.onclick=load;
  play.onclick=()=>{
    if (!player?.playing) return listen(selected);
    stop();
    message.textContent='In pausa · '+report.clips[selected].id;
  };
  dialog.onkeydown=e=>{
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const index=Number(e.key)-1;
    if (Number.isInteger(index) && choices[index]) {
      e.preventDefault();
      if (!e.repeat) choices[index].click();
    }
  };
  exit.onclick=close;
  dialog.oncancel=e=>{e.preventDefault();close();};
  dialog.onclose=close;
  window.addEventListener('pagehide',close);
  dialog.showModal();
  load();
  return dialog;
}
