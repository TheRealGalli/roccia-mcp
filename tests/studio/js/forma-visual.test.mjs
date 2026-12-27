import test from 'node:test';
import assert from 'node:assert/strict';
import { profileOf, peakTrace, previewProfile, regionMeasure } from '../../../src/roccia_music/studio/web/js/profilo.js';
import { timeToU, cloudLayout, brush } from '../../../src/roccia_music/studio/web/js/nuvola.js';
import { solidMesh, sampleTime, drawSolid } from '../../../src/roccia_music/studio/web/js/solido.js';
import { drawFocus, focusRegion } from '../../../src/roccia_music/studio/web/js/forma-visual.js';

const sr=48000;
const signal=Float32Array.from({length:sr},(_,i)=>
  .5*Math.sin(2*Math.PI*i*(i<sr/2 ? 80 : 8800)/sr)*(i<sr/2 ? 1 : .25));
function pcm(...data) {
  return {length:data[0].length,sampleRate:sr,duration:data[0].length/sr,
    numberOfChannels:data.length,getChannelData:i=>data[i]};
}
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' ≈ '+b);

test('the first and last half-bin of a compressed tail round-trip to the editor',()=>{
  const rings=profileOf(pcm(signal));
  for (const t of [0,.0001,.003,.1,.499,.69,.998,.9999,1]) {
    close(sampleTime(rings,timeToU(rings,t)),t);
  }
  assert.ok(timeToU(rings,.5)>.55);
});

test('hover previews the selected source time, peak lock or exact local centre, including cropped edges',()=>{
  const rings=profileOf(pcm(signal));
  const column={u:timeToU(rings,.32)};
  const settings={tool:'volume',radius:50};
  const region=(opt={},params)=>focusRegion(rings,1,'voice',column,{...settings,...opt},params);
  close(region().at,.32);
  close(region().radius,.05);
  const peak=Math.max(...rings.map(r=>r.strength));
  close(rings[Math.floor(region({align:'peak'}).at*128)].strength,peak);
  const fixed=region({align:'peak',centerMs:990});
  close(fixed.from,.94);
  assert.equal(fixed.to,1);
  assert.equal(region({centerMs:0}).from,0);
  assert.equal(region({centerMs:1100}),null);
  close(region({tool:'auto',centerMs:20}).at,.32);
  close(region({}, {at:.4,radius:.24}).to,.64);
});

test('cached local peak, spectral colour and stereo follow the recording, independent of global peak',()=>{
  const r=signal.map((v,i)=>i<sr/2 ? v : -v);
  const src=pcm(signal,r);
  const rings=profileOf(src);
  src.getChannelData=assert.fail;
  const low=regionMeasure(rings,.1,.4), high=regionMeasure(rings,.7,.9);
  assert.equal(low.band,0);
  close(low.width,0);
  close(low.peak,.5);
  assert.equal(high.band,3);
  close(high.width,1);
  close(high.peak,.125);
  assert.ok(regionMeasure(rings,0,1).width<.1);
  assert.equal(regionMeasure(rings,1,1),null);
  const impulse=new Float32Array(sr);
  impulse[9900]=-1;
  const quiet=profileOf(pcm(impulse));
  assert.deepEqual(regionMeasure(quiet,.2032,.204),{band:-1,peak:0,width:0});
  assert.equal(regionMeasure(quiet,.206,.207).peak,1);
});

test('converting a mono trial to stereo preserves the unedited waveform and scales power by channel count',()=>{
  const mono=profileOf(pcm(signal));
  const copy=signal.map((v,i)=>i>20000 && i<28000 ? -v : v);
  const stereo=previewProfile(pcm(signal,copy),mono,null,{at:.5,radius:.09});
  assert.equal(peakTrace(stereo).channels,2);
  assert.equal(peakTrace(mono).channels,1);
  close(peakTrace(stereo).bins[5].power,2*peakTrace(mono).bins[5].power);
  close(stereo[5].radius,mono[5].radius);
  close(regionMeasure(stereo,.46,.54).width,1);
  close(regionMeasure(mono,.46,.54).width,0);
  const again=previewProfile(pcm(signal,copy),stereo,null,{at:.6,radius:.01});
  assert.equal(peakTrace(again).bins[5],peakTrace(stereo).bins[5]);
});

