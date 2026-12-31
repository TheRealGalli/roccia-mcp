import {t} from './lingua.js';

// Same order as Supercastle, Assedio, Ferro and Eclisse in the Audio player.
const chapters = t([
  ['Parti', 'dalla voce', 'Registra un ritmo con la voce. Chiedi alla tua AI di farne un beat con Roccia Audio.'],
  ['Scolpisci', 'la luce', 'Chiedi a Roccia Vision di modellare un pianeta 3D con migliaia di particelle.'],
  ['Scatena', 'il suono', 'Fai esplodere le particelle a ogni colpo di cassa. Il tuo beat dà il tempo al video.'],
  ['Codice', 'aperto', 'Roccia MCP è gratuito e gira sul tuo computer. Apri il codice su GitHub e fallo tuo.']
], [
  ['Start with', 'your voice', 'Record a rhythm with your voice. Ask your AI to turn it into a beat with Roccia Audio.'],
  ['Sculpt', 'the light', 'Ask Roccia Vision to shape a 3D planet from thousands of particles.'],
  ['Unleash', 'the sound', 'Make the particles burst with every kick. Your beat sets the pace of the video.'],
  ['Open', 'source', 'Roccia MCP is free and runs on your computer. Get the code on GitHub and make it yours.']
]);

// Browser translators can replace text nodes with their own inline elements.
// Keep every sentence mounted, change only the active chapter and measure the
// natural text size after changes of language, fonts or viewport size.
function fitTranslations(root) {
  const elements = root.querySelectorAll('.sc-ink, .sc-sentence');
  const observer = new ResizeObserver(() => {
    const landscape = root.clientWidth >= root.clientHeight;
    for (const el of elements) {
      const title = el.classList.contains('sc-ink');
      const width = el.parentElement.clientWidth * (title ? (landscape ? .85 : .92) : 1);
      const height = root.clientHeight * (landscape ? .66 : title ? .19 : .18);
      const scale = Math.min(1, width / Math.max(1,el.offsetWidth), height / Math.max(1,el.offsetHeight));
      el.style.setProperty('--fit', scale < 1 ? 'scale(' + scale + ')' : 'none');
    }
  });
  observer.observe(root);
  elements.forEach(el => observer.observe(el));
  return () => observer.disconnect();
}

export function planetStory(React, index) {
  const h = React.createElement;
  return h('div', {className:'sc-story', translate:'yes', ref:fitTranslations},
    chapters.map(([first,second,copy], i) =>
      h('div', {className:'sc-chapter', key:i, 'aria-hidden':i!==index},
        h('h2', {className:'sc-verse', dir:'auto'},
          h('span',{className:'sc-ink'}, first+' ', h('span',{className:'sc-accent'},second+'.'))),
        h('p', {className:'sc-detail',dir:'auto'}, h('span',{className:'sc-sentence'},copy)))));
}

// The player already measures the sticky section and handles orientation changes.
// No extra scroll handler, layout read or animation loop. Pause in the middle.
export function storyScroll(stage, progress) {
  const at = progress * chapters.length;
  const phase = at - Math.min(chapters.length - 1, Math.floor(at));
  const shift = Math.max(0, 1 - phase / .32) - Math.max(0, (phase - .68) / .32);
  stage.style.setProperty('--rise', (shift * Math.abs(shift)).toFixed(4));
}

