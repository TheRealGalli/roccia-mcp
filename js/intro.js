// The same local entrance works in the standalone file and in Studio.
import { instagram } from './portal.js';

export const siteHeader=`<header class="king-head">
  <strong><img width="32" height="32" alt="" src="roccia.png">RocciaMCP.com</strong>
  <button data-az="come" aria-haspopup="dialog">Come funziona</button>
  <a href="${instagram}" target="_blank" rel="noopener noreferrer" aria-label="Instagram" title="Instagram">
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2">
      <rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1.2" fill="currentColor" stroke="none"/>
    </svg>
  </a>
</header>`;

export const ideas = [
  { genre:'Rap', bpm:92, text:'Fammi un beat rap a 92 BPM. Piano scuro, cassa secca e otto battute libere per la mia voce.' },
  { genre:'Reggaeton', bpm:96, text:'A 96 BPM, intreccia un oud e un basso profondo. Togli la batteria prima del ritornello.' },
  { genre:'Trap', bpm:140, text:'Parti con un coro lontano. Al quinto giro fai entrare un 808 che scivola tra le note.' },
];
const tau=Math.PI*2;
export function intro(actions,folder) {
  return `<div class="king-stage">
    <div class="king-copy">
      <div class="king-credit">Il nuovo King del Rap presenta</div>
      <h1>VIBE<br>PRODUCER<span>.</span></h1>
      <p>Chiedi un beat alla tua AI con Roccia MCP. Apri qui il primo giro, cambia i suoni e registra la voce.</p>
      <div class="king-actions">${actions}</div>
    </div>
    <div class="king-art"><canvas aria-hidden="true"></canvas>
      <div class="king-demo">
        <div><button data-az="prev" aria-label="Esempio precedente">←</button><span class="king-count"></span><button data-az="next" aria-label="Esempio successivo">→</button></div>
        <button data-az="esempio" title="Copia la richiesta per l’AI" aria-live="polite"></button>
        <button data-az="copia-idea" class="king-copy-idea">Copia per l’AI</button>
      </div>
    </div>
  </div>
  <div class="king-location">${folder}</div>`;
}

export function paintCrown(canvas) {
  if (!canvas?.getContext) return ()=>{};
  const ctx=canvas.getContext('2d');
  if (!ctx) return ()=>{};
  const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)');
  let frame,last=-100;
  const dots=[];
  // A tilted crown built from circular rows of points. Paint back to front.
  for (let col=0;col<252;col++) {
    const t=tau*col/252;
    const crest=Math.pow((1+Math.cos(7*t))/2,2.4);
    const top=112+crest*(91+23*Math.cos(t));
    for (let i=0;i<=36;i++) {
      const l=i/36, h=top*l;
      const rim=i===0 || i===3 || i===8 || i===36;
      const diamond=Math.abs((col%18)-9)/9+Math.abs(i-5.5)/2.5;
      if (i>3 && i<8 && Math.abs(diamond-1)>.25) continue;
      const r=160-9*Math.sin(l*Math.PI)+l*l*55*(1+crest*.17);
      const z=Math.cos(t);
      const x=r*Math.sin(t), y=106-h+r*z*.24;
      const strength= .38+.62*(z+1)/2;
      const mark=i>8 && (col%36===0 || col%36===1 || col%36===35);
      const color=rim || mark ? '#fff1bb' : i<8 ? '#ff9d40' : i<18 ? '#ff6418' : i<28 ? '#ff912b' : '#ffd477';
      dots.push({x,y,z,t,l,color,bold:rim||mark,
        size:i===36 && col%36===0 ? 4.3 : rim ? 1.65 : mark?1.32:1.04,
        opacity:strength*(rim?1:z<0?.42:.84)});
    }
  }
  dots.sort((a,b)=>a.z-b.z);
  function draw(ms) {
    if (!reduced?.matches) frame=requestAnimationFrame(draw);
    if (ms-last<42 || document.hidden) return;
    last=ms;
    const w=canvas.clientWidth,h=canvas.clientHeight,scale=Math.min(w/506,h/368);
    if (!scale) return;
    const dpr=Math.min(window.devicePixelRatio || 1,2);
    if (canvas.width!==Math.round(w*dpr) || canvas.height!==Math.round(h*dpr)) {
      canvas.width=Math.round(w*dpr);
      canvas.height=Math.round(h*dpr);
    }
    const time=reduced?.matches?0:ms*.001;
    ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.clearRect(0,0,w,h);
    ctx.translate(w*.5,h*.49);
    ctx.scale(scale,scale);
    ctx.rotate(-.16);
    ctx.globalAlpha=1;
    const glow=ctx.createRadialGradient(0,22,10,0,22,208);
    glow.addColorStop(0,'#ff630d20');glow.addColorStop(1,'#ff630d00');
    ctx.fillStyle=glow;ctx.fillRect(-240,-215,480,460);
    for(const d of dots) {
      const wave=Math.sin(5*d.t-1.6*time+d.l*3);
      ctx.globalAlpha=d.opacity*(.9+.1*wave);
      ctx.fillStyle=d.color;
      ctx.beginPath();
      ctx.arc(d.x,d.y+d.l*wave*3,d.size*(d.bold?1:.9+.2*wave),0,tau);
      ctx.fill();
    }
  }
  const obs=typeof ResizeObserver==='function' && new ResizeObserver(()=>{last=-100;if(reduced?.matches) draw(0);});
  if (obs) obs.observe(canvas);
  draw(0);
  return ()=>{globalThis.cancelAnimationFrame?.(frame); if(obs) obs.disconnect();};
}
