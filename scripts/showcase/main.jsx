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
const slug = i=>'#'+styles[i][0].toLowerCase();
const count = styles.length;
const wrap = n=>(n+count)%count;

function Art({paint,reactive=false}) {
  const canvas=useRef(null), draw=useRef(paint), pointer=useRef(null);
  draw.current=paint;
  useEffect(()=>{
    const el=canvas.current;
    let id,last=-Infinity,renderCost=0;
    function frame(ms) {
      // Use the display cadence during a camera move. Leave time for touch
      // handling on slower phones, and avoid drawing the intro at full rate.
      const interval=motion.matches ? 250 : reactive && renderCost<13 ? 15 : 31;
      if (ms-last>=interval) {
        const start=performance.now();
        draw.current(el,motion.matches?0:ms/1000,pointer.current);
        renderCost=.88*renderCost+.12*(performance.now()-start);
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
  const header=useRef(null), orbit=useRef(null);
  const gesture=useRef(null), swiped=useRef(false), panning=useRef(false);
  const [name,genre,color]=styles[which];
  function goInstall() {
    const el=document.getElementById('master');
    root.scrollTop=el.offsetTop-header.current.offsetHeight;
    el.focus({preventScroll:true});
  }
  function choose(i) {
    const n=section.current, distance=n.offsetHeight-stage.current.offsetHeight;
    root.scrollTop=n.offsetTop+(i+.5)*distance/count;
  }
  function listen() {
    choose(selected.current);
    player.play(selected.current);
    orbit.current.focus({preventScroll:true});
  }
  function toggle() {
    if(!stage.current.hasAttribute('data-inside')) return listen();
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
    player.unlock();
    choose(wrap(selected.current-Math.sign(dx)));
  }
  function keys(e) {
    if (e.altKey||e.ctrlKey||e.metaKey) return;
    if (e.key==='Escape') return goInstall();
    const step=e.key==='ArrowRight'?1:e.key==='ArrowLeft'?-1:0;
    if (!step) return;
    e.preventDefault();
    player.unlock();
    choose(wrap(selected.current+step));
  }
  useEffect(()=>{
    const n=section.current,s=stage.current,head=header.current;
    const distance=()=>Math.max(1,n.offsetHeight-s.offsetHeight);
    let span=distance(), inside=false, active=false, fraction=0;
    function scroll() {
      if(distance()!==span) return; // ResizeObserver preserves the same bar and camera pose.
      const px=root.scrollTop-n.offsetTop;
      // Enter once the planet is dominant. A little hysteresis avoids repeated
      // starts and stops when the scroll bounces at the boundary.
      const edge=root.clientHeight*(inside ? .54 : .44);
      const visible=px>=-edge && px<=span+edge;
      if (inside!==visible) {
        inside=visible;
        head.inert=inside;
        s.toggleAttribute('data-inside',inside);
      }
      if (!inside || document.hidden) {
        if(active || player.active) player.leave();
        active=false;
        return;
      }
      fraction=px/span;
      progress.current=Math.min(1,Math.max(0,fraction));
      const i=Math.min(count-1,Math.floor(progress.current*count));
      if(!active || i!==selected.current) {
        active=true;
        selected.current=i;
        setWhich(i);
        player.enter(i);
      }
    }
    function route() {
      const hash=location.hash.toLowerCase();
      const i=hash==='#cenere'?0:styles.findIndex((_,index)=>slug(index)===hash);
      if(i<0) return;
      const offset=Number(new URLSearchParams(location.search).get('t'));
      if (offset>0 && offset<duration) player.seek(offset);
      choose(i);
      scroll();
    }
    // A scroll alone does not grant audio permission on every browser.
    // Taps on the planet already have their own play/pause gesture.
    function unlock(e) {
      const panEnd=e.type==='touchend' && panning.current && e.target.closest('.sc-orbit');
      if(!panEnd && e.target.closest('button,a,input,textarea')) return;
      player.unlock();
    }
    route();
    scroll();
    window.addEventListener('hashchange',route);
    root.addEventListener('scroll',scroll,{passive:true});
    document.addEventListener('visibilitychange',scroll);
    for(const ev of ['pointerdown','touchend','keydown']) root.addEventListener(ev,unlock,{passive:true});
    const resize=new ResizeObserver(()=>{
      const next=distance();
      if(next===span) return;
      span=next;
      if(inside) root.scrollTop=n.offsetTop+span*fraction;
      scroll();
    });
    resize.observe(n);
    return ()=>{
      root.querySelector('.king-guide')?.remove();
      resize.disconnect();
      window.removeEventListener('hashchange',route);
      root.removeEventListener('scroll',scroll);
      document.removeEventListener('visibilitychange',scroll);
      for(const ev of ['pointerdown','touchend','keydown']) root.removeEventListener(ev,unlock);
      player.close();
    };
  },[]);
  const camera=useRef({index:0,start:0,direction:1});
  function orb(el,time,pointer) {
    const shot=camera.current;
    if (shot.index!==which) {
      shot.direction=Math.sign(which-shot.index);
      shot.index=which;
      shot.start=time;
    }
    const travel=motion.matches || !shot.start ? 1 : Math.min(1,(time-shot.start)/.82);
    const position=player.position();
    const clock=position.toFixed(2);
    if(stage.current && stage.current.dataset.position!==clock) stage.current.dataset.position=clock;
    planet(el,{time,pointer,color,playing:player.index>=0,energy:player.energy(),bands:player.bands(),
      index:which,position,progress:progress.current,
      spin:shot.direction*Math.sin(travel*Math.PI)**2,reduced:motion.matches});
  }
  const cue=status==='blocked'?'Tocca il pianeta per ascoltare':
    status==='paused'?'Tocca per riprendere':
    status==='error'?'Audio non disponibile · Tocca per riprovare':
    status==='loading'?'Caricamento…':'Scorri per cambiare suono ↓';
  return <>
    <div className="sc-head" ref={header} onClick={e=>{
      if (e.target.closest('[data-az="come"]')) {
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
          <p><strong>Un beat, quattro costellazioni.</strong> Con Roccia MCP componi insieme alla tua AI. Scorri per passare dalla techno al metal senza perdere il tempo. Tocca il pianeta per mettere in pausa.</p>
          <button className="sc-cta" onClick={listen}>▶　Ascolta Supercastle</button>
        </div>
      </div>
      <div className="sc-line sc-rule"><a href={github}>GitHub ↗</a><button onClick={goInstall}>Come iniziare ↓</button></div>
    </section>
    <section id="supercastle" ref={section} style={{'--tone':color}} aria-label="Ascolta Supercastle" onKeyDown={keys}>
      <div className="sc-stage" ref={stage} data-state={status} data-index={which}>
        <button ref={orbit} className="sc-orbit" aria-label={(player.active?'Pausa':'Ascolta')+' · '+name+' · '+genre}
          aria-describedby="sc-instructions" aria-keyshortcuts="ArrowLeft ArrowRight Escape"
          onPointerDown={e=>{
            panning.current=swiped.current=false;
            gesture.current=e.isPrimary?{x:e.clientX,y:e.clientY,id:e.pointerId}:null;
          }}
          onPointerCancel={()=>{panning.current=true; gesture.current=null}}
          onPointerUp={swipe}
          onClick={e=>{if (!swiped.current||!e.detail) toggle();swiped.current=false}}>
          <Art paint={orb} reactive/>
        </button>
        <span id="sc-instructions" hidden>Scorri o usa le frecce destra e sinistra per cambiare costellazione. Premi Esc per proseguire in Studio.</span>
        <div className="sc-caption" aria-live="polite" aria-atomic="true">
          <span key={which} className="sc-title">{pad(which+1)} / 04　{name}</span>
          <span className="sc-hint">{cue}</span>
        </div>
      </div>
    </section>
    <section className="sc-end sc-wrap" id="master" tabIndex="-1">
      <div className="sc-line"><span className="sc-label">In studio</span>
        <button onClick={()=>choose(which)}>↑ Supercastle</button></div>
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
