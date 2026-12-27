// Read-only feedback on the active source. Neither hovering nor repainting
// starts an audition or mutates a trial.
import { focusRegion, grabColumn, timeToU } from './nuvola.js';
import { dominantBand, peakTrace, profileOf, focusMeasure, groupMeasure } from './profilo.js';
import { sampleTime } from './solido.js';
import { brushAmount } from './forma-dsp.js';
import { TOKENS as T } from './store.js';
import { spectrumColors } from './volume-3d.js';
import { tools } from './forma.js';

const bands = ['Bassi','Corpo','Presenza','Aria'];
const clamp = x => Math.max(0,Math.min(1,x));

export { focusRegion };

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
  let px,py;
  for (let i=0;i<=steps;i++) {
    const t=zone.from+(zone.to-zone.from)*i/steps;
    const weight=influence(t,zone,settings);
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
    const db=(params.db>0?'+':'')+Number((params.db || 0).toFixed(1))+' dB';
    if (tool==='auto') return [name,db,params.adaptive?.why].filter(Boolean).join(' · ');
    const channel={left:'L',right:'R',mid:'Centro',side:'Lati'}[params.channel];
    const slope=tool==='volume' && params.tone ? params.tone>0 ? 'salita' : 'discesa' : '';
    const level=tool==='volume' ? db+' al centro' : '';
    const amount=brushAmount(params.db || 0,params.tone || 0);
    const strength=tool==='volume' ? '' : Math.round(100*(tool==='clean' ? Math.abs(amount) : amount))+'%';
    const mix=params.mixPct<100 ? 'mix '+params.mixPct+'%' : '';
    return [name,channel,level,slope,strength,mix].filter(Boolean).join(' · ');
  }
  if (tool==='auto') return up+' più volume   ↔ timbro   ·   zona e catena';
  if (tool==='volume') return up+' più volume   ↔ pendenza   ·   solo zona';
  if (tool==='clean') return 'Trascina per pulire la zona';
  if (tool==='motion') return 'Trascina per dosare il tremolo';
  return up+' o → '+(direction[tool] || name)+'   ·   solo zona';
}

function influence(t,zone,settings) {
  const d=Math.abs((t-zone.at)/zone.radius);
  if (d>=1) return 0;
  if (settings.tool==='auto') return (1-d*d)**2;
  const fade=(settings.fadePct ?? 65)/100;
  return (.5-.5*Math.cos(Math.PI*clamp((1-d)/fade)))*(settings.mixPct ?? 100)/100;
}

// Resolve the same windows as the edit, including linked time on a muted
// first row. Only the audible rows contribute to the displayed signal.
export function focusRows(sources,layers,parts,column,settings,trial) {
  let time;
  const rows=[];
  for (const [i,row] of sources.entries()) {
    const part=parts?.get(row.id), params=trial ? part?.params : null;
    const buffer=part?.buffer || row.buffer;
    if (!buffer || (!params && !column)) return null;
    const rings=part?.rings || profileOf(buffer);
    const zone=focusRegion(rings,buffer.duration,row.family,column,settings,params,{time});
    if (!zone) return null;
    time ??= zone.at*buffer.duration;
    const layer=layers?.[i];
    if (row.track?.mute || layer?.muted || layer?.loaded===false) continue;
    const trace=peakTrace(rings);
    if (trace) rows.push({buffer,rings,zone,trace,params});
  }
  for (const row of rows) row.stats=focusMeasure(row.buffer,row.rings,row.zone,rows.length);
  return rows;
}

// Cache the projection, not the sound. Trial rings change on every edit.
// Every source gets the same number of columns regardless of duration.
const axes=new WeakMap();
function axis(rings,n) {
  let values=axes.get(rings);
  if (values?.length!==n) {
    values=Float32Array.from({length:n},(_,i)=>sampleTime(rings,(i+.5)/n));
    axes.set(rings,values);
  }
  return values;
}

