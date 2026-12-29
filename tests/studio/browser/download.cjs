// Exercise a real package in Chromium's temporary origin-private storage.
// No access to the user's Desktop, microphone or existing installation.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const {createServer}=require('node:http');
const {createReadStream,readFileSync}=require('node:fs');
const {once}=require('node:events');
const publicOrigin='https://rocciamcp.com/';

// Avoid pushing a base64-encoded installation archive through the browser's
// debugging channel. Exercise a normal streaming download in local QA too.
async function run(page,origin) {
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  if(process.env.SHOWCASE_ROOT) await page.route('**/*',route=>{
    const loc=new URL(route.request().url()),root=path.resolve(process.env.SHOWCASE_ROOT);
    const file=path.resolve(root,'.'+decodeURIComponent(loc.pathname==='/'?'/index.html':loc.pathname));
    if(loc.origin+'/'!==origin || !file.startsWith(root+path.sep)) return route.abort();
    if(loc.pathname==='/Roccia%20MCP.zip') return route.continue();
    if(loc.pathname==='/js/portal.js') {
      const body=readFileSync(file,'utf8').replace(publicOrigin+'Roccia%20MCP.zip',origin+'Roccia%20MCP.zip');
      return route.fulfill({body,contentType:'text/javascript'});
    }
    return route.fulfill({path:file});
  });
  await page.addInitScript(()=>{
    window.showDirectoryPicker=async options=>{
      if(window.cancelPicker) throw new DOMException('Cancel','AbortError');
      if(options.startIn!=='desktop' || options.mode!=='readwrite') throw Error('Expected Desktop');
      return navigator.storage.getDirectory();
    };
  });
  await page.goto(origin+'?check=download'+Date.now());
  const start=page.locator('#avvio [data-az=scarica]');
  await start.waitFor();
  assert.equal(await start.getAttribute('download'),'Roccia MCP.zip');
  const actions=page.locator('#avvio .king-actions > *');
  const italian=await page.locator('html').getAttribute('lang')==='it';
  const initial=italian?['Apri cartella ↗','Scarica MCP ↓']:['Open folder ↗','Download MCP ↓'];
  assert.deepEqual(await actions.allTextContents(),initial);
  await page.evaluate(()=>window.cancelPicker=true);
  for(const button of [page.locator('#avvio [data-az=usa]'),start]) {
    await button.click();
    assert.deepEqual(await actions.allTextContents(),initial);
    assert.equal(await page.locator('#avvio .king-next').innerText(),'');
    assert(await page.locator('#avvio [data-az=usa]').isEnabled());
  }
  await page.evaluate(()=>window.cancelPicker=false);
  await start.click();
  const linked=page.locator('#avvio .av-brano, #avvio .king-linked');
  try { await linked.first().waitFor({timeout:100000}); }
  catch(e) { console.error(errors,await page.locator('#avvio').innerText().catch(()=>null)); throw e; }
  const result=await page.evaluate(async()=>{
    const parent=await navigator.storage.getDirectory();
    const root=await parent.getDirectoryHandle('Roccia MCP');
    const engine=await root.getDirectoryHandle('motore');
    for(const dir of ['progetti','suoni-miei','.studio']) await root.getDirectoryHandle(dir);
    for(const f of ['Roccia MCP.html','AGENTS.md','CLAUDE.md','LEGGIMI.md']) await root.getFileHandle(f);
    const index=JSON.parse(await (await (await engine.getFileHandle('libreria.json')).getFile()).text());
    for(const {file} of index.suoni) {
      const parts=file.split('/'), name=parts.pop();
      let d=root;
      for(const part of parts) d=await d.getDirectoryHandle(part);
      if(!(await (await d.getFileHandle(name)).getFile()).size) throw Error(file);
    }
    return index.suoni.length;
  });
  assert(result>0);
  assert.equal(await start.count(),0);
  await page.locator('#avvio .king-linked').waitFor();
  assert.equal(await page.locator('#avvio .king-location').count(),0);
  assert.equal(await page.locator('#avvio [data-az=usa]').textContent(),initial[0]);
  assert.deepEqual(errors,[]);
  console.log('Desktop package opened with',result,'playable starter files');
}
(async()=>{
  const browser=await chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'});
  let server;
  try {
    let origin=publicOrigin;
    if(process.env.SHOWCASE_ROOT) {
      server=createServer((req,res)=>{
        if(req.method!=='GET'||req.url!=='/Roccia%20MCP.zip') return res.writeHead(404).end();
        const stream=createReadStream(path.resolve(process.env.SHOWCASE_ROOT,'Roccia MCP.zip'));
        stream.on('error',()=>res.destroy());
        res.setHeader('content-type','application/zip');
        stream.pipe(res);
      });
      server.listen(0,'127.0.0.1');
      await once(server,'listening');
      origin='http://127.0.0.1:'+server.address().port+'/';
    }
    await run(await browser.newPage(),origin);
  } finally {server?.close(); await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
