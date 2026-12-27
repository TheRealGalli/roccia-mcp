// Read-only feedback on the active source. Neither hovering nor repainting
// starts an audition or mutates a trial.
import { brush, grabColumn, timeToU } from './nuvola.js';
import { dominantBand, peakTrace, profileOf, regionMeasure } from './profilo.js';
import { sampleTime } from './solido.js';
import { TOKENS as T } from './store.js';
import { spectrumColors } from './volume-3d.js';
import { tools } from './forma.js';

const bands = ['Bassi','Corpo','Presenza','Aria'];
const clamp = x => Math.max(0,Math.min(1,x));

export function focusRegion(rings, duration, family, column, settings, params) {
  if (!(duration>0)) return null;
  let at=params?.at, radius=params?.radius;
  if (!params) {
    if (settings.tool!=='auto' && Number.isFinite(settings.centerMs)) {
      at=settings.centerMs/(duration*1000);
      if (at>1 || at<0) return null;
    } else if (settings.align==='peak') {
      let peak=0;
      for (let k=1;k<rings.length;k++) if (rings[k].strength>rings[peak].strength) peak=k;
      at=(peak+.5)/rings.length;
    } else at=sampleTime(rings,column.u);
    radius=settings.radius ? Math.min(1,settings.radius/(duration*1000)) : brush(rings,at,duration,family,0,0).radius;
  }
  if (!(radius>0) || !Number.isFinite(at)) return null;
  const from=clamp(at-radius), to=clamp(at+radius);
  return {at,radius,from,to};
}

function label(G,L,y,choices,color,size=11) {
  const max=L.x1-L.x0;
  for (const str of choices) {
    if (!str) continue;
    const w=G.measure?.(str,size) ?? str.length*size*.62;
    if (w>max) continue;
    G.rect?.(L.cx-w/2-5,y-size*.85,w+10,size*1.7,T.nero,.91);
    G.text(L.cx,y,str,{size,color,align:'center'});
    break;
  }
}

// A bipolar strip made from cached signed peaks. Preserve a brief impulse
// even when several probe windows land in a single screen pixel.
function waveform(G,trace,xOf,y,zone,settings,color) {
  const {positive,negative,bins,probed}=trace;
  const n=probed ? bins.length : positive.length;
  const full=Math.max(.001,trace.peak);
  const x0=xOf(zone.from), x1=xOf(zone.to), center=xOf(zone.at);
  G.rect?.(xOf(0)-3,y-22,xOf(1)-xOf(0)+6,37,T.nero,.82);
  G.line(xOf(0),y,xOf(1),y,T.testo,.26);
  const scale=v=>Math.min(12,10*Math.sqrt(v/full));
  let top=0, bottom=0, band=-1, x=xOf(0);
  for (let i=0;i<n;i++) {
    const b=bins[Math.floor(i*bins.length/n)];
    const hi=probed ? b.peak : positive[i], lo=probed ? b.peak : -negative[i];
    if (Math.max(hi,lo)>Math.max(top,bottom)) band=dominantBand(b);
    top=Math.max(top,hi);
    bottom=Math.max(bottom,lo);
    const next=xOf((i+1)/n);
    if (next-x<2 && i+1<n) continue;
    const mid=(next+x)/2;
    if (top || bottom) {
      const alpha=next>=x0 && x<=x1 ? .97 : .34;
      G.line(mid,y-scale(top),mid,y+scale(bottom),spectrumColors[band] || T.crema,alpha,1.3);
    }
    top=bottom=0;
    x=next;
  }
  // The accent above the strip mirrors the compact bell (complete gesture)
  // or raised cosine fades (local), including clipping at the file edges.
  const steps=Math.max(2,Math.min(100,Math.ceil((x1-x0)/4)));
  const fade=(settings.fadePct ?? 65)/100;
  let px,py;
  for (let i=0;i<=steps;i++) {
    const t=zone.from+(zone.to-zone.from)*i/steps;
    const d=Math.abs((t-zone.at)/zone.radius);
    const weight=settings.tool==='auto' ? (1-d*d)**2 : (.5-.5*Math.cos(Math.PI*clamp((1-d)/fade)))*(settings.mixPct ?? 100)/100;
    const x=xOf(t), edge=y-13-weight*6;
    if (i) G.line(px,py,x,edge,color,.92,1.5);
    px=x;
    py=edge;
  }
  for (const x of [x0,x1]) G.line(x,y-13,x,y+12,color,.74,1);
  G.line(center,y-20,center,y+12,T.crema,.93,1.4);
}

const direction={
  body:'rinforza i bassi', light:'apri gli alti', attack:'accentua il colpo',
  tail:'alza la coda', texture:'aggiungi saturazione', space:'aggiungi eco',
  width:'allarga lo stereo', dynamics:'comprimi gli accenti',
};

