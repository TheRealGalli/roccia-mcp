import { t as text } from './lingua.js';
// The finished file has an independent transport. Nothing from this player
// is routed back through the editor, its automation, Auto or the limiter.
const turn=Math.PI*2;
const clamp=(v,d)=>Math.min(d,Math.max(0,v));
const clock=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');
export function scrub(time,from,to,duration) {
  const arc=Math.atan2(Math.sin(to-from),Math.cos(to-from));
  return clamp(time+arc*duration/turn,duration);
}

// A short, band-limited friction sound follows the hand. It stays out of
// the song graph and recorded material. Reuse the selected device/context.
function scratch(ctx) {
  if (!ctx?.createBufferSource || ctx.state!=='running') return;
  const noise=ctx.createBuffer(1,Math.ceil(ctx.sampleRate*.4),ctx.sampleRate);
  const x=noise.getChannelData(0);
  for (let i=0;i<x.length;i++) x[i]=Math.random()*2-1;
  const src=ctx.createBufferSource(),filter=ctx.createBiquadFilter(),amp=ctx.createGain();
  src.buffer=noise;
  src.loop=true;
  filter.type='bandpass';
  filter.Q.value=3.5;
  amp.gain.value=0;
  src.connect(filter).connect(amp).connect(ctx.destination);
  src.start();
  return {
    move(speed) {
      const t=ctx.currentTime,pressure=Math.min(1,Math.abs(speed)/1.6);
      filter.frequency.setTargetAtTime((speed<0?390:530)+pressure*1750,t,.016);
      src.playbackRate.setTargetAtTime(.48+pressure*1.35,t,.01);
      amp.gain.cancelScheduledValues(t);
      amp.gain.setTargetAtTime(.14*pressure,t,.006);
      amp.gain.setTargetAtTime(0,t+.032,.018);
    },
    end() {
      const t=ctx.currentTime;
      amp.gain.cancelScheduledValues(t);
      amp.gain.setTargetAtTime(0,t,.007);
      src.onended=()=>{src.disconnect(); filter.disconnect(); amp.disconnect();};
      src.stop(t+.06);
    },
  };
}

// Rasterise the pressing once. Only the phase and the specular light move
// during playback. A radial lookup keeps the fine grooves cheap to draw.
export function drawVinyl(canvas) {
  const ctx=canvas.getContext('2d');
  if (!ctx) return;
  const w=canvas.width, half=w/2, image=ctx.createImageData(w,w);
  const grooves=new Float32Array(w*4+1);
  for (let i=0;i<grooves.length;i++) {
    const r=i/(w*4);
    const groove=Math.sin(660*r+1.6*Math.sin(93*r));
    grooves[i]=19+groove*6+3*Math.sin(186*r)+2*Math.sin(31*r);
    if ((r>.58 && r<.59) || (r>.793 && r<.799) || r>.954) grooves[i]=11+3*groove;
    if (r>.979) grooves[i]=24+19*Math.sin(240*r);
  }
  let seed=5;
  for (let y=0;y<w;y++) for (let x=0;x<w;x++) {
    const u=(x+.5-half)/half,v=(y+.5-half)/half;
    const r2=u*u+v*v;
    if (r2>1 || r2<.022**2) continue;
    const r=Math.sqrt(r2), i=(y*w+x)*4;
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    const grain=seed/4294967296-.5;
    // Two faint bands rotate with the pressing under the stronger room light.
    const axis=.8*u-.6*v, sheen=(axis*axis/r2)**10;
    let gray=grooves[Math.round(r*w*4)]+sheen*15+grain*6;
    if (r<.407) gray=10+sheen*16+grain*3+(r>.382?5*Math.sin(310*r):0);
    if (r<.337) gray=5;
    if (r<.325) {
      // Unprinted graphite label, pressed ring and bevel around the spindle.
      gray=104-80*(u+v)+grain*20;
      if (r>.317) gray*=.55;
      if (r>.238 && r<.25) gray+=26*Math.sin((r-.238)*turn/.012);
      if (r<.215) gray-=10;
      if (r<.032) gray=94+1450*v;
    }
    image.data[i]=image.data[i+1]=image.data[i+2]=gray;
    image.data[i+3]=255;
  }
  ctx.putImageData(image,0,0);
}