function groupWave(G,rows,left,span,cy,height,y,settings,color,stats) {
  const n=Math.max(32,Math.min(192,Math.floor(span/2)));
  const step=span/n;
  const powers=new Float32Array(n), tones=new Uint8Array(n), weights=new Float32Array(n);
  const views=rows.map(({rings,zone,trace})=>({zone,trace,times:axis(rings,n)}));
  let full=0;
  for (let i=0;i<n;i++) {
    let power=0, low=0, mid=0, high=0, air=0;
    for (const {zone,trace,times} of views) {
      const t=times[i];
      const b=trace.bins[Math.min(trace.bins.length-1,Math.floor(t*trace.bins.length))];
      const p=b.power/trace.channels;
      const scale=p/(b.low+b.mid+b.high+b.air || 1);
      power+=p;
      low+=b.low*scale;
      mid+=b.mid*scale;
      high+=b.high*scale;
      air+=b.air*scale;
      weights[i]+=influence(t,zone,settings)/rows.length;
    }
    powers[i]=power/rows.length;
    tones[i]=dominantBand({power,low,mid,high,air});
    full=Math.max(full,powers[i]);
  }
  G.rect?.(left-3,y-22,span+6,37,T.nero,.82);
  G.line(left,y,left+span,y,T.testo,.26);
  for (let i=0;i<n;i++) {
    const x=left+(i+.5)*step, w=weights[i];
    if (powers[i]) {
      const size=10*(powers[i]/full)**.25;
      G.line(x,y-size,x,y+size,spectrumColors[tones[i]],.33+.67*Math.sqrt(w),Math.max(1,step*.63));
    }
    if (w>0) {
      G.rect?.(x-step/2,cy-height,step,2*height,color,.1*w);
      G.line(x,y-13,x,y-13-7*w,color,.95,step);
    }
  }
  // Narrow strokes remain visible even between two projected columns.
  const markers=new Set();
  for (const {rings,zone} of rows) {
    const x=Math.round(left+span*timeToU(rings,zone.at));
    if (markers.has(x)) continue;
    markers.add(x);
    G.line(x,cy-height,x,cy+height,color,.5);
    G.line(x,y-20,x,y+10,T.crema,.88);
  }
  let x=left;
  for (const [b,share] of stats.bands.entries()) {
    if (share>0) G.line(x,y+13,x+span*share,y+13,spectrumColors[b],.91,2);
    x+=span*share;
  }
}

function durations(values) {
  const lo=Math.min(...values), hi=Math.max(...values);
  const ms=hi<10000;
  const fmt=t=>ms ? Math.round(t) : (t/1000).toFixed(2);
  return (fmt(lo)===fmt(hi) ? fmt(lo) : fmt(lo)+'–'+fmt(hi))+(ms ? ' ms' : ' s');
}

function trimFeedback(G,L,flat,sources,parts) {
  const cuts=sources.map(row=>parts.get(row.id)?.params).filter(p=>p?.trim && p.sampleRate);
  if (!cuts.length) return false;
  const duration=durations(cuts.map(p=>1000*p.frames/p.sampleRate));
  const edge=cuts[0].trim==='start'?'iniziale':'finale';
  const action=cuts.every(p=>p.aligned) ? 'Silenzio' : cuts.some(p=>p.aligned) ? 'Bordo' : 'Taglio';
  label(G,L,flat ? L.cy-36 : L.hint-23,[action+' '+edge+' · '+duration,duration],T.crema);
  return true;
}

function readout(G,L,y,rows,count,stats,color,settings) {
  const group=rows.length>1;
  const {buffer,zone,params}=rows[0];
  const title=count>1 ? 'Ascolto '+rows.length+'/'+count : '';
  const unit=buffer.duration>10 ? ' s' : ' ms';
  const stamp=t=>unit===' s' ? (t*buffer.duration).toFixed(3) : Math.round(t*buffer.duration*1000);
  const range=group ? 'durata '+durations(rows.map(r=>1000*r.buffer.duration*(r.zone.to-r.zone.from))) :
    stamp(zone.from)+'–'+stamp(zone.to)+unit;
  const amp=group ? stats.rms : stats.peak;
  const level=(group?'RMS ':'')+(amp ? '≈ '+(20*Math.log10(amp)).toFixed(1) : '−∞')+' dBFS';
  const tone=bands[stats.band] || 'Pausa';
  const main=group && stats.band>=0 ? tone+' '+Math.round(100*stats.bands[stats.band])+'%' : tone;
  const stereo=rows.some(r=>r.buffer.numberOfChannels>1) ? 'lati '+Math.round(100*stats.width)+'%' : 'mono';
  const anchor=!params && settings.tool!=='auto' && Number.isFinite(settings.centerMs) ? 'centro fisso' :
    !params && settings.align==='peak' ? 'sul picco' : '';
  const radius=!group && 'raggio '+stamp(zone.radius)+unit;
  const sampled=stats.sampled ? 'a finestre' : '';
  const join=(...items)=>items.filter(Boolean).join(' · ');
  const info=join(title,range,sampled,level);
  const full=join(title,range,anchor,radius,sampled,level,main,stereo);
  label(G,L,y+25,[full,join(info,tone,stereo),join(info,tone),info,
    join(title,sampled,tone,level),join(title,sampled,range),join(title,sampled,tone),range],color,L.x1-L.x0<320 ? 10 : 11);
}

