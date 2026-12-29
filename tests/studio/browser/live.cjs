// Driver for live.py. stdout transports MCP calls, diagnostics go to stderr.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const readline = require('node:readline');
const {chromium} = require('playwright');
const lines = readline.createInterface({input: process.stdin})[Symbol.asyncIterator]();
const receive = async () => JSON.parse((await lines.next()).value);
async function invoke(name, args) {
  console.log(JSON.stringify([name,args]));
  const result = await receive();
  assert.ok(result.ok, JSON.stringify(result));
  return result;
}

// Mirror actual MCP outputs into a private, disposable browser directory.
// Chrome supplies its File System Access implementation. Only its picker is replaced.
async function mirror(page, root, paths, remove) {
  const files = paths.map(p => [p,fs.readFileSync(path.join(root,p)).toString('base64')]);
  await page.evaluate(async ({files,remove}) => {
    const dir = await navigator.storage.getDirectory();
    window.showDirectoryPicker = async () => dir;
    async function apply(p, contents) {
      let parent = dir;
      const parts = p.split('/'), name = parts.pop();
      for (const part of parts) parent = await parent.getDirectoryHandle(part,{create:true});
      if (contents === undefined) return parent.removeEntry(name);
      const file = await parent.getFileHandle(name,{create:true});
      const stream = await file.createWritable();
      await stream.write(Uint8Array.from(atob(contents),c => c.charCodeAt(0)));
      await stream.close();
    }
    for (const [file,contents] of files) await apply(file,contents);
    if (remove) await apply(remove);
  },{files,remove});
}

