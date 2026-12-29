// Exercise search and keyboard selection with the actual Studio styles.
const {chromium}=require('playwright');
const path=require('node:path');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../../../src/roccia_music/studio/web');
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM || undefined,args:['--mute-audio']});
  try {
    for(const width of [1280,360]){
      const page=await browser.newPage({locale:'it-IT',viewport:{width,height:width>400?800:640}});
      await page.route('https://studio.test/**',route=>{
        const file=path.resolve(root,'.'+new URL(route.request().url()).pathname);
        return file.startsWith(root+path.sep)?route.fulfill({path:file}):route.abort();
      });
      await page.goto('https://studio.test/style.css');
      await page.setContent('<link rel="stylesheet" href="/style.css"><aside hidden id="palette"></aside>');
      await page.evaluate(async ()=>{
        const {initPalette}=await import('/js/palette.js');
        const state={model:{tracks:[{id:'pad'}]},project:{versioni:[]},version:'v2',view:'tela',selection:{tracks:['pad']}};
        const actions={diagnose:()=>window.choice='diagnose',masterTrials:()=>window.choice='masters'};
        window.menu=initPalette({el:document.querySelector('#palette'),store:{state,services:{}},actions,views:{tela:{},costellazione:{},scolpisci:{}}});
        window.menu.open();
      });
      const input=page.getByRole('combobox');
      const selected=page.getByRole('option',{selected:true});
      assert.match(await selected.innerText(),/AZIONI SULLA SELEZIONE/);
      assert.equal(await input.getAttribute('aria-activedescendant'),await selected.getAttribute('id'));
      await input.press('ArrowDown');
      assert.match(await selected.innerText(),/LIBRERIA/);
      assert.equal(await input.getAttribute('aria-activedescendant'),await selected.getAttribute('id'));
      assert.ok(await page.locator('.pal-gruppo').count()>=3);
      assert.ok(await page.locator('.pal').evaluate(el=>el.scrollWidth<=el.clientWidth));
      if(process.env.MENU_SHOTS) await page.screenshot({path:path.join(process.env.MENU_SHOTS,'menu'+width+'.png')});
      for (const [q,choice] of [['diagnosi','diagnose'],['potente','masters']]) {
        await input.fill(q);
        assert.equal(await page.locator('.pal-gruppo').count(),0);
        await input.press('Enter');
        assert.equal(await page.evaluate(()=>window.choice),choice);
        assert.equal(await input.count(),0);
        await page.evaluate(()=>window.menu.open());
      }
      await input.press('Escape');
      assert.equal(await input.count(),0);
      await page.close();
      console.log('Palette OK',width);
    }
  } finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