export function drawFocus(G,L,S,mesh,flat,sources) {
  const {pointer,drag,point,brush:settings}=S;
  if (!sources?.length || !mesh?.length || !settings || S.job || drag?.blocked ||
      (drag && !drag.sources) || pointer?.inspect || !G.text || !G.line) return;
  const trial=point?.parts && (drag ? point!==drag.point : !pointer);
  if (trial && trimFeedback(G,L,flat,sources,point.parts)) return;
  if (!pointer && !drag?.column && !trial) return;
  if ((drag?.edge && drag.trimming!==false) || (!drag && pointer && settings.tool==='auto' &&
      [mesh[0],mesh.at(-1)].some(c=>Math.abs(pointer.x-c.points[0].x)<=28))) {
    label(G,L,flat ? L.cy-36 : L.hint-23,['Trascina il bordo per tagliare','Taglia'],T.crema);
    return;
  }
  const column=drag?.column || (pointer && grabColumn(mesh,pointer));
  const rows=focusRows(sources,mesh[0].layers,point?.parts,column,settings,trial);
  const cy=mesh[0].center;
  const actionY=flat ? cy-38 : L.top+32;
  if (!rows?.length) {
    const hint=rows ? 'Nessuna traccia in ascolto' : 'Sposta il centro verso l’inizio';
    label(G,L,actionY,[hint],T.crema);
    return;
  }
  const {rings,params,zone,trace}=rows[0];
  const group=rows.length>1;
  const stats=group ? groupMeasure(rows.map(row=>row.stats)) : rows[0].stats;
  const color=spectrumColors[stats.band] || T.crema;
  const left=mesh[1].points[0].x, span=mesh.at(-2).points[0].x-left;
  const y=flat ? Math.min(cy+61,L.hint-40) : L.hint-42;
  const height=flat ? 12 : Math.max(18,Math.min(y-28-cy,cy-L.top-44));
  if (group) {
    groupWave(G,rows,left,span,cy,height,y,params || settings,color,stats);
  } else {
    const xOf=t=>left+span*timeToU(rings,t);
    const x=xOf(zone.at), x0=xOf(zone.from), x1=xOf(zone.to);
    G.rect?.(x0,cy-height,x1-x0,2*height,color,.06);
    G.line(x0,cy-height,x0,cy+height,color,.38);
    G.line(x1,cy-height,x1,cy+height,color,.38);
    G.line(x,cy-height,x,cy+height,color,.72);
    waveform(G,trace,xOf,y,zone,params || settings,color);
  }
  const tool=params?.tool || settings.tool;
  let action=guide(tool,flat ? 1 : column?.side,params);
  if (group && params && tool==='auto') {
    const reasons=new Set(rows.map(r=>r.params?.adaptive?.why));
    action=tools.auto+' · '+(reasons.size===1 && params.adaptive?.why || 'risposta per traccia');
  }
  const brief=action.split('   ·   ')[0];
  const scope=sources.length>1 ? 'Gesto su '+sources.length+' tracce' : '';
  const compact=sources.length>1 && 'Gesto su '+sources.length+' · '+(params ? tools[tool]?.split(' · ')[0] : brief);
  label(G,L,actionY,[scope && scope+'   ·   '+action,compact,action,brief,
    group ? scope : params?.adaptive?.why || tools[tool],tool==='auto'?'Zona e catena':'Solo zona'],T.crema);
  readout(G,L,y,rows,sources.length,stats,color,settings);
}
