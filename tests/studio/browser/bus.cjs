// Test the real AudioWorklet graph on constant stereo signals without an audio device.
const { chromium }=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const root=path.resolve(__dirname,'../../../src/roccia_music/studio/web');
(async()=>{
  const browser=await chromium.launch({channel:'chrome',args:['--mute-audio']});
  try {
    const page=await browser.newPage();
    await page.route('https://studio.test/**',route=>{
      const name=new URL(route.request().url()).pathname;
      if(name==='/') return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
      if(!['/js/bus-compressor.js','/js/compressione.js'].includes(name)) return route.abort();
      return route.fulfill({path:path.join(root,name)});
    });
    await page.goto('https://studio.test/');
    const result=await page.evaluate(async()=>{
      const {createBus}=await import('./js/bus-compressor.js');
      const ctx=new OfflineAudioContext(2,48000,48000);
      let fallback=false;
      const bus=createBus(ctx,ctx.destination,()=>{fallback=true;});
      for(let i=0;i<2;i++) {
        const node=ctx.createConstantSource();
        node.offset.value=.08;
        node.connect(bus.input);
        node.start();
      }
      await bus.update({threshold_db:-20,ratio:2});
      const out=await ctx.startRendering();
      return {first:out.getChannelData(0)[0],last:out.getChannelData(1).at(-1),fallback};
    });
    assert.equal(result.fallback,false);
    assert.ok(Math.abs(result.first-.16)<1e-6);
    assert.ok(Math.abs(result.last-Math.sqrt(.16*.1))<1e-6);
    console.log('Bus sum · Chrome AudioWorklet OK',result);
    await page.evaluate(async()=>{
      const {busEditor}=await import('./js/compressione.js');
      const tracks=[{id:'one',bus:'music'},{id:'two',bus:'music'}];
      const arr={tracks,buses:{music:{hp:30}}};
      window.calls=[];
      const actions={apply(label,fn){window.after=fn(structuredClone(arr));}};
      const audio={previewBus(name,cfg){window.calls.push([name,cfg?.ratio ?? (cfg===null?'A':'reset')]);}};
      const store={state:{model:{arr}},services:{actions,audio}};
      const dialog=document.createElement('dialog');
      document.body.appendChild(dialog);
      busEditor(dialog,store,[tracks[0]],arr,false);
      dialog.showModal();
    });
    const button=name=>page.getByRole('button',{name,exact:true});
    await page.locator('summary').click();
    await button('Includi anche two').waitFor();
    assert.equal(await button('B · Compressa').count(),0);
    await button('Includi anche two').click();
    await button('A · Diretta').click();
    await page.getByLabel('Rapporto').fill('4');
    await button('Tieni B su music').click();
    const [calls,bus]=await page.evaluate(()=>[window.calls,window.after.buses.music]);
    assert.deepEqual(calls,[['music','A'],['music',4],['music','reset']]);
    assert.deepEqual(bus,{hp:30,compressor:{ratio:4,threshold_db:-18,attack_ms:20,release_ms:120}});
    console.log('Bus editor · opt-in, A/B, commit OK');
  } finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
