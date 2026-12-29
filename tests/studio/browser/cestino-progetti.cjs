// Exercise the real Studio UI and folder adapter in a disposable, origin-private
// Chromium filesystem. The picker can never select a directory on the host.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const root=path.resolve(__dirname,'../../../src/roccia_music/studio/web');
const origin='https://studio.test';

async function seed(page) {
  await page.evaluate(async()=>{
    const root=await navigator.storage.getDirectory();
    async function put(file,body) {
      const parts=file.split('/'), name=parts.pop();
      let d=root;
      for(const part of parts) d=await d.getDirectoryHandle(part,{create:true});
      const w=await (await d.getFileHandle(name,{create:true})).createWritable();
      await w.write(body);
      await w.close();
    }
    const manifest=title=>JSON.stringify({schema:'roccia.project/1',title,created:'2026-03-01T10:00:00Z'});
    await put('suoni-miei/originale.wav',new Uint8Array([0,24,16,128,255]));
    await put('progetti/appunti/testo.txt','Nessun progetto');
    await put('progetti/aria/project.json',manifest('Aria'));
    await put('progetti/aria/arrangements/v1.json',JSON.stringify({
      schema:'roccia.arrangement/1',title:'Aria',bpm:100,bars:4,tracks:[],sounds:{},sections:{parte:[0,4]},
    }));
    await put('progetti/aria/parts/test.wav',new Uint8Array([3,5,0,8,255]));
    await put('progetti/aria/renders/v1/stems/part.wav',new Uint8Array([1,0,9,92]));
    await put('progetti/aria/NOTES.md','');
    // One playable note makes Azioni available. Silence is enough for the decoder.
    const wav=new Uint8Array(172),pcm=new DataView(wav.buffer);
    for(const [offset,label] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']]) wav.set(new TextEncoder().encode(label),offset);
    for(const [offset,value] of [[4,164],[16,16],[24,24000],[28,48000],[40,128]]) pcm.setUint32(offset,value,true);
    for(const [offset,value] of [[20,1],[22,1],[32,2],[34,16]]) pcm.setUint16(offset,value,true);
    await put('progetti/stella/project.json',manifest('Stella'));
    await put('progetti/stella/parts/tick.wav',wav);
    await put('progetti/stella/arrangements/v1.json',JSON.stringify({
      schema:'roccia.arrangement/1',title:'Stella',bpm:92,bars:1,sections:{parte:[0,1]},
      tracks:[{id:'tick',sound:'tick',bus:'music',parts:[{hits:[[0,0,.5]]}]}],sounds:{tick:{file:'parts/tick.wav'}},
    }));
    await put('progetti/idea/project.json',manifest('Idea'));
    await put('progetti/idea/references/idea-1.wav',new Uint8Array([255,14,100,0,254]));
    const songs=await root.getDirectoryHandle('progetti');
    const idea=await songs.getDirectoryHandle('idea');
    await idea.getDirectoryHandle('arrangements',{create:true});
  });
}

// Keep every byte of the fixtures in the comparison, including the empty
// arrangement directory of the voice idea. Ignore volatile Studio logs.
async function inventory(page) {
  return page.evaluate(async()=>{
    const root=await navigator.storage.getDirectory();
    async function tree(dir) {
      const files={};
      for await(const [name,handle] of dir.entries()) {
        files[name]=handle.kind==='directory' ? await tree(handle)
          : Array.from(new Uint8Array(await (await handle.getFile()).arrayBuffer()));
      }
      return files;
    }
    const studio=await root.getDirectoryHandle('.studio');
    const bin=await studio.getDirectoryHandle('cestino-progetti').catch(err=>{
      if(err.name!=='NotFoundError') throw err;
      return null;
    });
    return {
      songs:await tree(await root.getDirectoryHandle('progetti')),
      library:await tree(await root.getDirectoryHandle('suoni-miei')),
      trash:bin ? await tree(bin) : {},
    };
  });
}

async function swipe(page,row) {
  const song=row.locator('.av-brano');
  await song.scrollIntoViewIfNeeded();
  const r=await song.boundingBox();
  assert(r && r.width>300);
  const x=r.x+r.width*.7,y=r.y+r.height/2;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x-180,y,{steps:10});
  await page.mouse.up();
  assert.equal(await row.locator('.av-opzioni').getAttribute('aria-expanded'),'true');
  await row.locator('button[data-trash-project]').click();
}

