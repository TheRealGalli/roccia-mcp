// Exercise a real package in Chromium's temporary origin-private storage.
// No access to the user's Desktop, microphone or existing installation.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const origin='https://rocciamcp.com/';
async function run(page) {
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  if(process.env.SHOWCASE_ROOT) await page.route('**/*',route=>{
    const loc=new URL(route.request().url()),root=path.resolve(process.env.SHOWCASE_ROOT);
    const file=path.resolve(root,'.'+decodeURIComponent(loc.pathname==='/'?'/index.html':loc.pathname));
    if(loc.origin+'/'!==origin || !file.startsWith(root+path.sep)) return route.abort();
    return route.fulfill({path:file});
  });
  await page.addInitScript(()=>{
    window.showDirectoryPicker=async options=>{
      if(options.startIn!=='desktop' || options.mode!=='readwrite') throw Error('Expected Desktop');
      return navigator.storage.getDirectory();
    };
  });
  await page.goto(origin+'?check=download'+Date.now());
  const start=page.locator('#avvio [data-az=scarica]');
  await start.waitFor();
  assert.equal(await start.getAttribute('download'),'Roccia MCP.zip');
  await start.click();
  const linked=page.locator('#avvio .av-brano, #avvio .av-vuoto');
  try { await linked.first().waitFor({timeout:100000}); }
  catch(e) { console.error(await page.locator('#avvio').innerText()); throw e; }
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
  await page.locator('#avvio [data-az=installa]').waitFor();
  assert.deepEqual(errors,[]);
  console.log('Desktop package opened with',result,'playable starter files');
}
(async()=>{
  const browser=await chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'});
  try {await run(await browser.newPage());} finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