export const repositoryURL = 'https://github.com/TheRealGalli/roccia-mcp';
// A still made from ten triangular facets. Paint once, independently of the player.
function drawStar(canvas) {
  if (!canvas) return;
  const g = canvas.getContext('2d');
  if (!g) return;
  const tau = 2 * Math.PI;
  let seed = 127;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  g.setTransform(3,0,0,3,300,300);
  g.clearRect(-100,-100,200,200);
  const gold = ['#d96110','#ff922b','#ffbd4b','#ffdd75','#fff3bd','#fffdf0'];
  function dot(x,y,r,c,alpha=1) {
    g.globalAlpha=alpha;
    g.fillStyle=gold[c];
    g.beginPath();
    g.arc(x,y,r,0,tau);
    g.fill();
  }
  const glow=g.createRadialGradient(0,0,0,0,0,88);
  glow.addColorStop(0,'#ff991844');
  glow.addColorStop(1,'#ff730000');
  g.fillStyle=glow;
  g.fillRect(-90,-90,180,180);
  for(let i=0;i<165;i++) {
    const a=random()*tau, r=42+random()*54;
    dot(r*Math.cos(a),r*Math.sin(a),.16+random()**3*.65,i%5,.25+.75*random());
  }
  function orbit(side) {
    for(let i=0;i<240;i++) {
      const a=i*tau/480 + side*Math.PI, x=92*Math.cos(a), y=22*Math.sin(a);
      dot(.92*x+.39*y,.92*y-.39*x,.28+random()*.54,side?2:4,side ? .4 : .9);
    }
  }
  orbit(1);
  const tips=Array.from({length:10},(_,i)=>{
    const a=i*tau/10-Math.PI/2+.18, r=i%2 ? 35 : 74;
    return [r*Math.cos(a),r*Math.sin(a)];
  });
  const facets=[2,4,1,3,0,2,4,1,3,5];
  for(let i=0;i<10;i++) {
    const [x,y]=tips[i], [u,v]=tips[(i+1)%10];
    for(let j=1;j<=28;j++) {
      const depth=j/28;
      for(let k=0;k<=j;k++) {
        const a=k/28,b=depth-a;
        const edge=k===0||j===28;
        const c=edge ? 4 : Math.min(5,facets[i]+(random()>.83?1:0));
        dot(x*a+u*b-5*(1-depth),y*a+v*b-8*(1-depth),
            edge ? 1.03 : .48+.37*random(),c,edge ? 1 : .68+.32*random());
      }
    }
  }
  orbit(0);
}

function starMark(React) {
  const h=React.createElement;
  return h('div',{className:'sc-star', 'aria-hidden':true,translate:'no'},
    h('canvas',{width:600,height:600,ref:drawStar}),
    ...['nw','ne','se'].map(side=>h('i',{key:side,className:side})));
}

export function finale(React) {
  const h = React.createElement;
  return h('div', {className:'sc-cover',translate:'yes'},
    h('div',{className:'sc-signoff'},
      h('h2', null, t('TOCCA','YOUR'), h('br'), t('A TE','TURN'), h('em',null,'.')),
      starMark(React)),
    h('div', {className:'sc-copy'},
      h('p',null,t('Trovi Roccia MCP e la guida su GitHub. Se ti piace il progetto, lasciaci una stella.',
                    'Find Roccia MCP and the guide on GitHub. If you like the project, give it a star.')),
      h('a',{className:'sc-cta',href:repositoryURL,target:'_blank',rel:'noopener noreferrer'},
        h('span',{'aria-hidden':true,translate:'no'},'★'), t('Apri su GitHub','Open on GitHub'), ' ↗')));
}

// Keep the existing help dialog, with setup and module downloads on GitHub.
export const overview = t(
  '<p><b>Roccia Audio</b>Registra la voce e chiedi alla tua AI di costruirci un beat. Ascolta e confronta le versioni.</p><p><b>Roccia Vision</b>Crea modelli 3D e anima le particelle a tempo con la musica. Guarda la scena mentre la tua AI la modifica.</p>',
  '<p><b>Roccia Audio</b>Record vocals and ask your AI to build a beat around them. Listen and compare versions.</p><p><b>Roccia Vision</b>Create 3D models and animate particles to the music. Watch your scene change as your AI works.</p>'
) + '<a class="king-listen" href="'+repositoryURL+'" target="_blank" rel="noopener noreferrer">'+t('Guida su GitHub','Guide on GitHub')+' ↗</a>';
