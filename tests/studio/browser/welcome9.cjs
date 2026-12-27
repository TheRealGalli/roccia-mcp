// Local Studio entrance. No access to the real clipboard, downloads or music.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const root=path.resolve(__dirname,'../../../src/roccia_music/studio/web');
const origin='https://studio.test';

async function run(page) {
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(5000);
  await page.route('**/*',route=>{
    const loc=new URL(route.request().url()), file=path.resolve(root,'.'+loc.pathname);
    if(loc.origin!==origin || (file!==root && !file.startsWith(root+path.sep))) return route.abort();
    if(loc.pathname==='/') return route.fulfill({contentType:'text/html',body:
      '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/welcome9.css"><section id="avvio"></section>'});
    return route.fulfill({path:file});
  });
  await page.goto(origin);
  await page.evaluate(async()=>{
    const {initFolder}=await import('/js/folder.js');
    let change;
    const store={state:{projects:[]},services:{api:{portal:true,mode:'cartella'}},on:(_,fn)=>change=fn};
    const actions={
      toast(message){window.toast=message;},
      async setupFolder(){
        store.state.folder={configurata:true,esiste:true,path:'/Users/private/Custom path/Roccia MCP'};
        store.state.status={browser:'ok'};
      },
      async afterFolder(){welcome.showProjects();},
      async refreshAI(){window.refreshed=true;},
      async openProject(p){window.opened=p;}
    };
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{
      if(window.deny) throw Error('Clipboard disabled');
      window.written=text;
    }}});
    window.projectArrived=()=>{
      store.state.projects=[{p:'progetti/sole',titolo:'Sole',schema:'roccia.project/1',versioni:0}];
      change(['projects']);
    };
    window.welcome=initFolder({store,actions,el:document.querySelector('#avvio')});
    welcome.showFolder();
    await document.fonts.ready;
  });
  const control=az=>page.locator('[data-az="'+az+'"]').first();
  const current=page.locator('.king-steps [aria-current=step]');
  const checkWidth=async()=>{
    assert(await page.locator('#avvio').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  };
  const capture=async name=>{
    if(process.env.WELCOME_SCREENSHOTS) await page.screenshot({path:'build/welcome9-'+name+'.png'});
  };
  await checkWidth();
  await capture('initial');
  for(const width of [320,390,691,850,1024,1440,1920,1280]) {
    await page.setViewportSize({width,height:800});
    await checkWidth();
  }
  assert.match(await current.textContent(),/Cartella/);
  const first=await control('esempio').textContent();
  await control('precedente').click();
  assert.notEqual(await control('esempio').textContent(),first);
  await control('successiva').click();
  assert.equal(await control('esempio').textContent(),first);

  await control('copia-idea').click();
  assert.match(await page.evaluate(()=>window.written),/project_new.*studio_live.*studio_inspect.*studio_diagnose/);
  assert.match(await current.textContent(),/Cartella/);
  assert.equal(await page.locator('.king-steps .done').count(),1);
  await control('usa').click();
  await page.locator('.av-vuoto').waitFor();
  assert.match(await current.textContent(),/Progetto/);
  await capture('linked');
  await control('aggiorna').click();
  assert.equal(await page.evaluate(()=>window.refreshed),true);
  assert.match(await page.locator('.king-start [role=status]').textContent(),/Nessun progetto/);
  await control('installa').click();
  assert.doesNotMatch(await page.evaluate(()=>window.written),/project_new|private|Custom path/);
  assert.match(await current.textContent(),/Copia idea/);

  await control('scrivi').click();
  const field=page.locator('.king-writer textarea');
  const apply=page.locator('[data-apply]');
  assert(await apply.isDisabled());
  await page.locator('[data-fill]').click();
  assert((await field.inputValue()).length>0);
  const draft='Inizia con un pianoforte. </textarea><img id="unsafe"> Poi entra la cassa.';
  await field.fill(draft);
  await page.locator('.king-writer summary').click();
  const preview=await page.locator('.king-writer pre').textContent();
  assert(preview.startsWith(draft));
  assert.doesNotMatch(preview,/undefined|private|Custom path/);
  await capture('writer');
  await apply.click();
  assert.equal(await page.evaluate(()=>window.written),preview);
  assert.equal(await page.locator('#unsafe').count(),0);
  assert.match(await current.textContent(),/Progetto/);

  await page.setViewportSize({width:390,height:780});
  await checkWidth();
  await capture('mobile');
  await control('successiva').click();
  assert.match(await current.textContent(),/Copia idea/);
  await page.evaluate(()=>window.deny=true);
  await control('copia-idea').click();
  const fallback=page.locator('dialog[open] textarea[readonly]');
  assert.match(await fallback.inputValue(),/studio_live/);
  assert(await fallback.evaluate(t=>t.selectionStart===0 && t.selectionEnd===t.value.length));
  await page.keyboard.press('Escape');
  assert.match(await current.textContent(),/Copia idea/);
  await control('scrivi').click();
  assert.equal(await field.inputValue(),draft);
  await field.fill('Una nuova idea');
  await page.evaluate(()=>{window.projectArrived(); window.projectArrived();});
  assert.equal(await field.inputValue(),'Una nuova idea');
  await page.keyboard.press('Escape');
  await page.locator('.av-brano').waitFor();
  await page.setViewportSize({width:1024,height:700});
  await checkWidth();
  await capture('recent');
  await page.locator('.av-brano').click();
  assert.equal(await page.evaluate(()=>window.opened),'progetti/sole');
  await page.evaluate(()=>window.welcome.hide());
  assert.deepEqual(errors,[]);
  console.log('Welcome • navigation, first steps, custom draft, clipboard fallback, project updates and narrow layout OK');
}

(async()=>{
  const browser=await chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'});
  try {await run(await browser.newPage({viewport:{width:1280,height:800},reducedMotion:'reduce'}));}
  finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
