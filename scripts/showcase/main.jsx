import React, {useEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {createPlayer,duration} from './loops.js';
import {galaxy} from './galaxy.js';
import {planet} from './planet.js';

import { archive, github, installation, showGuide } from '../../src/roccia_music/studio/web/js/portal.js';
import { siteHeader } from '../../src/roccia_music/studio/web/js/intro.js';

const styles=[
  ['Supercastle','Dub techno','#ff8b38'],
  ['Assedio','Hard techno','#59c4ff'],
  ['Ferro','Rock / metal','#ff6a62'],
  ['Eclisse','Cinematic','#be96ff']
];
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const pad = n=>String(n).padStart(2,'0');
const clock = seconds=>Math.floor(seconds/60)+':'+pad(Math.floor(seconds%60));
const slug = i=>'#'+styles[i][0].toLowerCase();
const count = styles.length;
const wrap = n=>(n+count)%count;

function Art({paint,reactive=false}) {
  const canvas=useRef(null), draw=useRef(paint), pointer=useRef(null);
  draw.current=paint;
  useEffect(()=>{
    const el=canvas.current;
    let id,last=-Infinity;
    function frame(ms) {
      if (ms-last>=(motion.matches?250:32)) {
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

function Prompt({genre}) {
  const [copied,result]=useState(null);
  const text=installation+' Componi un beat '+genre+' in Sol minore a 136 BPM. Crea subito il progetto e mostrami le parti in diretta. Crea altre tre costellazioni complete con strumenti diversi e lo stesso arrangiamento. Conserva ogni versione in Studio.';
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
  const timer=useRef(null), rail=useRef(null), header=useRef(null), transport=useRef(null);
  const gesture=useRef(null), swiped=useRef(false), seekTarget=useRef(null);
  const [name,genre,color]=styles[which];
  const playing=player.index>=0;
  const sectionTop=el=>el.offsetTop-header.current.offsetHeight;
  function goInstall() {
    player.pause();
    const el=document.getElementById('master');
    root.scrollTop=sectionTop(el);
    el.focus({preventScroll:true});
  }
  function choose(i,start=true) {
    const n=section.current, distance=n.offsetHeight-stage.current.offsetHeight;
    selected.current=i;
    setWhich(i);
    root.scrollTop=sectionTop(n)+(i+.22)*distance/count;
    if (start) player.play(i);
  }
  function listen() {
    choose(selected.current,!player.active);
    transport.current.focus({preventScroll:true});
  }
  function toggle() {
    if(player.active) player.pause();
    else player.play(selected.current);
  }
  function swipe(e) {
    const from=gesture.current;
    gesture.current=null;
    if (!from || e.pointerId!==from.id) return;
    const dx=e.clientX-from.x,dy=e.clientY-from.y;
    if (Math.abs(dx)<32||Math.abs(dx)<Math.abs(dy)*1.5) return;
    swiped.current=true;
    choose(wrap(selected.current-Math.sign(dx)),player.active);
  }
  function keys(e) {
    if (e.target===rail.current||e.altKey||e.ctrlKey||e.metaKey) return;
    const step=e.key==='ArrowRight'?1:e.key==='ArrowLeft'?-1:0;
    if (!step) return;
    e.preventDefault();
    const to=wrap(selected.current+step);
    choose(to,player.active);
    if(e.target.closest('.sc-options')) e.target.closest('.sc-options').children[to].focus({preventScroll:true});
  }
  useEffect(()=>{
    const n=section.current,s=stage.current;
    let lastSize=n.offsetHeight, inPlayer=false;
    function scroll() {
      if(n.offsetHeight!==lastSize||root.querySelector('.king-guide[open]')) return;
      const px=root.scrollTop-sectionTop(n), span=Math.max(1,n.offsetHeight-s.offsetHeight);
      inPlayer=px>=-.55*root.clientHeight && px<=span+.55*root.clientHeight;
      if (!inPlayer) {
        if(player.active) player.pause();
        return;
      }
      const pos=Math.max(0,Math.min(count-.0001,px/span*count));
      const i=Math.floor(pos);
      progress.current=pos-i;
      if (i!==selected.current) {
        selected.current=i;
        setWhich(i);
        player.play(i,true);
      }
    }
    function route() {
      const hash=location.hash.toLowerCase();
      const i=hash==='#cenere'?0:styles.findIndex((_,index)=>slug(index)===hash);
      if(i<0) return;
      // Hash links never force audible autoplay, even when shared from a Reel.
      const offset=Number(new URLSearchParams(location.search).get('t'));
      if (offset>0 && offset<duration) player.seek(offset);
      choose(i,player.active);
    }
    function hide(){if(document.hidden) player.pause();}
    route();
    scroll();
    window.addEventListener('hashchange',route);
    root.addEventListener('scroll',scroll,{passive:true});
    document.addEventListener('visibilitychange',hide);
    // Keep the selected constellation across orientation changes.
    const resize=new ResizeObserver(()=>{
      if(n.offsetHeight===lastSize) return;
      lastSize=n.offsetHeight;
      if(inPlayer) choose(selected.current,false);
    });
    resize.observe(n);
    const tick=setInterval(()=>{
      // Coalesce a thumb drag before scheduling another pair of Web Audio windows.
      if(seekTarget.current!=null) {
        player.seek(seekTarget.current);
        seekTarget.current=null;
      }
      const now=player.position();
      const digits=clock(now);
      if(timer.current.textContent!==digits) {
        timer.current.textContent=digits;
        rail.current.setAttribute('aria-valuetext',digits+' di '+clock(duration));
      }
      rail.current.value=now;
      rail.current.style.setProperty('--pos',(100*now/duration)+'%');
    },100);
    return ()=>{
      root.querySelector('.king-guide')?.remove();
      clearInterval(tick);
      resize.disconnect();
      window.removeEventListener('hashchange',route);
      root.removeEventListener('scroll',scroll);
      document.removeEventListener('visibilitychange',hide);
      player.close();
    };
  },[]);
  const lastChange=useRef({index:0,time:0,direction:1});
  function orb(el,time,pointer) {
    const swap=lastChange.current;
    if (swap.index!==which) {
      swap.direction=Math.sign(which-swap.index);
      swap.index=which;
      swap.time=time;
    }
    const travel=motion.matches || !swap.time ? 1 : Math.min(1,(time-swap.time)/.52);
    planet(el,{time,pointer,color,playing,energy:player.energy(),bands:player.bands(),
      index:which,position:player.position(),progress:(which+progress.current)/count,
      spin:swap.direction*Math.sin(travel*Math.PI),reduced:motion.matches});
  }
  return <>
    <div className="sc-head" ref={header} onClick={e=>{
      if (e.target.closest('[data-az="come"]')) {
        if(player.active) player.pause();
        showGuide(root,goInstall);
      } else if (e.target.closest('[data-az="demo"]')) listen();
    }} dangerouslySetInnerHTML={{__html:siteHeader}}/>
    <section className="sc-intro sc-wrap">
      <div className="sc-cover">
        <div className="sc-heading">
          <div className="sc-label">Il nuovo King del Rap presenta</div>
          <h1>VIBE<br/>PRODUCER<em>.</em></h1>
        </div>
        <div className="sc-art"><Art paint={galaxy}/></div>
        <div className="sc-copy">
          <p><strong>Un beat, quattro costellazioni.</strong> Con Roccia MCP componi insieme alla tua AI. Qui puoi passare dalla techno al metal senza perdere il tempo.</p>
          <button className="sc-cta" onClick={listen}>▶　Ascolta Supercastle</button>
        </div>
      </div>
      <div className="sc-line sc-rule"><a href={github}>GitHub ↗</a><button onClick={goInstall}>Come iniziare ↓</button></div>
    </section>
    <section id="supercastle" ref={section} style={{'--tone':color}} aria-label="Ascolta Supercastle" onKeyDown={keys}>
      <div className="sc-stage sc-wrap" ref={stage}>
        <div className="sc-line">
          <span className="sc-label">Costellazioni　{pad(which+1)} / 04</span>
          <button onClick={goInstall}>In studio ↓</button>
        </div>
        <div className="sc-grid">
          <div className="sc-song">
            <h2>SUPERCASTLE<em>.</em></h2>
            <div className="sc-data">136 BPM　/　96 battute　/　Sol min</div>
          </div>
          <button className="sc-planet" aria-label={player.active?'Pausa':'Ascolta '+name}
            onPointerDown={e=>{
              swiped.current=false;
              gesture.current=e.isPrimary?{x:e.clientX,y:e.clientY,id:e.pointerId}:null;
            }}
            onPointerCancel={()=>{gesture.current=null}}
            onPointerUp={swipe}
            onClick={e=>{if (!swiped.current||!e.detail) toggle();swiped.current=false}}>
            <Art paint={orb} reactive/>
          </button>
          <div className="sc-deck">
            <div className="sc-transport" data-state={status}>
              <button ref={transport} onClick={toggle} aria-label={player.active?'Metti in pausa':'Riproduci'}>
                {player.active?<svg viewBox="0 0 24 24"><path d="M5 4h5v16H5zm9 0h5v16h-5z"/></svg>:<svg viewBox="0 0 24 24"><path d="M6 3l15 9-15 9z"/></svg>}
              </button>
              <div>
                <div className="sc-line">
                  <strong aria-live="polite">{status==='error'?'Riprova':status==='loading'?'Carico…':name}</strong>
                  <span><span ref={timer}>0:00</span> / {clock(duration)} <span aria-label="In loop">↻</span></span>
                </div>
                <input ref={rail} className="sc-rail" type="range" min="0" max={duration} step=".1" defaultValue="0"
                  aria-label="Posizione del brano" onInput={e=>{seekTarget.current=e.target.valueAsNumber}}/>
              </div>
            </div>
            <div className="sc-options" role="group" aria-label="Le quattro costellazioni di Supercastle">
              {styles.map(([title,style,ink],i)=><button key={title} style={{'--ink':ink}}
                aria-pressed={i===which} onClick={()=>choose(i)}>
                <b>{title}</b><small>{style}</small></button>)}
            </div>
            <p>Scorri o tocca uno stile. Cambiano gli strumenti, il beat continua.</p>
          </div>
        </div>
      </div>
    </section>
    <section className="sc-end sc-wrap" id="master" tabIndex="-1">
      <div className="sc-line"><span className="sc-label">In studio</span>
        <button onClick={()=>choose(which,false)}>↑ Supercastle</button></div>
      <div className="sc-cover">
        <h2>CREA IL TUO<br/>BEAT<em>.</em></h2>
        <div className="sc-copy">
          <p>In Roccia Studio vedi le note apparire in diretta mentre la tua AI compone. Prova gli strumenti in Costellazione, registra la voce e salva le versioni che ti piacciono.</p>
          <p>Dal computer, passa <a href={github} style={{textDecoration:'underline'}}>il link GitHub</a> a un’AI compatibile con MCP che possa accedere ai tuoi file locali. Chiedile di installare Roccia MCP.</p>
          <a className="sc-cta" href={archive}>Scarica MCP　↓</a>
          <Prompt key={which} genre={genre}/>
        </div>
      </div>
      <div className="sc-line sc-rule"><span>Open source</span>
        {desktop?<a href={location.pathname}>Apri Studio ↗</a>:<button onClick={()=>root.scrollTop=0}>Inizio ↑</button>}</div>
    </section>
  </>;
}

export function mount(root,opts) {
  const app=createRoot(root);
  app.render(<App root={root} {...opts}/>);
  return ()=>app.unmount();
}
