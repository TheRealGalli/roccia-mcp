// "Idea a voce" from the first press to the handoff to Claude, with a synthetic microphone.
// The real page runs against an in-memory Studio that follows the HTTP contract, then against a browser-private folder.
//   CHROMIUM=<executable> IDEA_SCREENSHOTS=<folder> node tests/studio/browser/idea-voce.cjs
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = path.resolve(__dirname,'../../../src/roccia_music/studio/web');
const origin = 'https://studio.test';
const P = 'progetti/vuota';

// Two seconds of hum, two of clicks. Loud enough for the meter, nothing recognisable.
function microphone() {
  const sr = 48000, n = sr*4, b = Buffer.alloc(44+n*2);
  b.write('RIFF',0); b.writeUInt32LE(36+n*2,4); b.write('WAVEfmt ',8); b.writeUInt32LE(16,16); b.writeUInt16LE(1,20);
  b.writeUInt16LE(1,22); b.writeUInt32LE(sr,24); b.writeUInt32LE(sr*2,28); b.writeUInt16LE(2,32); b.writeUInt16LE(16,34);
  b.write('data',36); b.writeUInt32LE(n*2,40);
  for (let i=0;i<n;i++) {
    const t = i/sr;
    const v = t<2 ? .3*Math.sin(2*Math.PI*220*t) : .7*Math.exp(-(t%.5)*30)*Math.sin(2*Math.PI*90*t);
    b.writeInt16LE(Math.round(v*32000),44+i*2);
  }
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(),'idea-voce-')),'mic.wav');
  fs.writeFileSync(file,b);
  return file;
}

const arrangement = title => ({schema:'roccia.arrangement/1',title,bpm:92,key:'A minor',bars:8,sounds:{kick:{file:'starter:drums/kick.wav',role:'kick'}},
  tracks:[{id:'kick',bus:'drums',sound:'kick',parts:[{from:0,to:8,pattern16:'x...x...x...x...'}],description:'From your voice: kick'},
    {id:'clap',bus:'drums',sound:'kick',parts:[{from:0,to:8,pattern16:'....x.......x...'}],description:'Added: clap'}],end:{bar:8,tail_s:1}});

/** The routes the page uses, in memory. `log` keeps what was asked, `fail` makes the next upload break. */
function studio() {
  const s = {projects:{[P]:{title:'Vuota',versions:{},ideas:[],files:{}}}, jobs:[], requests:[], log:[], fail:0, state:{}};
  const info = p => {
    const x = s.projects[p];
    const versioni = Object.keys(x.versions).map(nome=>({nome,file:'arrangements/'+nome+'.json',modificato:1,titolo:x.title,render:null,prove_effetti:false}));
    return {p,progetto:{schema:'roccia.project/1',title:x.title},versioni,live:null,cestino:[],base:null,finale:null,ultima:versioni.at(-1)?.nome||null,parti:[],note:null};
  };
  s.handle = (method,url,body) => {
    const q = Object.fromEntries(url.searchParams), json = () => JSON.parse(body.toString());
    switch (method+' '+url.pathname.slice(4)) {
      case 'GET /stato': return {cartella:{path:'/x/Roccia MCP',nome:'Roccia MCP',esiste:true,configurata:true},mcp:{versione:'0',pack:[],suoni:0,synth:0},
        capacita:{libreria:true,render:true,valida:true,scolpisci:true,registra:true},interfaccia:{personalizzata:false},avviato_da:'cli'};
      case 'GET /progetti': return {progetti:Object.keys(s.projects).map(p=>({p,schema:'roccia.project/1',titolo:s.projects[p].title,versioni:Object.keys(s.projects[p].versions).length,modificato:1766800000}))};
      case 'POST /progetti': {
        const {nome} = json(), p = 'progetti/'+nome.toLowerCase().replaceAll(' ','-');
        s.log.push(['nuovo',json()]);
        s.projects[p] = {title:nome,versions:{},ideas:[],files:{}};
        return info(p);
      }
      case 'GET /progetto': return s.projects[q.p] ? info(q.p) : null;
      case 'GET /richieste': return {richieste:s.requests};
      case 'GET /stato-studio': return s.state;
      case 'PUT /stato-studio': s.state = json(); return {};
      case 'GET /cambiamenti': return {token:'t',cambiati:[],reset:false};
      case 'GET /lavori': for (const j of s.jobs) if (j.stato==='in corso') j.stato = 'fatto'; else if (j.stato==='in coda') j.stato = 'in corso';
        return {lavori:structuredClone(s.jobs)};
      case 'POST /versione': {
        const {p,arrangement} = json(), nome = 'v'+(Object.keys(s.projects[p].versions).length+1);
        s.projects[p].versions[nome] = arrangement;
        return {nome,file:'arrangements/'+nome+'.json',avvisi:[],modificato:1};
      }
      case 'POST /idea': {
        if (s.fail-- > 0) return {status:500,errore:'disco pieno'};
        const x = s.projects[q.p], n = x.ideas.length+1, row = {n,file:'references/idea-'+n+'.wav',durata_s:3,quando:'2026-12-27T10:00:00'};
        x.files[row.file] = body;
        x.ideas.push({...row,click:q.click ? JSON.parse(q.click) : null,analisi:null,stile:null});
        s.log.push(['idea',q.p,q.click ? JSON.parse(q.click) : null,body]);
        return row;
      }
      case 'GET /idee': return {idee:s.projects[q.p].ideas};
      case 'POST /idea/ascolta':
      case 'POST /idea/bozza':
        s.log.push(['unexpected',url.pathname]);
        return {status:400,errore:'automatic processing not requested'};
      case 'GET /file': {
        const p = Object.keys(s.projects).find(k=>q.p.startsWith(k+'/')), rel = p && q.p.slice(p.length+1);
        const version = rel?.match(/^arrangements\/(v\d+)\.json$/)?.[1];
        return version ? s.projects[p].versions[version] : p && s.projects[p].files[rel] || null;
      }
      default: return method==='GET' ? null : {};
    }
  };
  return s;
}