async function main() {
  const {url,root,folder,fixtures} = await receive();
  const timeline=process.env.STUDIO_TIMELINE==='1';
  const standalone=folder && process.env.STUDIO_HTML;
  const chrome = await chromium.launch({channel:'chrome', args:['--mute-audio']});
  const page = await chrome.newPage({locale:'it-IT',viewport:{width:Number(process.env.STUDIO_WIDTH || 1440),height:900}});
  page.setDefaultTimeout(7500);
  const errors = [];
  page.on('pageerror', e => { console.error(e); errors.push(e.message); });
  page.on('response', r => {
    const url = new URL(r.url());
    if (r.status() >= 400) errors.push([r.status(),url.pathname,url.searchParams.get('p')]);
  });
  let loads = 0;
  page.on('load', () => loads++);
  let stage;
  const observe = async (label, check) => {
    stage = label;
    const start = Date.now();
    await check();
    console.error(label, Date.now()-start, 'ms');
  };
  try {
    const personal = 'suoni-miei/loops/indice.json';
    const relative = p => path.relative(root,p).split(path.sep).join('/');
    const call = async (name,args) => {
      const result = await invoke(name,args);
      if (folder && name==='project_new') await mirror(page,root,[relative(result.paths.project_json)]);
      if (folder && name==='studio_live') await mirror(page,root,[relative(result.path)],
        args.action==='commit' ? relative(args.project_dir)+'/arrangements/live.json' : undefined);
      if (folder && name==='cinematic_sound') await mirror(page,root,[relative(result.file),personal]);
      return result;
    };
    console.error(folder ? 'File System Access' : 'HTTP');
    if (standalone) {
      // Chrome's private file system needs a regular origin. Also check the
      // file URL itself before using the same bytes with a disposable picker.
      await page.goto(require('node:url').pathToFileURL(standalone).href);
      await page.locator('#avvio [data-az=usa]').waitFor();
      assert.equal(await page.locator('.showcase,#alto .hud-vinile').count(),0);
      loads=0;
      await page.route(new URL(url).origin+'/',route=>route.fulfill({contentType:'text/html',path:standalone}));
    }
    await page.goto(folder ? new URL(url).origin : url);
    if (folder) {
      await mirror(page,root,['motore/libreria.json',personal,'.studio/richieste.json',...fixtures]);
      await page.locator('[data-az=usa]').click();
    }
    await page.locator('#avvio.av-brani .king-linked').waitFor();
    const {project_dir} = await call('project_new', {name:'Prova Vega',bpm:112,language:'it',parent_dir:path.join(root,'progetti')});
    const card = page.locator('.av-brano[data-az=segui]',{hasText:'PROVA VEGA'});
    await observe('empty project', () => card.waitFor());
    assert.equal(await page.locator('#claude .blu,.cl-richiesta,.cl-risposta').count(),0);
    if (!timeline) {
      await card.click();
      await page.locator('#avvio').waitFor({state:'hidden'});
    }
    await page.evaluate(async standalone=>{
      window.studioStore=(await import(standalone?'loops/store.js':'./js/store.js')).store;
    },!!standalone);
    const draft = args => call('studio_live',{project_dir,...args});
    const step = async (revision,message) => {
      await observe(message, () => page.waitForFunction(rev=>{
        const el=document.querySelector('.hud-numero');
        return el?.offsetWidth && el.textContent.endsWith('LIVE '+rev) && document.querySelector('#avvio').hidden;
      },revision));
      assert.equal(await page.locator('.hud-salva').isVisible(),false);
      assert.ok((await page.locator('.hud-titolo').getAttribute('title')).includes(message));
    };
    const events = () => page.evaluate(async () => {
      const store=window.studioStore;
      return store.state.model.tracks.map(t=>[t.id,t.events.map(e=>[e.bar,e.step,e.note])]);
    });
    const kick = 'Cassa sul primo movimento', bass = 'Aggiunto il basso';
    const a = await draft({expected_revision:0,patch:{bars:4,sections:{loop:[0,4]},
      meta:{roccia_scene:{loop:{title:'Giro',color:'#fca544'}}},
      sounds:{kick:{file:'starter:drums/kick/roccia-hardtekk-kick-hard-g1',root_midi:31}}},
      tracks:[{id:'kick',sound:'kick',bus:'drums'}],hits:{kick:[[0,0,.8,31,2]]},message:kick});
    await step(a.revision,kick);
    assert.deepEqual(await events(),[['kick',[[0,0,31]]]]);
    await page.locator('.hud-play').click();
    await page.waitForFunction(async () => window.studioStore.state.playing);
    const b = await draft({expected_revision:a.revision,
      patch:{sounds:{bass:{file:'starter:bass/misc/roccia-hardtekk-bass-808-g1',root_midi:31}}},
      tracks:[{id:'bass',sound:'bass',bus:'bass'}],hits:{kick:[[0,8,.7,31,2]],bass:[[1,4,.9,36,3]]},message:bass});
    await step(b.revision,bass);
    const score = [['kick',[[0,0,31],[0,8,31]]],['bass',[[1,4,36]]]];
    assert.deepEqual(await events(),score);
    assert.equal(await page.evaluate(async ()=>window.studioStore.state.playing),true);
    let last=b;
    const stress=timeline && process.env.STUDIO_STRESS==='1';
    if (stress) {
      // Many quiet test impulses, spread over a minute of score data.
      const tracks=Array.from({length:30},(_,i)=>({
        id:'meter_'+i,bus:'drums',sound:'kick',gain_db:-48,parts:[{
          hits:Array.from({length:128},(_,j)=>[j>>1,(i+j*8)%16,0.1,31,1])
        }]
      }));
      last=await draft({expected_revision:last.revision,patch:{bars:64,sections:{loop:[0,64]}},tracks,message:'32 tracce'});
      await step(last.revision,'32 tracce');
      assert.equal((await events()).length,32);
    }
    if (timeline) {
      await page.evaluate(()=>{
        window.frameGaps=[];
        let last=performance.now();
        requestAnimationFrame(function tick(t){
          window.frameGaps.push(t-last);last=t;
          requestAnimationFrame(tick);
        });
      });
      for(let i=0;i<10;i++) {
        const message='Passo '+i;
        last=await draft({expected_revision:last.revision,patch:{title:'Prova '+i},
          ...(stress?{hits:{meter_0:[[62,i,.1,31,1]]}}:{}),message});
        if (i===9 || i<3) await step(last.revision,message);
      }
      const timing=await page.evaluate(()=>{
        const frames=window.frameGaps.sort((a,b)=>a-b);
        return {playing:window.studioStore.state.playing,title:window.studioStore.state.model.title,
          frames:frames.length,p95:frames[Math.floor(frames.length*.95)],max:frames.at(-1)};
      });
      console.error('burst during playback',timing);
      assert.equal(timing.playing,true);
      assert.equal(timing.title,'Prova 9');
    }
    await page.locator('.hud-play').click();
    const commit = await draft({expected_revision:last.revision,action:'commit'});
    assert.equal(commit.version,'v1');
    await observe('commit', () => page.waitForFunction(()=>document.querySelector('.hud-numero')?.textContent==='V1'));
    const saved=await events();
    assert.deepEqual(saved.slice(0,2),score);
    if(stress) assert.equal(saved[2][1].length,138);
    assert.ok(await page.locator('.hud-salva').isVisible());
    assert.equal(await page.locator('#alto .hud-vinile,.t9-rows,.t10-map>button,.cl-blocco.blu').count(),0);
    if (timeline) {
      assert.equal(loads,1);
      assert.deepEqual(errors,[]);
      if(process.env.STUDIO_SHOT) await page.screenshot({path:process.env.STUDIO_SHOT});
      return;
    }
    await page.locator('[data-v=costellazione]').click();
    await page.locator('[data-act=lens]').click();
    await page.locator('[data-act=scope][data-filter=mine]').click();
    await page.locator('[data-act=more][aria-expanded=false]').click();
    const star = await call('cinematic_sound',{name:'Vega Growl',kind:'growl',duration_s:1,seed:77,root_midi:36});
    const row = page.locator('.cs-details .cs-r[data-ref="'+star.ref+'"]');
    await observe('star in open library', () => row.waitFor());
    await row.locator('[data-act=details]').click();
    await page.locator('.imp-design summary').click();
    const info = page.locator('.imp-design pre');
    await info.waitFor();
    assert.match(await info.innerText(), /"seed": 77/);
    const decoded = await page.evaluate(async ref => {
      const store=window.studioStore;
      const data = await store.services.api.readSound(ref);
      const audio = await new OfflineAudioContext(2,48000,48000).decodeAudioData(data);
      return [audio.numberOfChannels,audio.length,audio.getChannelData(0).some(v => Math.abs(v) > 0.01)];
    },star.ref);
    assert.deepEqual(decoded,[2,48000,true]);
    const preview = await call('studio_constellation',{project_dir,base:'v1',mode:'single',tracks:['bass'],seed:star.ref});
    assert.equal(preview.saved,false);
    assert.equal(preview.changes[0].id,'bass');
    console.error('Recipe, stereo PCM and MCP bass replacement validated');
    assert.equal(loads,1);
    assert.deepEqual(errors,[]);
  } catch(e) {
    console.error('stage',stage,(await page.locator('body').innerText()).slice(0,1700));
    throw e;
  } finally { await chrome.close(); }
}

main().then(()=>process.exit(0),e=>{ console.error(e); process.exit(1); });