async function run(page) {
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{ if(m.type()==='error') errors.push(m.text().slice(0,200)); });
  page.setDefaultTimeout(10000);
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    const file=path.resolve(root,'.'+(url.pathname==='/'?'/index.html':url.pathname));
    if(url.origin!==origin || !file.startsWith(root+path.sep)) return route.abort();
    return route.fulfill({path:file});
  });
  await page.addInitScript(()=>{ window.showDirectoryPicker=()=>navigator.storage.getDirectory(); });
  await page.goto(origin);
  await seed(page);
  await page.locator('#avvio [data-az=usa]').click();

  const row=slug=>page.locator('.av-progetto').filter({has:page.locator('.av-brano[data-p="progetti/'+slug+'"]')});
  const modal=page.locator('dialog[open]').filter({has:page.locator('[data-confirm-trash]')});
  const confirm=async title=>{
    await modal.waitFor();
    assert.match(await modal.innerText(),new RegExp(title,'i'));
    await modal.locator('[data-confirm-trash]').click();
    await modal.waitFor({state:'hidden'}).catch(async error=>{
      console.error(await modal.innerText().catch(()=>null));
      throw error;
    });
  };
  await row('idea').waitFor();
  await row('aria').waitFor();
  const before=await inventory(page);
  assert.deepEqual(before.trash,{});
  await swipe(page,row('aria'));
  await modal.locator('[data-cancel-trash]').click();
  await modal.waitFor({state:'hidden'});
  assert.deepEqual(await inventory(page),before);
  await row('idea').waitFor();

  // Inside the versions page the only version is protected, but the explicit
  // project action can still remove the whole project after confirmation.
  const options=row('aria').locator('.av-opzioni');
  if(await options.getAttribute('aria-expanded')==='true') await row('aria').locator('.av-brano').click();
  await options.click();
  await row('aria').locator('button[data-trash-project]').waitFor();
  await row('aria').locator('.av-brano').focus();
  await page.keyboard.press('Escape');
  assert.equal(await options.getAttribute('aria-expanded'),'false');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await options.getAttribute('aria-expanded'),'true');
  await page.keyboard.press('Escape');
  await row('aria').locator('.av-brano').hover();
  await page.mouse.wheel(120,0);
  await row('aria').locator('button[data-trash-project]').waitFor();
  const label=await row('aria').locator('.b-titolo').boundingBox();
  assert(label.width>40 && label.x>=(await row('aria').boundingBox()).x);
  await page.mouse.wheel(-120,0);
  await row('aria').locator('.av-opzioni[aria-expanded=false]').waitFor();
  await row('aria').locator('.av-brano').click();
  await page.locator('.av-storia button[data-trash-project]').click();
  await confirm('Aria');
  await row('idea').waitFor();
  assert.equal(await page.locator('#avvio .av-brano').count(),2);
  const {aria,stella,idea,appunti}=before.songs;
  const {library}=before;
  const first=await inventory(page);
  assert.deepEqual(first.songs,{stella,idea,appunti});
  assert.deepEqual(Object.values(first.trash),[aria]);

  // A move method can be visible on local directories without being usable.
  await page.evaluate(()=>{ Object.defineProperty(FileSystemDirectoryHandle.prototype,'move',{value:async()=>{
    throw new DOMException("Failed to execute 'move' on 'FileSystemHandle': Failed to perform Safe Browsing check.",'AbortError');
  }}); });
  await row('stella').locator('.av-brano').click();
  await page.locator('.av-storia .av-versione').click();
  await page.locator('#avvio').waitFor({state:'hidden'});
  await page.locator('#alto .hud-versione').waitFor();
  await page.keyboard.press('Shift+A');
  await page.locator('dialog.azioni [data-trash-project]').click();
  await confirm('Stella');
  await row('idea').waitFor();
  assert.equal(await page.locator('#avvio .av-brano').count(),1);
  const remaining=await inventory(page);
  assert.deepEqual(remaining.songs,{idea,appunti});
  assert.equal(Object.keys(remaining.trash).length,2);
  assert.deepEqual(Object.values(remaining.trash).filter(t=>t.parts?.['tick.wav']),[stella]);

  // An empty project with a saved voice idea has no version picker.
  await row('idea').locator('.av-brano').click();
  await page.locator('.hud-trash-project[data-trash-project]').click();
  await modal.locator('[data-cancel-trash]').click();
  await modal.waitFor({state:'hidden'});
  assert.deepEqual(await inventory(page),remaining);
  await page.locator('#alto .hud-brand').click();
  await row('idea').waitFor();
  await swipe(page,row('idea'));
  await confirm('Idea');
  const empty=page.locator('#avvio .king-linked');
  await empty.waitFor();
  assert.equal(await page.locator('.king-location,.av-brano').count(),0);
  const after=await inventory(page);
  assert.deepEqual(after.songs,{appunti});
  assert.deepEqual(after.library,library);
  const trash=Object.values(after.trash);
  assert.equal(trash.length,3);
  assert.deepEqual(trash.filter(entry=>entry.parts?.['tick.wav']),[stella]);
  assert.deepEqual(trash.filter(entry=>entry.references),[idea]);
  assert.deepEqual(trash.filter(entry=>entry.renders),[aria]);

  // A fresh scan may not surface the project manifests in the recycle bin.
  await page.reload();
  await empty.waitFor();
  assert.equal(await page.locator('.king-location,.av-brano').count(),0);
  assert.deepEqual(await inventory(page),after);
  assert.deepEqual(errors,[]);
  console.log('Studio project trash OK — swipe, cancel, versions, actions, voice idea, complete backup and reload');
}

(async()=>{
  const executablePath=process.env.CHROMIUM || process.env.CHROME_PATH;
  const browser=await chromium.launch({...(executablePath?{executablePath}:{channel:'chrome'}),args:['--mute-audio']});
  try { await run(await browser.newPage({locale:'it-IT',viewport:{width:1440,height:900},reducedMotion:'reduce'})); }
  finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});