async function serve(context, s) {
  await context.route('**/*',async route=>{
    const req = route.request(), url = new URL(req.url());
    if (url.origin!==origin) return route.abort();
    if (url.pathname.startsWith('/api/')) {
      if (s.block?.path === url.pathname) await s.block.pending;
      const out = s.handle(req.method(),url,req.postDataBuffer());
      if (Buffer.isBuffer(out)) return route.fulfill({body:out,contentType:'audio/wav'});
      return route.fulfill({status:out===null || out===undefined ? 404 : out.status || 200,json:out || {errore:'non trovato'}});
    }
    const file = path.resolve(root,'.'+(url.pathname==='/' ? '/index.html' : url.pathname));
    if (!file.startsWith(root+path.sep) || !fs.existsSync(file)) return route.fulfill({status:404,body:''});
    return route.fulfill({path:file});
  });
}

async function main() {
  const mic = microphone();
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM || process.env.CHROME_PATH,args:['--mute-audio',
    '--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--use-file-for-fake-audio-capture='+mic,'--autoplay-policy=no-user-gesture-required']});
  try { await exercise(browser); }
  finally {
    await browser.close();
    fs.rmSync(path.dirname(mic),{recursive:true,force:true});
  }
}

async function exercise(browser) {
  const shots = process.env.IDEA_SCREENSHOTS;
  async function open(s, {viewport={width:1440,height:900}, url='/?k=prova', init, reducedMotion}={}) {
    const context = await browser.newContext({locale:'it-IT',viewport,reducedMotion,permissions:['microphone']});
    await serve(context,s);
    const page = last = await context.newPage();
    page.errors = [];
    page.on('pageerror',e=>page.errors.push(e.message));
    page.setDefaultTimeout(9000);
    if (init) await page.addInitScript(init);
    await page.goto(origin+url);
    page.shot = name => shots ? page.screenshot({path:path.join(shots,name+'.png')}) : null;
    page.phase = async name => { await page.locator('.idea-voce[data-fase='+name+']').waitFor(); };
    page.press1 = label => page.getByRole('button',{name:label,exact:true}).click();
    page.says = () => page.locator('.iv-dice').textContent();
    return page;
  }
  const fits = page => page.evaluate(()=>{
    const d = document.querySelector('.idea-voce');
    const out = [...d.querySelectorAll('button,select,input')].filter(b=>b.offsetParent).filter(b=>{
      const r = b.getBoundingClientRect();
      return r.left<0 || r.right>innerWidth+1 || r.top<0 || r.bottom>innerHeight+1;
    });
    return {wide:document.documentElement.scrollWidth>innerWidth || d.scrollWidth>d.clientWidth,out:out.map(b=>b.textContent || b.ariaLabel)};
  });
  const record = async (page, ms=2600) => {
    await page.keyboard.press('Space');
    await page.phase('registro');
    await page.waitForTimeout(ms);
    await page.keyboard.press('Space');
    await page.phase('presa');
  };
  // Hold a real network response until we have exercised Escape and close.
  const blockWrite = (s, path) => {
    const gate = s.block = {path};
    gate.pending = new Promise(resolve=>{gate.release=resolve;});
    return async (page, phase) => {
      try {
        await page.phase(phase);
        assert(await page.locator('.iv-chiudi').isDisabled());
        await page.keyboard.press('Escape');
        await page.keyboard.press('Escape');
        await page.waitForTimeout(100);
        assert.equal(await page.locator('.idea-voce[open]').getAttribute('data-fase'),phase);
        assert.equal(await page.getByRole('button',{name:'Chiudi senza tenerla'}).count(),0);
      } finally { gate.release(); }
    };
  };
  const done = [];
  let last;
  const step = async (name,run) => {
    try { await run(); } catch (err) {
      if (shots) await last?.screenshot({path:path.join(shots,'errore.png')}).catch(()=>{});
      console.error('Failed:',name,last?.errors);
      throw err;
    }
    done.push(name);
  };

  const expectSaved = async page => {
    await page.locator('.idea-voce').waitFor({state:'detached'});
    await page.locator('.idea-inizio strong').filter({hasText:'Idea salvata'}).waitFor();
    assert.equal(await page.locator('.idea-inizio button').count(),0);
    return page.locator('.idea-inizio p').textContent();
  };

  await step('empty project, delayed save, no processing',async()=>{
    const s = studio(), page = await open(s);
    await page.locator('.av-brano').click();
    const start = page.locator('.idea-inizio');
    await start.getByRole('button',{name:'Registra l’idea'}).click();
    await page.phase('pronto');
    assert.equal(await page.locator('.idea-voce button:visible').count(),2);
    await page.shot('1-ready');
    await record(page,1100);
    assert.deepEqual(await page.locator('.idea-voce button:visible').allTextContents(),['×','Salva','Rifai']);
    assert.deepEqual(await fits(page),{wide:false,out:[]});
    await page.shot('2-review');
    const pending = blockWrite(s,'/api/idea');
    await page.press1('Salva');
    await pending(page,'salvo');
    assert.match(await expectSaved(page),/Claude.*Vuota.*progetti.vuota.*idea 1/);
    assert.deepEqual(s.log.map(l=>l[0]),['idea']);
    assert.deepEqual(s.projects[P].versions,{});
    assert.equal(s.log[0][2],null);
    assert.equal(s.log[0][3].toString('ascii',0,4),'RIFF');
    assert.deepEqual(page.errors,[]);
    await page.context().close();
  });

  await step('a project with music keeps its version',async()=>{
    const s = studio();
    s.projects[P].versions.v1 = arrangement('Vuota');
    const page = await open(s,{url:'/?k=prova&idea='+P});
    await page.phase('pronto');
    await record(page,1000);
    await page.press1('Salva');
    await page.phase('salvata');
    assert.match(await page.locator('.iv-invito').textContent(),/Idea salvata.*Claude.*Vuota.*idea 1/);
    assert.deepEqual(s.log.map(l=>l[0]),['idea']);
    assert.deepEqual(s.projects[P].versions,{v1:arrangement('Vuota')});
    await page.locator('.iv-chiudi').click();
    assert.deepEqual(page.errors,[]);
    await page.context().close();
  });

  await step('the link opens the recorder once',async()=>{
    const s = studio(), page = await open(s,{url:'/?k=prova&idea='+P,viewport:{width:1100,height:700}});
    await page.phase('pronto');
    assert.equal(page.url(),origin+'/');
    assert.equal(await page.locator('#iv-titolo').textContent(),'Vuota');
    assert.deepEqual(await fits(page),{wide:false,out:[]});
    await page.shot('7-link-1100');
    await page.reload();
    await page.locator('.av-brano').first().waitFor();
    assert.equal(await page.locator('.idea-voce').count(),0);
    // Outside the projects, or a project that is gone: the usual entrance.
    await page.goto(origin+'/?k=prova&idea=../../etc');
    await page.locator('.av-brano').first().waitFor();
    assert.equal(await page.locator('.idea-voce').count(),0);
    await page.context().close();
  });

  await step('new project only on save, retake, retry without duplication',async()=>{
    const s = studio();
    s.projects[P].title = 'Idea';
    const page = await open(s,{viewport:{width:1100,height:700},reducedMotion:'reduce'});
    await page.press1('Idea a voce');
    await page.phase('pronto');
    await page.locator('.iv-chiudi').click();
    assert.deepEqual(s.log,[]);
    await page.press1('Idea a voce');
    await page.phase('pronto');
    await record(page,900);
    await page.press1('Rifai');
    await page.phase('registro');
    await page.waitForTimeout(1000);
    await page.shot('3-live');
    await page.locator('.iv-rec').click();
    await page.phase('presa');
    assert.deepEqual(s.log,[]);
    s.fail = 1;
    await page.press1('Salva');
    await page.locator('.iv-dice.errore').waitFor();
    await page.phase('presa');
    assert.match(await page.says(),/ancora qui/);
    await page.press1('Salva');
    assert.match(await expectSaved(page),/Claude.*Idea 2.*progetti.idea-2.*idea 1.*rinomina.*prima base/);
    assert.deepEqual(s.log[0],['nuovo',{nome:'Idea 2',inizio:'claude',language:'it'}]);
    assert.deepEqual(s.log.map(l=>l[0]),['nuovo','idea']);
    assert.deepEqual(s.projects['progetti/idea-2'].versions,{});
    assert.deepEqual(s.requests,[]);
    await page.shot('4-saved');
    assert.deepEqual(page.errors,[]);
    await page.context().close();
  });

  await step('microphone refused, then unplugged',async()=>{
    const s = studio(), page = await open(s,{url:'/?k=prova&idea='+P,init:()=>{
      const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      window.refuse = true;
      navigator.mediaDevices.getUserMedia = async o => {
        if (window.refuse) throw new DOMException('no','NotAllowedError');
        window.constraints = o.audio;
        return window.stream = await real(o);
      };
    }});
    await page.phase('pronto');
    await page.locator('.iv-rec').click();
    await page.waitForFunction(()=>/Consenti il microfono/.test(document.querySelector('.iv-dice').textContent));
    await page.phase('pronto');
    await page.evaluate(()=>{window.refuse=false;});
    await page.locator('.iv-rec').click();
    await page.phase('registro');
    const c = await page.evaluate(()=>window.constraints);
    assert.deepEqual([c.echoCancellation,c.noiseSuppression,c.autoGainControl],[false,false,false]);
    await page.waitForTimeout(1200);
    await page.evaluate(()=>window.stream.getTracks()[0].onended());
    await page.phase('presa');
    assert.match(await page.says(),/scollegato.*Ho tenuto/);
    assert.equal(await page.evaluate(()=>window.stream.getTracks()[0].readyState),'ended');
    await page.evaluate(()=>{window.refuse=true;});
    await page.press1('Rifai');
    await page.locator('.iv-dice.errore').waitFor();
    await page.phase('presa');
    await page.press1('Salva');
    await expectSaved(page);
    assert.deepEqual(s.log.map(l=>l[0]),['idea']);
    await page.context().close();
  });

  await step('new idea in a private folder, no arrangement or request created',async()=>{
    const page = await open(studio(),{url:'/',init:()=>{
      window.showDirectoryPicker = ()=>navigator.storage.getDirectory();
    }});
    await page.evaluate(async ()=>{
      const dir = await navigator.storage.getDirectory();
      await dir.getFileHandle('LEGGIMI.md',{create:true});
    });
    await page.locator('#avvio [data-az=usa]').first().click();
    await page.press1('Idea a voce');
    await page.phase('pronto');
    await page.locator('.iv-rec').click();
    await page.phase('registro');
    await page.setViewportSize({width:390,height:745});
    await page.waitForTimeout(1100);
    assert.equal(await page.locator('#presentazione').isVisible(),false);
    assert.deepEqual(await fits(page),{wide:false,out:[]});
    await page.locator('.iv-rec').click();
    await page.phase('presa');
    assert.deepEqual(await fits(page),{wide:false,out:[]});
    await page.shot('6-small');
    await page.setViewportSize({width:1200,height:768});
    await page.press1('Salva');
    assert.match(await expectSaved(page),/Claude.*“Idea”.*progetti.idea.*idea 1.*rinomina.*prima base/);
    await page.setViewportSize({width:390,height:745});
    await page.waitForTimeout(180);
    assert.equal(await page.locator('#presentazione').isVisible(),false);
    await page.locator('.idea-inizio').waitFor();
    await page.shot('7-small-saved');
    const files = await page.evaluate(async ()=>{
      const root = await navigator.storage.getDirectory();
      const p = await (await root.getDirectoryHandle('progetti')).getDirectoryHandle('idea');
      const names = async dir => Array.fromAsync(dir.keys());
      return {
        refs:await names(await p.getDirectoryHandle('references')),
        versions:await names(await p.getDirectoryHandle('arrangements')),
        requests:(await names(await root.getDirectoryHandle('.studio'))).includes('richieste.json'),
      };
    });
    assert.deepEqual(files,{refs:['idea-1.wav'],versions:[],requests:false});
    assert.deepEqual(page.errors,[]);
    await page.context().close();
  });

  await step('a folder without the server',async()=>{
    const page = await open(studio(),{url:'/',init:()=>{
      window.showDirectoryPicker = ()=>navigator.storage.getDirectory();
      window.put = async (p,data) => {
        const parts = p.split('/'), name = parts.pop();
        let d = await navigator.storage.getDirectory();
        for (const part of parts) d = await d.getDirectoryHandle(part,{create:true});
        const w = await (await d.getFileHandle(name,{create:true})).createWritable();
        await w.write(data);
        await w.close();
      };
      window.take = async p => {
        let d = await navigator.storage.getDirectory();
        const parts = p.split('/'), name = parts.pop();
        for (const part of parts) d = await d.getDirectoryHandle(part);
        return (await d.getFileHandle(name)).getFile();
      };
    }});
    await page.evaluate(async p=>{
      await put('LEGGIMI.md','');
      await put(p+'/project.json',JSON.stringify({schema:'roccia.project/1',title:'Vuota'}));
    },P);
    await page.locator('#avvio [data-az=usa]').waitFor();
    assert.deepEqual(await page.locator('#avvio .king-actions > *').allTextContents(),['Apri cartella ↗','Scarica MCP ↓']);
    await page.locator('#avvio [data-az=usa]').first().click();
    await page.locator('.av-brano').click();
    await page.locator('.idea-inizio').getByRole('button',{name:'Registra l’idea'}).click();
    await page.phase('pronto');
    await record(page,1600);
    await page.press1('Salva');
    assert.match(await expectSaved(page),/Claude.*progetti.vuota.*idea 1/);
    const saved = await page.evaluate(async p=>({
      wav:(await take(p+'/references/idea-1.wav')).size,
      requests:await take('.studio/richieste.json').then(f=>f.text()).then(t=>JSON.parse(t).richieste).catch(()=>[]),
      log:(await (await take('.studio/registro.jsonl')).text()).trim().split('\n').map(JSON.parse),
    }),P);
    assert.ok(saved.wav>90000);
    assert.deepEqual(saved.requests,[]);
    assert.equal(saved.log.filter(l=>l.azione==='idea').length,1);
    await page.shot('5-folder');

    // A version written by Claude opens by itself.
    await page.evaluate(async ({p,arr})=>put(p+'/arrangements/v1.json',JSON.stringify(arr)),{p:P,arr:arrangement('Vuota')});
    await page.waitForFunction(()=>document.querySelector('.hud-numero')?.textContent.trim().toLowerCase()==='v1');
    assert.deepEqual(page.errors,[]);
    await page.context().close();
  });

  console.log('Idea a voce:',done.join(' · '));
}
main().catch(err=>{console.error(err); process.exit(1);});
