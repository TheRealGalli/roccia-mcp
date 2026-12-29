// Run after scripts/showcase is bundled. No server, desktop folder or mic needed.
// Optional SHOWCASE_ROOT points at the extracted website. CHROME_PATH can select a local Chromium executable.
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const {chromium}=require('playwright');

const root=path.resolve(process.env.SHOWCASE_ROOT||path.join(__dirname,'../../../src/roccia_music/studio/web'));
const site='https://studio.test/';
async function test(page) {
  const errors=[];
  page.on('pageerror',e=>errors.push(String(e)));
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    const file=path.resolve(root,'.'+(url.pathname==='/'?'/index.html':url.pathname));
    if(url.origin+'/'!==site||!file.startsWith(root+path.sep)||!fs.existsSync(file)) {
      errors.push('Missing local asset '+url.pathname);
      return route.abort();
    }
    return route.fulfill({path:file});
  });
  // The published CSP forbids eval inside page.waitForFunction.
  async function until(fn, arg) {
    const end=Date.now()+15000;
    while(Date.now()<end) {
      if(await page.evaluate(fn,arg)) return;
      await page.waitForTimeout(60);
    }
    throw Error('Timed out waiting for '+fn+' '+arg+' '+errors.join(', '));
  }
  const stage=page.locator('.sc-stage'), orbit=page.locator('.sc-orbit');
  const active=index=>until(i=>Number(document.querySelector('.sc-stage')?.dataset.index)===i,index);
  const state=status=>until(s=>document.querySelector('.sc-stage')?.dataset.state===s,status);
  const clock=()=>stage.evaluate(el=>Number(el.dataset.position));
  const move=index=>page.evaluate(i=>{
    const el=document.querySelector('#supercastle'), holder=document.querySelector('#presentazione');
    const span=el.offsetHeight-document.querySelector('.sc-stage').offsetHeight;
    holder.scrollTop=el.offsetTop+(i+.5)*span/4;
  },index);

  // A phone keeps only the help entry, even when rotated past the desktop breakpoint.
  await page.goto(site);
  const help=page.locator('.sc-head [data-az=come]');
  for (const [width,height] of [[390,844],[844,390],[1080,490],[390,844]]) {
    await page.setViewportSize({width,height});
    await help.waitFor();
    assert.equal(await page.locator('.sc-head [data-az=come]').innerText().then(s=>s.trim().toLowerCase()),'come funziona');
    assert.equal(await page.locator('.sc-head [data-az=demo],.sc-head nav span,#avvio [data-az=demo]:visible').count(),0);
  }
  await help.tap();
  await page.locator('dialog.king-guide[open]').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('dialog.king-guide').waitFor({state:'detached'});

  // The actual browser path for an allowed autoplay, including a direct Reel link.
  await page.goto(site+'?demo=1&t=105.882#ferro');
  await active(2);
  await state('playing');
  await until(()=>Number(document.querySelector('.sc-stage').dataset.position)>106.1);
  for(const [width,height] of [[320,568],[568,320],[844,390],[768,1024],[390,844]]){
    await page.setViewportSize({width,height});
    await until(()=>{
      const pos=sel=>document.querySelector(sel).getBoundingClientRect();
      return pos('.sc-orbit').height>100 && Math.abs(pos('.sc-stage').top)<=1
        && pos('.sc-orbit').right<=innerWidth+1 && document.querySelector('.sc-head').inert;
    });
    await active(2);
  }
  for(const i of [3,0,1]) {
    const before=await clock();
    await move(i);
    await active(i);
    await state('playing');
    assert(await clock()>=before);
  }
  await orbit.tap();
  await state('paused');
  await orbit.press('ArrowRight');
  await active(2);
  await state('paused');
  await orbit.tap();
  await state('playing');
  const before=await clock();
  await page.locator('#presentazione').evaluate(el=>el.scrollTop=0);
  await state('paused');
  await until(()=>!document.querySelector('.sc-head').inert);
  await move(0);
  await state('playing');
  await until(previous=>Number(document.querySelector('.sc-stage').dataset.position)>previous,before);

  // Emulate a device that denies resume outside of a trusted gesture.
  await page.addInitScript(()=>{
    window.locked=true;
    window.AudioContext=class extends window.AudioContext {
      get state(){return window.locked?'suspended':super.state;}
      resume(){
        if(window.locked) return Promise.reject(new DOMException('Gesture required','NotAllowedError'));
        return super.resume();
      }
    };
  });
  const requests=[];
  page.on('request',req=>{if(req.url().endsWith('.mp3'))requests.push(req.url());});
  await page.goto(site+'?demo=1');
  await orbit.waitFor({state:'attached'});
  await move(0);
  await state('blocked');
  await move(2);
  await active(2);
  assert.deepEqual(requests,[]);
  await page.evaluate(()=>window.locked=false);
  await orbit.tap();
  await state('playing');
  await until(()=>Number(document.querySelector('.sc-stage').dataset.position)>.35);
  await orbit.press('Escape');
  await state('paused');
  await page.locator('.sc-intro .sc-cta').tap();
  await state('playing');
  await page.evaluate(()=>location.hash='cenere');
  await active(0);
  assert.deepEqual(errors,[]);
}
(async()=>{
  const launch=process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'};
  const browser=await chromium.launch({...launch,args:['--mute-audio','--autoplay-policy=no-user-gesture-required']});
  try {
    const page=await browser.newPage({locale:'it-IT',viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    await page.addInitScript(()=>{
      window.AudioContext=class extends window.AudioContext {
        constructor(options) {super({...options, sinkId:{type:'none'}});}
      };
    });
    await test(page);
    console.log('Showcase mobile OK');
  } finally {await browser.close();}
})().catch(err=>{console.error(err); process.exitCode=1;});