test('one playing instrument uses measured spectral pigments and keeps the silhouette intact when widened',()=>{
  const L=cloudLayout(940,680,28,28,false);
  function paint(other) {
    const layers=[{rings:profileOf(pcm(signal,other)),values:{}}];
    const mesh=solidMesh(L,layers);
    const colors=new Set(), dots=[];
    const ctx={save(){},restore(){},beginPath(){},moveTo(){},arc(x,y){dots.push([x,y]);},fill(){colors.add(this.fillStyle);}};
    drawSolid({ctx},mesh,layers,null,null);
    return {colors,dots,radii:mesh.map(col=>col.radius)};
  }
  const mid=paint(signal), side=paint(signal.map(x=>-x));
  assert.deepEqual(mid.radii,side.radii);
  assert.notDeepEqual(mid.dots[0],side.dots[0]);
  assert.ok(mid.colors.has('#ff9a54') && mid.colors.has('#68baff'));
  assert.ok(!mid.colors.has('#ffd197') && !mid.colors.has('#cbe9ff'));
});

test('the HUD leaves idle threads alone, shows drag direction, then reports the actual trial even after touch release',()=>{
  for (const width of [360,1080]) {
    const L=cloudLayout(width,700,28,28,false);
    const buffer=pcm(signal), rings=profileOf(buffer), sources=[{family:'voice',id:'a',buffer}];
    const mesh=solidMesh(L,[{rings,values:{}}]);
    const labels=[];
    const G={text(x,y,s){labels.push(s);},line(...line){assert.ok(line.slice(0,4).every(Number.isFinite));},
      measure:(str,size)=>str.length*size*.6};
    const S={brush:{tool:'auto',align:'relative',radius:50}};
    const paint=()=>drawFocus(G,L,S,mesh,true,sources);
    paint();
    assert.deepEqual(labels,[]);
    S.pointer={x:L.cx,y:L.cy+1};
    paint();
    assert.match(labels[0],/↑.*volume/);
    assert.match(labels[1],/dBFS/);
    S.pointer=null;
    const params={at:.25,radius:.07,tool:'auto',db:-2,adaptive:{why:'Attacco preservato'}};
    S.point={parts:new Map([['a',{buffer,rings,params}]])};
    paint();
    assert.match(labels[2],/Attacco preservato/);
    assert.match(labels[3],/180–320 ms/);
    assert.ok(labels.every(text=>G.measure(text,10)<=L.x1-L.x0));
  }
});

test('the response follows the measured grab, even for an early bright attack or late bass note',()=>{
  const reversed=profileOf(pcm(signal.slice().reverse()));
  assert.equal(brush(reversed,.05,1,'hat',0,0).band,3);
  assert.equal(brush(reversed,.94,1,'hat',0,0).band,0);
});

test('reading a long stereo stem uses the same bounded probes throughout a drag',()=>{
  const length=sr*600;
  let reads=0;
  const samples=new Proxy({}, {get:(_,key)=>{
    if (key==='length') return length;
    assert.ok(++reads<300000);
    return Number(key)===0 ? NaN : .25;
  }});
  const rings=profileOf(pcm(samples,samples));
  const measured=reads;
  assert.ok(peakTrace(rings).probed);
  for (const p of [.05,.4,.7]) {
    const {peak,width,band}=regionMeasure(rings,p,p+.001);
    close(peak,.25);
    close(width,0);
    assert.equal(band,0);
  }
  assert.equal(reads,measured);
});

test('trim feedback distinguishes silence on the beat from shortening a sample and leaves local edges editable',()=>{
  const buffer=pcm(signal);
  const L=cloudLayout(940,680,28,28,false);
  const mesh=solidMesh(L,[{rings:profileOf(buffer),values:{}}]);
  const S={brush:{tool:'auto'},pointer:{x:mesh[0].points[0].x,y:L.cy}};
  const labels=[], sources=[{family:'voice',id:'a',buffer}];
  const G={text(x,y,s){labels.push(s);},line(){}};
  const paint=()=>drawFocus(G,L,S,mesh,true,sources);
  paint();
  assert.match(labels.at(-1),/tagliare/);
  S.brush={tool:'volume',radius:40};
  paint();
  assert.match(labels.at(-1),/0–40 ms/);
  S.pointer=null;
  const params={trim:'end',sampleRate:sr,frames:2400,aligned:true};
  S.point={parts:new Map([['a',{params}]])};
  paint();
  assert.equal(labels.at(-1),'Silenzio finale · 50 ms');
  params.aligned=false;
  paint();
  assert.equal(labels.at(-1),'Taglio finale · 50 ms');
});
