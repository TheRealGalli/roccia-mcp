import test from 'node:test';
import assert from 'node:assert/strict';
import { profileOf, previewProfile, focusMeasure, localMeasure, groupMeasure, peakTrace } from '../../../src/roccia_music/studio/web/js/profilo.js';
import { cloudLayout, focusRegion } from '../../../src/roccia_music/studio/web/js/nuvola.js';
import { drawFocus, focusRows } from '../../../src/roccia_music/studio/web/js/forma-visual.js';
import { solidMesh, drawSolid } from '../../../src/roccia_music/studio/web/js/solido.js';

const sr=24000;
const close=(a,b,tolerance=1e-6)=>assert.ok(Math.abs(a-b)<tolerance,a+' ≈ '+b);
function pcm(...data) {
  return {length:data[0].length,sampleRate:sr,duration:data[0].length/sr,
    numberOfChannels:data.length,getChannelData:i=>data[i]};
}
function row(id,seconds,freq,amp,channel) {
  const values=Float32Array.from({length:Math.round(sr*seconds)},(_,i)=>amp*Math.cos(2*Math.PI*freq*i/sr));
  return {id,family:'voice',buffer:channel ? pcm(values,values.map(v=>channel*v)) : pcm(values)};
}
const settings={tool:'volume',radius:50,align:'relative'};

test('a late narrow stem edit can find a transient missed by whole-file probes, without touching neighbours',()=>{
  const length=sr*60;
  const data=new Float32Array(length);
  const mark=length-2478;
  data[mark]=.5;
  data[mark-52]=.97;
  const buffer=pcm(data), rings=profileOf(buffer);
  assert.ok(peakTrace(rings).probed);
  assert.equal(peakTrace(rings).peak,0);
  const at=mark/(length-1), radius=40/length;
  const zone={at,radius,from:at-radius,to:at+radius};
  const m=focusMeasure(buffer,rings,zone);
  assert.equal(m.sampled,false);
  close(m.peak,.5);
  buffer.getChannelData=assert.fail;
  assert.equal(focusMeasure(buffer,rings,zone),m);
});

test('direct probes cap work on long files, include both ends, and expose when a reading is sampled',()=>{
  const length=sr*600;
  let reads=0;
  const input=new Proxy({length},{get:(_,key)=>{
    if (key==='length') return length;
    assert.ok(++reads<=2050);
    return +key===length-1 ? -.8 : +key===0 ? .7 : 0;
  }});
  const result=localMeasure(pcm(input),.5,.5,2);
  assert.equal(result.sampled,true);
  close(result.peak,.8);
  close(result.rms,Math.sqrt((.8**2+.7**2)/2048));
  close(result.bands.reduce((a,b)=>a+b),1);
  assert.equal(localMeasure(pcm(new Float32Array(0)),.5,.5),null);
});

test('a fresh preview of a reusable buffer cannot inherit an old measurement',()=>{
  const original=profileOf(pcm(new Float32Array(sr).fill(.25)));
  const out=pcm(new Float32Array(sr).fill(.25));
  const zone={at:.25,radius:.05,from:.2,to:.3};
  const one=previewProfile(out,original,null,zone);
  close(focusMeasure(out,one,zone).peak,.25);
  out.getChannelData(0)[6000]=.9;
  const two=previewProfile(out,original,null,zone);
  close(focusMeasure(out,two,zone).peak,.9);
});

test('each audible source contributes mean channel power, independent of length, ordering or duplicated mono',()=>{
  const low=row('bass',.5,90,.5);
  const high=row('air',10,8900,.25,-1);
  const muted=row('mute',1,440,.99);
  const measure=(rows,flags)=>groupMeasure(focusRows(rows,flags,null,{u:.5},settings,false).map(r=>r.stats));
  const a=measure([muted,low,high],[{muted:true},{},{}]);
  const b=measure([high,low],[{},{}]);
  assert.deepEqual(a,b);
  close(a.width,.2,.003);
  close(a.rms,Math.sqrt((.5**2+.25**2)/4),.001);
  assert.equal(a.band,0);
  assert.ok(a.bands[0]>.6 && a.bands[3]>.1);
  const swapped=measure([row('bass',7,90,.5,1),row('air',.5,8900,.25,-1)],[{},{}]);
  close(a.width,swapped.width,.003);
  close(a.rms,swapped.rms,.001);
  assert.equal(a.band,swapped.band);
});

test('time alignment follows the editing reference even if muted, rejects unreachable zones and respects fixed centres',()=>{
  const short=row('a',.5,90,.3), long=row('b',2,800,.3);
  const flags=[{muted:true},{}], opt={...settings,align:'time'}, column={u:.5};
  const [active]=focusRows([short,long],flags,null,column,opt,false);
  const ref=focusRegion(profileOf(short.buffer),.5,'voice',column,opt);
  close(active.zone.at*long.buffer.duration,ref.at*.5);
  assert.equal(focusRows([long,short],flags,null,column,opt,false),null);
  const [fixed]=focusRows([long,short],flags,null,column,{...opt,centerMs:100},false);
  close(fixed.zone.at,.2);
  assert.deepEqual(focusRows([short,long],[{muted:true},{muted:true}],null,column,opt,false),[]);
});

test('the group overlay reports listening scope, sampled guide, RMS, single-source fallback and total silence',()=>{
  const rows=[row('a',.5,70,.7),row('b',4,440,.5),row('c',18,8500,.25)];
  const layers=rows.map(({buffer})=>({rings:profileOf(buffer),values:{}}));
  const labels=[],lines=[];
  const G={text(x,y,s){labels.push(s);},line(...line){assert.ok(line.slice(0,4).every(Number.isFinite));lines.push(line);},
    measure:(str,size)=>str.length*size*.6};
  const paint=width=>{
    const L=cloudLayout(width,700,28,28,false);
    const mesh=solidMesh(L,layers);
    const S={brush:{...settings,radius:1500},pointer:{x:L.cx,y:L.cy}};
    labels.length=0;
    drawFocus(G,L,S,mesh,true,rows);
    assert.ok(labels.every(text=>G.measure(text,10)<=L.x1-L.x0));
    return labels.join(' ');
  };
  layers[0].muted=true;
  const group=paint(1200);
  assert.match(group,/Gesto su 3 tracce/);
  assert.match(group,/Ascolto 2\/3.*a finestre.*RMS/);
  assert.match(paint(360),/Ascolto 2\/3.*a finestre/);
  layers[2].muted=true;
  const single=paint(1200);
  assert.match(single,/Ascolto 1\/3/);
  assert.doesNotMatch(single,/RMS/);
  layers[1].muted=true;
  assert.match(paint(360),/Nessuna traccia in ascolto/);
  assert.ok(lines.length>100);
});

test('a group larger than the spectral palette never paints an undefined colour',()=>{
  const L=cloudLayout(940,680,28,28,false);
  const rings=profileOf(row('one',1,550,.5).buffer);
  const layers=Array.from({length:8},(_,i)=>({rings,values:{},muted:i===4}));
  const mesh=solidMesh(L,layers);
  const colors=new Set();
  const ctx={save(){},restore(){},beginPath(){},moveTo(){},arc(){},fill(){colors.add(this.fillStyle);}};
  drawSolid({ctx},mesh,layers,null,null);
  assert.ok(colors.size>=4);
  for (const color of colors) assert.match(color,/^#[0-9a-f]{6}$/);
});
