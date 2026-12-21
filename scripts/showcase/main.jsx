import React, {useEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {createPlayer,duration} from './loops.js';
import {galaxy} from './galaxy.js';
import {drawCrown} from './crown.js';

import { archive, github, installation, showGuide } from '../../src/roccia_music/studio/web/js/portal.js';
import { siteHeader } from '../../src/roccia_music/studio/web/js/intro.js';
const styles=[
  ['Vetro','Trap','#ff762b'], ['Neon','Synth trap','#be96ff'],
  ['Dembow','Reggaeton','#ff5967'], ['Oud','Arab pop','#ffd05a'],
  ['Lo-fi','Rhodes','#59c4ff'], ['Jungle','Breakbeat','#60e4a2']
];
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const pad = n=>String(n).padStart(2,'0');

function Art({paint,reactive=false}) {
  const canvas=useRef(null), draw=useRef(paint), pointer=useRef(null);
  draw.current=paint;
  useEffect(()=>{
    const el=canvas.current;
    let id,last=-Infinity;
    function frame(ms) {
      if (ms-last>=(motion.matches?250:39)) {
        draw.current(el,motion.matches?0:ms/1000,pointer.current);
        last=ms;
      }
      id=requestAnimationFrame(frame);
    }
    const observer=new IntersectionObserver(([entry])=>{
      cancelAnimationFrame(id);
      if (entry.isIntersecting) id=requestAnimationFrame(frame);
    });
    observer.observe(el);
    return ()=>{ observer.disconnect();cancelAnimationFrame(id); };
  },[]);
  return <canvas aria-hidden="true" ref={canvas}
    onPointerMove={reactive?e=>{
      if (e.pointerType==='touch'|| motion.matches) return;
      const r=e.currentTarget.getBoundingClientRect();
      pointer.current={x:(e.clientX-r.left)/r.width-.5,y:(e.clientY-r.top)/r.height-.53};
    }:undefined}
    onPointerLeave={reactive?()=>{pointer.current=null}:undefined}/>;
}

function Prompt() {
  const [copied,result]=useState(null);
  const text=installation+' Crea un beat reggaeton a 96 BPM con oud, basso profondo e otto battute per la mia voce. Salva il progetto modificabile e aprilo nello Studio.';
  async function copy() {
    try { await navigator.clipboard.writeText(text); result(true); }
    catch { result(false); }
  }
  return <div className="sc-prompt">
    <button onClick={copy} aria-live="polite">{copied?'✓ Copiato':'Copia la richiesta per l’AI'}</button>
    {copied===false && <textarea readOnly aria-label="Richiesta per l’AI" onFocus={e=>e.target.select()} value={text}/>}
  </div>;
}

function App({root,desktop}) {
  const [status,setStatus]=useState('paused'), [which,setWhich]=useState(0);
  const [player]=useState(()=>createPlayer(setStatus));
  const selected=useRef(0), progress=useRef(0), section=useRef(null), stage=useRef(null);
  const timer=useRef(null), bar=useRef(null), meter=useRef(null);
  const [name,,color]=styles[which];
  const playing=status==='playing';
  const header=useRef(null);
  const sectionTop=el=>el.offsetTop-header.current.offsetHeight;
  function goInstall() {
    player.pause();
    root.scrollTop=sectionTop(document.getElementById('master'));
  }
  function choose(i,start=true) {
    const n=section.current, distance=n.offsetHeight-stage.current.offsetHeight;
    selected.current=i;
    setWhich(i);
    root.scrollTop=sectionTop(n)+(i+.15)*distance/styles.length;
    if (start) player.play(i);
  }
  function toggle() {
    if(player.active) player.pause();
    else player.play(selected.current);
  }
  useEffect(()=>{
    const n=section.current, s=stage.current;
    function scroll() {
      const px=root.scrollTop-sectionTop(n), span=Math.max(1,n.offsetHeight-s.offsetHeight);
      if (px < -.6*root.clientHeight || px > span+.6*root.clientHeight) {
        if(player.active) player.pause();
        return;
      }
      const pos=Math.max(0,Math.min(styles.length-.0001,px/span*styles.length));
      const i=Math.floor(pos);
      progress.current=pos-i;
      meter.current.style.setProperty('--step',String(progress.current));
      if (i!==selected.current) {
        selected.current=i;
        setWhich(i);
        player.play(i,true);
      }
    }
    function hide(){if(document.hidden) player.pause();}
    if (location.hash==='#cenere') choose(0,false);
    root.addEventListener('scroll',scroll,{passive:true});
    document.addEventListener('visibilitychange',hide);
    const resize=new ResizeObserver(scroll);
    resize.observe(n);
    const tick=setInterval(()=>{
      const now=player.position();
      const digits='0:'+pad(Math.floor(now));
      if(timer.current.textContent!==digits) timer.current.textContent=digits;
      bar.current.style.transform='scaleX('+now/duration+')';
    },100);
    return ()=>{
      root.querySelector(".king-guide")?.remove();
      clearInterval(tick);
      resize.disconnect();
      root.removeEventListener('scroll',scroll);
      document.removeEventListener('visibilitychange',hide);
      player.close();
    };
  },[]);
  const lastChange=useRef({index:0,time:0,direction:1});
  function crown(el,time,pointer) {
    const swap=lastChange.current;
    if (swap.index!==which) {
      swap.direction=Math.sign(which-swap.index);
      swap.index=which;
      swap.time=time;
    }
    const travel=motion.matches || !swap.time ? 1 : Math.min(1,(time-swap.time)/.42);
    drawCrown(el,{time,pointer,color,playing,energy:player.energy(),
      progress:(which+progress.current)/styles.length,spin:swap.direction*Math.sin(travel*Math.PI),reduced:motion.matches});
  }
  return <>
    <div className="sc-head" ref={header} onClick={e=>{
      if (e.target.closest('[data-az="come"]')) showGuide(root,goInstall);
    }} dangerouslySetInnerHTML={{__html:siteHeader}}/>
    <section className="sc-intro sc-wrap">
      <div className="sc-cover">
        <div className="sc-heading">
          <div className="sc-label">Il nuovo King del Rap presenta</div>
          <h1>VIBE<br/>PRODUCER<em>.</em></h1>
        </div>
        <div className="sc-art"><Art paint={galaxy}/></div>
        <div className="sc-copy">
          <p><strong>Un beat, una galassia di combinazioni.</strong> Chiedi il primo giro alla tua AI. Con Costellazione scegli un suono e la base si ricompone intorno a quel timbro.</p>
          <button className="sc-cta" onClick={()=>choose(0)}>▶　Ascolta un assaggio</button>
        </div>
      </div>
      <div className="sc-line sc-rule"><a href={github}>GitHub ↗</a><span>Open source　↓</span></div>
    </section>
    <section id="cenere" ref={section} style={{'--tone':color}}>
      <div className="sc-stage sc-wrap" ref={stage}>
        <div className="sc-line">
          <span className="sc-label">02 / 03　·　Multiverso</span>
          <button onClick={goInstall}>Al master ↓</button>
        </div>
        <div className="sc-grid">
          <div className="sc-song">
            <h2>CENERE<em>.</em></h2>
            <div className="sc-data">96 BPM　/　8 battute　/　Fa♯ min</div>
            <div className="sc-steps" ref={meter} aria-hidden="true">
              {styles.map(([id,,ink],i)=><i key={id} style={{'--ink':ink}} className={i===which?'here':i<which?'past':''}/>)}
            </div>
          </div>
          <button className="sc-crown" aria-label={player.active?'Pausa':'Ascolta '+name} onClick={toggle}>
            <Art paint={crown} reactive/>
          </button>
          <div className="sc-deck">
            <div className="sc-transport" data-state={status}>
              <button onClick={toggle} aria-label={player.active?'Metti in pausa':'Riproduci'}>
                {player.active?<svg viewBox="0 0 24 24"><path d="M5 4h5v16H5zm9 0h5v16h-5z"/></svg>:<svg viewBox="0 0 24 24"><path d="M6 3l15 9-15 9z"/></svg>}
              </button>
              <div>
                <div className="sc-line">
                  <strong aria-live="polite">{pad(which+1)}　{status==='error'?'Riprova':status==='loading'?'Carico…':name}</strong>
                  <span><span ref={timer}>0:00</span> / 0:20</span>
                </div>
                <div className="sc-rail"><i ref={bar}/></div>
              </div>
            </div>
            <div className="sc-options" role="group" aria-label="Le sei versioni di Cenere">
              {styles.map(([title,style,ink],i)=><button key={title} style={{'--ink':ink}}
                aria-pressed={i===which} onClick={()=>choose(i)}>
                <b>{title}</b><small>{style}</small></button>)}
            </div>
            <p>Sei versioni dello stesso giro. Scorri per sfumarle una nell’altra o tocca uno stile per cambiare al volo.</p>
          </div>
        </div>
      </div>
    </section>
    <section className="sc-end sc-wrap" id="master">
      <div className="sc-line"><span className="sc-label">03 / 03　·　In studio</span>
        <button onClick={()=>choose(which,false)}>↑ Cenere</button></div>
      <div className="sc-cover">
        <h2>DALLA VOCE<br/>AL MASTER<em>.</em></h2>
        <div className="sc-copy">
          <p>Scolpisci l’onda per cambiare gli strumenti. Registra voce e doppie. Con <b>Auto</b> ascolti subito il mix e il master.</p>
          <p>Dal computer, passa <a href={github} style={{textDecoration:"underline"}}>il link di GitHub</a> alla tua AI e chiedile di installare o aggiornare Roccia MCP. Scegli un’app compatibile con MCP che possa accedere ai tuoi file locali.</p>
          <a className="sc-cta" href={archive}>Scarica MCP　↓</a>
          <Prompt/>
        </div>
      </div>
      <div className="sc-line sc-rule"><span>Studio per computer</span>
        {desktop?<a href={location.pathname}>Apri Studio ↗</a>:<button onClick={()=>root.scrollTop=0}>Inizio ↑</button>}</div>
    </section>
  </>;
}

export function mount(root,opts) {
  const app=createRoot(root);
  app.render(<App root={root} {...opts}/>);
  return ()=>app.unmount();
}