function guide(tool,side,params) {
  const name=tools[tool]?.split(' · ')[0] || 'Forma';
  const up=side<0 ? '↓' : '↑';
  if (params) {
    const db=(params.db>0?'+':'')+Number(params.db.toFixed(1))+' dB';
    if (tool==='auto') return [name,db,params.adaptive?.why].filter(Boolean).join(' · ');
    const channel={left:'L',right:'R',mid:'Centro',side:'Lati'}[params.channel];
    const slope=tool==='volume' && params.tone ? params.tone>0 ? 'salita' : 'discesa' : '';
    const level=tool==='volume' ? db+' al centro' : '';
    const mix=tool!=='volume' || params.mixPct<100 ? 'mix '+(params.mixPct ?? 100)+'%' : '';
    return [name,channel,level,slope,mix].filter(Boolean).join(' · ');
  }
  if (tool==='auto') return up+' più volume   ↔ timbro   ·   zona e catena';
  if (tool==='volume') return up+' più volume   ↔ pendenza   ·   solo zona';
  if (tool==='clean') return 'Trascina per pulire la zona';
  if (tool==='motion') return 'Trascina per dosare il tremolo';
  return up+' o → '+(direction[tool] || name)+'   ·   solo zona';
}

export function drawFocus(G,L,S,mesh,flat,sources) {
  const {pointer,drag,point,brush:settings}=S;
  if (!sources?.length || !mesh?.length || !settings || S.job || drag?.blocked ||
      (drag && !drag.sources) || pointer?.inspect || !G.text || !G.line) return;
  const showTrial=point?.parts && (drag ? point!==drag.point : !pointer);
  const row=sources[0], part=point?.parts?.get(row.id);
  const params=showTrial ? part?.params : null;
  if (params?.trim && params.sampleRate) {
    const ms=Math.round(1000*params.frames/params.sampleRate);
    const edge=params.trim==='start'?'iniziale':'finale';
    const action=params.aligned ? 'Silenzio' : 'Taglio';
    label(G,L,flat ? L.cy-36 : L.hint-23,[action+' '+edge+' · '+ms+' ms',ms+' ms'],T.crema);
    return;
  }
  if (!pointer && !drag?.column && !showTrial) return;
  if ((drag?.edge && drag.trimming!==false) || (!drag && pointer && settings.tool==='auto' &&
      [mesh[0],mesh.at(-1)].some(c=>Math.abs(pointer.x-c.points[0].x)<=28))) {
    label(G,L,flat ? L.cy-36 : L.hint-23,['Trascina il bordo per tagliare','Taglia'],T.crema);
    return;
  }
  const buffer=part?.buffer || row.buffer;
  const rings=part?.rings || profileOf(buffer);
  const trace=peakTrace(rings);
  const column=drag?.column || (pointer && grabColumn(mesh,pointer));
  if (!trace || (!column && !params)) return;
  const zone=focusRegion(rings,buffer.duration,row.family,column,settings,params);
  if (!zone) return;
  const stats=regionMeasure(rings,zone.from,zone.to);
  if (!stats) return;
  const color=spectrumColors[stats.band] || T.crema;
  const left=mesh[1].points[0].x, span=mesh.at(-2).points[0].x-left;
  const xOf=t=>left+span*timeToU(rings,t);
  const x=xOf(zone.at), x0=xOf(zone.from), x1=xOf(zone.to);
  const cy=mesh[0].center;
  const y=flat ? Math.min(cy+61,L.hint-40) : L.hint-42;
  const height=flat ? 12 : Math.max(18,Math.min(y-28-cy,cy-L.top-44));
  G.rect?.(x0,cy-height,x1-x0,2*height,color,.06);
  G.line(x0,cy-height,x0,cy+height,color,.38);
  G.line(x1,cy-height,x1,cy+height,color,.38);
  G.line(x,cy-height,x,cy+height,color,.72);
  waveform(G,trace,xOf,y,zone,params || settings,color);
  const tool=params?.tool || settings.tool;
  const action=guide(tool,flat ? 1 : column?.side,params);
  const actionY=flat ? cy-38 : L.top+32;
  const brief=action.split('   ·   ')[0];
  label(G,L,actionY,[action,brief,params?.adaptive?.why || tools[tool],tool==='auto'?'Zona e catena':'Solo zona'],T.crema);
  const unit=buffer.duration>10 ? ' s' : ' ms';
  const stamp=t=>unit===' s' ? (t*buffer.duration).toFixed(3) : Math.round(t*buffer.duration*1000);
  const range=stamp(zone.from)+'–'+stamp(zone.to)+unit;
  const title=(sources.length>1 ? 'Riga 1/'+sources.length+' · ' : '')+range;
  const level=stats.peak ? '≈ '+(20*Math.log10(stats.peak)).toFixed(1)+' dBFS' : '−∞ dBFS';
  const tone=bands[stats.band] || 'Pausa';
  const stereo=buffer.numberOfChannels>1 ? 'lati '+Math.round(100*stats.width)+'%' : 'mono';
  const info=title+'   ·   '+level;
  const anchor=!params && tool!=='auto' && Number.isFinite(settings.centerMs) ? 'centro fisso' :
    !params && settings.align==='peak' ? 'sul picco' : '';
  const radius='raggio '+stamp(zone.radius)+unit;
  const full=[title,anchor,radius,level,tone,stereo].filter(Boolean).join('   ·   ');
  const short=[title,level,tone,stereo].join(' · ');
  label(G,L,y+25,[full,short,info+' · '+tone,info,title,range],color,L.x1-L.x0<320 ? 10 : 11);
}