export async function playRecord(store,record,title,sourceProject) {
  if (document.querySelector('dialog[open]')) return;
  const {audio,api}=store.services;
  const sessionProject=store.state.project?.p;
  const project=sourceProject ?? sessionProject;
  if (store.state.playing) audio.stop();
  audio.preview?.(null);
  const el=document.createElement('dialog');
  el.className='vinile';
  el.setAttribute('aria-label',text('Ascolto del master','Master playback'));
  el.innerHTML=`
    <button class="disc-close" aria-label="${text('Chiudi','Close')}">×</button>
    <div class="disc-id"></div><h2></h2>
    <div class="disc-deck">
      <div class="disc-body" aria-hidden="true">
        <canvas class="disc-face" width="896" height="896"></canvas>
        <div class="disc-light"></div>
      </div>
      <svg class="disc-dial" viewBox="0 0 400 400" aria-hidden="true">
        <circle class="disc-track" cx="200" cy="200" r="186"/>
        <circle class="disc-progress" cx="200" cy="200" r="186" pathLength="1" transform="rotate(-90 200 200)"/>
        <g class="disc-position"><circle cx="200" cy="14" r="6"/></g>
      </svg>
      <div class="disc-ring" role="slider" aria-label="${text('Posizione del brano','Track position')}" aria-valuemin="0" tabindex="0" aria-keyshortcuts="Space Enter ArrowLeft ArrowRight ArrowUp ArrowDown Home End"></div>
    </div>
    <output>${text('Carico il master…','Loading master…')}</output>
    <small>${text('Tocca il disco per la pausa · Gira per scorrere','Tap the record to pause · Spin to seek')}</small>`;
  const q=sel=>el.querySelector(sel);
  const ring=q('.disc-ring'), face=q('.disc-face'), status=q('output');
  q('h2').textContent=title;
  q('.disc-id').textContent='MASTER  ·  '+record.nome;
  const hint=q('small'), progress=q('.disc-progress'), position=q('.disc-position');
  const light=q('.disc-light');
  drawVinyl(face);
  const media=new Audio();
  const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const deck=q('.disc-deck');
  let url, frame, drag, closed=false, duration=0, angle=0, lastTime=0, lastValue;
  // The media clock can still report the old MP3 position after a large
  // backwards seek. Keep both the cursor and the next gesture on our target.
  let pending=null;
  const cursor=()=>pending?.time ?? media.currentTime;
  const running=()=>pending?.playing ?? !media.paused;
  // Hold a separate platter phase. Seeking must not snap the grooves to the
  // absolute track time or reverse the last gesture when releasing the record.
  function rotateTo(t) {
    if (!reduced) angle+=(t-lastTime)/1.8;
    lastTime=t;
  }
  function paint() {
    cancelAnimationFrame(frame);
    if (!duration || closed) return;
    const t=drag?.time ?? cursor();
    if (!drag && !pending) rotateTo(t);
    const pos=t/duration;
    const label=clock(t)+' / '+clock(duration);
    if (status.textContent!==label) {
      status.textContent=label;
      ring.setAttribute('aria-valuetext',label);
    }
    const value=t.toFixed(1);
    if (value!==lastValue) {
      ring.setAttribute('aria-valuenow',value);
      lastValue=value;
    }
    position.style.transform='rotate('+pos+'turn)';
    progress.style.strokeDashoffset=1-pos;
    const phase=drag ? drag.rotation : angle;
    face.style.transform='rotate('+phase+'turn)';
    light.style.transform='rotate('+(phase*.12)+'turn)';
    const active=drag?.playing ?? running();
    deck.classList.toggle('running',active);
    const help=active ? text('Tocca per la pausa · Gira per scorrere','Tap to pause · Spin to seek') : text('Tocca per ascoltare · Gira per scorrere','Tap to play · Spin to seek');
    if (hint.textContent!==help) hint.textContent=help;
    if (!media.paused && !drag && !reduced) frame=requestAnimationFrame(paint);
  }
  function setPlaying(play) {
    if (pending) {
      if (play && pending.failed) return seek(pending.time,angle,true);
      pending.playing=play;
      paint();
    } else if (play) {
      if (media.ended) lastTime=0;
      media.play().catch(e=>{
        if (!closed && e.name!=='AbortError') status.textContent=text('Tocca il disco per ascoltare','Tap the record to play');
      });
    } else media.pause();
  }
  function settleSeek() {
    if (closed || !el.open || !pending || media.seeking) return;
    const {time,playing}=pending;
    if (Math.abs(media.currentTime-time)>.1) {
      // A late seeked may belong to a superseded drag. Retry only once.
      if (pending.retried) {
        // Never start at a wrong position, even on a failed seek. A new
        // gesture or a tap can retry without losing the requested position.
        pending.playing=false;
        pending.failed=true;
        paint();
        status.textContent=text('Posizione non raggiunta · Tocca per riprovare','Could not seek · Tap to retry');
      } else {
        pending.retried=true;
        media.currentTime=time;
      }
      return;
    }
    pending=null;
    lastTime=media.currentTime;
    if (playing && !drag && time<duration) setPlaying(true);
    paint();
  }
  media.onseeked=settleSeek;
  function seek(t,phase,playing=running()) {
    if (!duration) return;
    const time=clamp(t,duration);
    angle=phase ?? (angle+(reduced ? 0 : (time-cursor())/duration));
    pending={time,playing:playing && time<duration};
    if (!media.paused) media.pause();
    media.currentTime=time;
    if (media.seeking) paint();
    else settleSeek();
  }
  q('.disc-close').onclick=()=>el.close();
  el.onclick=e=>{
    if (e.target!==el) return;
    const b=el.getBoundingClientRect();
    if (e.clientX<b.left || e.clientX>b.right || e.clientY<b.top || e.clientY>b.bottom) el.close();
  };
  el.onkeydown=e=>{
    if (e.target!==ring || e.altKey || e.ctrlKey || e.metaKey || drag) return;
    const step=e.shiftKey ? 1 : 5;
    if (e.key==='ArrowRight' || e.key==='ArrowUp') seek(cursor()+step);
    else if (e.key==='ArrowLeft' || e.key==='ArrowDown') seek(cursor()-step);
    else if (e.key==='Home') seek(0);
    else if (e.key==='End') seek(duration);
    else if (e.key===' ' || e.key==='Enter') { if (!e.repeat) setPlaying(!running()); }
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  function point(e,b=ring.getBoundingClientRect()) {
    const u=2*(e.clientX-b.left)/b.width-1, v=2*(e.clientY-b.top)/b.height-1;
    return {angle:Math.atan2(u,-v),r:Math.hypot(u,v)};
  }
  ring.onpointerdown=e=>{
    if (drag || !duration || e.button) return;
    const {angle:theta,r}=point(e);
    if (r>1.04) return;
    ring.setPointerCapture(e.pointerId);
    ring.focus({preventScroll:true});
    const start=cursor();
    if (!pending) rotateTo(start);
    // The grooves turn relatively. The outer track seeks absolutely, except
    // when picking up the marker itself (especially across the 12 o'clock seam).
    const touch=e.pointerType==='touch';
    const rim=r>=(touch ? .82 : .86);
    const diff=Math.abs((theta+turn)%turn/turn-start/duration);
    const onMarker=Math.min(diff,1-diff)<(touch ? .025 : .012);
    const time=rim && !onMarker ? (theta+turn)%turn/turn*duration : start;
    drag={id:e.pointerId,angle:r>.14 ? theta : null,time,rotation:angle,
      playing:running(),x:e.clientX,y:e.clientY,at:e.timeStamp,moved:false,rim};
    deck.classList.add('held');
    media.pause();
    paint();
  };
  function moveRecord(e) {
    if (drag?.id!==e.pointerId) return;
    // A fast turn can cover more than half a revolution between frames.
    // Integrate all points in order, then update the DOM and scratch once.
    const samples=e.getCoalescedEvents?.();
    const bounds=ring.getBoundingClientRect(), start=drag.time;
    for (const sample of samples?.length ? samples : [e]) {
      if (!drag.moved && Math.hypot(sample.clientX-drag.x,sample.clientY-drag.y)<(e.pointerType==='touch'?6:3)) continue;
      drag.moved=true;
      const {angle,r}=point(sample,bounds);
      if (r>.14 && drag.angle!=null) drag.time=scrub(drag.time,drag.angle,angle,duration);
      drag.angle=r>.14 ? angle : null;
    }
    const delta=(drag.time-start)/duration;
    if (delta) {
      drag.rotation+=delta;
      drag.fx??=scratch(audio.ctx);
      drag.fx?.move(delta*1000/Math.max(6,e.timeStamp-drag.at));
      paint();
    }
    drag.at=e.timeStamp;
  }
  ring.onpointermove=moveRecord;
  ring.onpointerup=ring.onpointercancel=ring.onlostpointercapture=e=>{
    if (drag?.id!==e.pointerId) return;
    const cancel=e.type==='pointercancel' || (e.type==='lostpointercapture' && !drag.moved);
    // Some mobile browsers coalesce the last movement into the release.
    if (e.type==='pointerup') moveRecord(e);
    const d=drag;
    drag=null;
    d.fx?.end();
    deck.classList.remove('held');
    if (closed || !el.open) return;
    const tap=!cancel && !d.moved && !d.rim;
    if (!cancel && !tap) seek(d.time,d.rotation,d.playing);
    else {
      setPlaying(tap ? !d.playing : d.playing);
      paint();
    }
  };
  const off=store.on('change',()=>{
    if (store.state.project?.p!==sessionProject || store.state.playing || store.state.voiceRec) el.close();
  });
  el.onclose=()=>{
    closed=true;
    drag?.fx?.end();
    drag=null;
    off();
    cancelAnimationFrame(frame);
    media.pause();
    media.removeAttribute('src');
    media.load();
    if (url) URL.revokeObjectURL(url);
    el.remove();
  };
  media.onplay=media.onpause=media.onended=media.ontimeupdate=paint;
  media.onloadedmetadata=()=>{
    if (closed) return;
    duration=Number.isFinite(media.duration)?media.duration:0;
    ring.setAttribute('aria-valuemax',duration);
    paint();
  };
  media.onerror=()=>{if (!closed) status.textContent=text('File audio non leggibile','Cannot read the audio file');};
  document.body.append(el);
  el.showModal();
  ring.focus({preventScroll:true});
  try {
    let path=record.render.mix;
    // A previous MP3 can still exist if an export to the same folder failed.
    if (path.endsWith('.mp3') && record.render.report && api.readJSON) {
      const report=await api.readJSON(record.render.report,project).catch(()=>null);
      if (report?.mp3===null && report.mix) path=path.replace(/mix\.mp3$/,'mix.wav');
    }
    const bytes=await api.readFile(path,project);
    if (closed || !el.open) return;
    if (audio.output && audio.output!=='default' && media.setSinkId) await media.setSinkId(audio.output);
    if (closed || !el.open) return;
    url=URL.createObjectURL(new Blob([bytes],{type:path.endsWith('.wav')?'audio/wav':'audio/mpeg'}));
    media.src=url;
    setPlaying(true);
  } catch (e) {
    if (!closed) status.textContent=text('Master non disponibile · ','Master unavailable · ')+e.message;
  }
}
