// One glyph atlas per canvas. The spiral and its orbiting sounds use the same
// projection, with different angular speeds at the centre and the outer rim.
const skies=new WeakMap();
const tau=Math.PI*2;
const palette=['#ff6817','#ffab48','#fff2c4','#a3daff'];
function makeSky() {
  const sheet=document.createElement('canvas'), glyphs='.:+*x#@';
  sheet.width=32*glyphs.length; sheet.height=32*palette.length;
  const g=sheet.getContext('2d');
  g.textAlign='center'; g.textBaseline='middle'; g.font='bold 30px monospace';
  palette.forEach((c,j)=>{
    g.fillStyle=c;
    for(let i=0;i<glyphs.length;i++) g.fillText(glyphs[i],32*i+16,32*j+16);
  });
  let seed=412;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const dust=Array.from({length:2600},(_,i)=>{
    const u=rand(), fuzz=rand()-.5;
    const r=10+220*u;
    const a=i%4*tau/4+u*5.5+fuzz*(.32+rand()**3*1.6);
    return {r,a,height:(rand()+rand()-1)*(38-26*u),light:rand(),phase:rand()*tau,
      color:rand()<.04?3:rand()<.21?2:rand()<.36?1:0};
  });
  return {sheet,dust};
}
export function galaxy(canvas,time) {
  const w=canvas.clientWidth,h=canvas.clientHeight, d=Math.min(devicePixelRatio,2);
  if (!w || !h) return;
  if (!skies.has(canvas)) skies.set(canvas,makeSky());
  const {sheet,dust}=skies.get(canvas);
  if (canvas.width!==Math.round(w*d) || canvas.height!==Math.round(h*d)) {
    canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);
  }
  const g=canvas.getContext('2d'), s=d*Math.min(w/508,h/246);
  g.setTransform(1,0,0,1,0,0); g.clearRect(0,0,canvas.width,canvas.height);
  g.setTransform(s,0,0,s,canvas.width/2,canvas.height/2);
  g.rotate(-.27+.055*Math.sin(.82*time));
  const tilt=.335+.048*Math.sin(time*.85);
  function star(x,y,mark,c,sz,a) {
    g.globalAlpha=a;
    g.drawImage(sheet,mark*32,c*32,32,32,x-sz/2,y-sz/2,sz,sz);
  }
  g.save();
  g.scale(1,tilt+.11);
  const glow=g.createRadialGradient(0,0,0,0,0,216);
  glow.addColorStop(0,'#ffe0a2'); glow.addColorStop(.08,'#ff851eb0');
  glow.addColorStop(.4,'#e2480e38'); glow.addColorStop(1,'#fb651000');
  g.fillStyle=glow;g.fillRect(-216,-216,432,432);g.restore();
  for(const p of dust){
    const theta=p.a+time*(.34+14/(p.r+20));
    const shimmer=Math.sin(time*2.7+p.phase);
    const x=p.r*Math.cos(theta),y=p.r*tilt*Math.sin(theta)+p.height;
    const intensity=(.35+.64*p.light)*(.82+.18*shimmer);
    star(x,y,p.light>.94?3:p.light>.65?2:1,p.color,5+5*p.light,intensity);
  }
  for(let i=0;i<6;i++) {
    const r=66+31*i, phase=i*2.4+time*(.93-i*.098);
    for(let k=36;k>0;k--){
      const t=phase-k*.024;
      star(r*Math.cos(t),tilt*r*Math.sin(t),0,i%3===0?3:2,8,.85-k*.023);
    }
    const x=r*Math.cos(phase), y=tilt*r*Math.sin(phase);
    const radius=5+i*.63+Math.sin(time*2+i);
    for(let k=0;k<22;k++){
      const angle=tau*k/22;
      star(x+radius*Math.cos(angle),y+radius*Math.sin(angle),0,i%3===0?3:2,6,.94);
    }
    star(x,y,3,2,13,1);
  }
  star(0,0,3,2,30+7*Math.cos(time*3),1);
}
