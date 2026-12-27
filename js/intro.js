// The same local entrance works in the standalone file and in Studio.
import { instagram } from './portal.js';

const headerMarkup = withDemo => `<header class="king-head">
  <strong><img width="32" height="32" alt="" src="roccia.png">RocciaMCP.com</strong>
  <nav aria-label="Guida">
    <button data-az="come" aria-haspopup="dialog">Come funziona</button>
    ${withDemo ? '<span aria-hidden="true">–</span><button title="Prova Studio senza installare nulla" data-az="demo">Demo<small> senza installare</small></button>' : ''}
  </nav>
  <a href="${instagram}" target="_blank" rel="noopener noreferrer" aria-label="Instagram" title="Instagram">
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2">
      <rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1.2" fill="currentColor" stroke="none"/>
    </svg>
  </a>
</header>`;

export const siteHeader = headerMarkup(true);
export const mobileHeader = headerMarkup(false);

export const ideas = [
  { genre:'Rap', bpm:92, text:'Fammi un beat rap a 92 BPM. Piano scuro, cassa secca e otto battute libere per la mia voce.' },
  { genre:'Reggaeton', bpm:96, text:'A 96 BPM, intreccia un oud e un basso profondo. Togli la batteria prima del ritornello.' },
  { genre:'Trap', bpm:140, text:'Parti con un coro lontano. Al quinto giro fai entrare un 808 che scivola tra le note.' },
  { genre:'Afro house', bpm:122, text:'Fai dialogare una kalimba e un basso caldo. Tieni la cassa fuori per le prime quattro battute.' },
  { genre:'UK garage', bpm:132, text:'Piano spezzato, clap in ritardo e un sub che risponde alla voce. Raddoppia gli hi-hat nel ritornello.' },
  { genre:'Boom bap', bpm:88, text:'Suona tre accordi jazz al piano, tagliali a pezzi e ricomponili sopra una batteria asciutta.' },
  { genre:'Drum & bass', bpm:174, text:'Apri con un piano sospeso. Dopo otto battute, break velocissimi e un basso che ondeggia.' },
  { genre:'Bossa nova', bpm:104, text:'Una chitarra di nylon a sinistra, spazzole leggere e una melodia di flauto che torna alla fine.' },
  { genre:'Detroit techno', bpm:134, text:'Costruisci un giro metallico con quattro note. Apri lentamente il filtro fino al secondo ritornello.' },
  { genre:'R&B', bpm:74, text:'Piano elettrico, basso in levare e un silenzio di un battito prima di ogni risposta vocale.' },
  { genre:'Amapiano', bpm:112, text:'Fai entrare le percussioni una alla volta. Lascia che il log drum prenda il posto della melodia.' },
  { genre:'Drill', bpm:142, text:'Metti un violino al contrario sopra un 808 che scivola. Ferma tutto sull’ultima parola della strofa.' },
  { genre:'Disco', bpm:118, text:'Scrivi un basso in ottave e una chitarra in sedicesimi. Fai esplodere gli archi nel ritornello.' },
  { genre:'Ambient', bpm:68, text:'Trasforma una sola nota di piano in un paesaggio. Aggiungi un impulso lontano ogni due battute.' },
  { genre:'Dancehall', bpm:100, text:'Crea un dialogo fra fiati corti e rullante. Lascia il centro libero per la voce.' },
  { genre:'Synthwave', bpm:106, text:'Un arpeggio notturno, tom enormi e una melodia che sale di un’ottava nel finale.' },
  { genre:'Lo-fi', bpm:82, text:'Piano imperfetto e batteria morbida. Sposta appena il rullante dietro al tempo.' },
  { genre:'Flamenco pop', bpm:110, text:'Chitarra, palmas e un basso moderno. Prima del ritornello lascia soltanto le mani.' },
  { genre:'Jersey club', bpm:136, text:'Usa la cassa in terzine e trasforma un colpo di fiati in un ritornello di due note.' },
  { genre:'Dub', bpm:78, text:'Basso in primo piano e accordi in levare. Manda in eco solo l’ultimo colpo di ogni frase.' },
  { genre:'Hyperpop', bpm:158, text:'Apri con un carillon. Trasformalo in un synth distorto quando entra la batteria.' },
  { genre:'Soul', bpm:86, text:'Suona una strofa in sei ottavi con organo e basso. Aggiungi i fiati solo sulle risposte.' },
  { genre:'Hard techno', bpm:152, text:'Parti da una cassa ruvida. Costruisci tensione con un unico synth che cambia timbro.' },
  { genre:'Arab pop', bpm:98, text:'Alterna oud e archi sopra una darbuka. Lascia quattro battute per un ritornello cantato.' },
  { genre:'Cinema', bpm:80, text:'Da un violoncello solo a un’orchestra in sedici battute. Chiudi con un colpo secco e silenzio.' },
];
const tau=Math.PI*2;
// The public walkthrough keeps its original entrance. Studio's local entrance
// lets the user control the example and write their own idea without navigating.
export function intro(actions,folder,help='',{tour=false,recent=false}={}) {
  return `<div class="king-stage">
    <div class="king-copy">
      <div class="king-credit">Il nuovo King del Rap presenta</div>
      <h1>VIBE<br>PRODUCER<span>.</span></h1>
      <p>${tour?'Descrivi il beat alla tua AI e guarda le note apparire in diretta. Cambia tutti gli strumenti con Costellazione, registra la voce e scegli la tua versione.'
        : recent?'Riprendi un brano o scegli una versione da modificare.'
        :'L’AI compone in codice sul tuo computer. Segui le note in diretta, cambia gli strumenti e registra la voce.'}</p>
      <div class="king-actions">${actions}</div>
      ${help}
    </div>
    <div class="king-art"><canvas aria-hidden="true"></canvas>
      <div class="king-demo">
        <div>
          ${tour?'':'<button data-az="precedente" aria-label="Idea precedente">←</button>'}
          <span class="king-count"></span>
          ${tour?'':'<button data-az="successiva" aria-label="Idea successiva">→</button>'}
        </div>
        <button data-az="esempio" title="Copia la richiesta per l’AI"></button>
        <button data-az="copia-idea" class="king-copy-idea">Copia per l’AI</button>
        ${tour?'':'<button data-az="scrivi" class="king-write" aria-haspopup="dialog">Scrivi la tua</button><div class="king-outcome" role="status" aria-live="polite"></div>'}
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
  let mx=0,my=0,amount=0,hover=0;
  function point(e) {
    if (reduced?.matches || e.pointerType==='touch') return;
    const rect=canvas.getBoundingClientRect();
    const scale=Math.min(rect.width/506,rect.height/368);
    if (!scale) return;
    const x=(e.clientX-rect.left-rect.width*.5)/scale;
    const y=(e.clientY-rect.top-rect.height*.49)/scale;
    mx=x*Math.cos(.16)-y*Math.sin(.16);
    my=x*Math.sin(.16)+y*Math.cos(.16);
    hover=1;
  }
  function leave() {hover=0;}
  canvas.addEventListener('pointermove',point);
  canvas.addEventListener('pointerleave',leave);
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
    amount+=.26*(hover-amount);
    for(const d of dots) {
      const wave=Math.sin(5*d.t-1.6*time+d.l*3);
      ctx.globalAlpha=d.opacity*(.9+.1*wave);
      ctx.fillStyle=d.color;
      ctx.beginPath();
      const y=d.y+d.l*wave*3, dx=d.x-mx, dy=y-my;
      const push=amount*Math.max(0,1-(dx*dx+dy*dy)/3600)**2;
      ctx.arc(d.x+dx*push*.45,y+dy*push*.45,d.size*(d.bold?1:.9+.2*wave)*(1+push*.86),0,tau);
      ctx.fill();
    }
  }
  const obs=typeof ResizeObserver==='function' && new ResizeObserver(()=>{last=-100;if(reduced?.matches) draw(0);});
  if (obs) obs.observe(canvas);
  draw(0);
  return ()=>{
    globalThis.cancelAnimationFrame?.(frame);
    if(obs) obs.disconnect();
    canvas.removeEventListener('pointermove',point);
    canvas.removeEventListener('pointerleave',leave);
  };
}
