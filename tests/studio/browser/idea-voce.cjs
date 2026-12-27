// "Idea a voce" from the first press to the first version, with a synthetic microphone.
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

function report(bpm=92, key='A minor') {
  return {
    schema:'roccia.voice-idea/1', source:{duration_s:3.2,sample_rate:48000}, quality:{peak_db:-6,snr_db:30,clipped:false,warnings:[]},
    segments:[
      {id:1,kind:'speech',start_s:.1,end_s:.9,confidence:.9,text:'una base lenta e cupa',cue:null,role:null,role_from:null},
      {id:2,kind:'melody',start_s:1,end_s:2,confidence:.8,text:null,cue:'il basso fa così',role:'bass',role_from:'words'},
      {id:3,kind:'beatbox',start_s:2,end_s:3.1,confidence:.8,text:null,cue:null,role:'drums',role_from:'sound'},
    ],
    words:{available:true,language:'it',text:'Una base lenta e cupa, il basso fa così.',phrases:[],warning:null},
    tempo:{bpm,confidence:.8,source:'beatbox',alternatives:[bpm*2],beat1_s:.1},
    key:{key,confidence:.7,source:'melody',alternatives:['C major']},
    melodies:[{segment:2,role:'bass',start_beat:1,notes:[[0,45,.5,.8],[.5,48,.5,.8],[1,50,.4,.7]],low:45,high:50,transposed_octaves:0,confidence:.7}],
    drums:[{segment:3,start_beat:3,bars:2,hits:[],swing:0,confidence:.7,
      pattern16:{kick:['x...x...x...x...','x...x...x..ox...'],snare:['....x.......x...','....x.......x.g.'],hat:['x.x.x.x.x.x.x.x.','x.x.x.x.x.x.x.x.']}}],
    feel:{energy:.4,density:2,articulation:'legato',contour:'flat'}, uncertain:[],
  };
}
const style = {candidates:[{genre:'boom-bap',name:'Boom bap',score:.7,evidence:[]},{genre:'lofi-hip-hop',name:'Lo-fi hip hop',score:.5,evidence:[]}],directives:{},spoken:{}};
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
      case 'POST /idea/ascolta': {
        const b = json(), res = {n:b.n,analisi:report(b.bpm,b.tonalita),stile:style,cached:false};
        s.log.push(['ascolta',b]);
        Object.assign(s.projects[b.p].ideas[b.n-1],{analisi:res.analisi,stile:style});
        const job = {id:'j-'+(s.jobs.length+1),tipo:'idea',p:b.p,stato:'in coda',risultato:res,errore:null};
        s.jobs.push(job);
        return structuredClone(job);
      }
      case 'POST /idea/bozza': {
        const b = json(), x = s.projects[b.p], versione = 'v'+(Object.keys(x.versions).length+1);
        s.log.push(['bozza',b]);
        x.versions[versione] = arrangement(x.title);
        return {versione,bozza:{bpm:92,key:'A minor',genre:'boom-bap',bars:8,tracks:3,from_voice:['Drums: kick, 2 bars'],added:['Clap'],assumptions:[],next:[],warnings:[]}};
      }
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
    const context = await browser.newContext({viewport,reducedMotion,permissions:['microphone']});
    await context.addInitScript(()=>{
      let copied = '';
      Object.defineProperty(navigator,'clipboard',{value:{
        writeText:async text=>{copied=text;},readText:async()=>copied,
      }});
    });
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
    const out = [...d.querySelectorAll('button,select,input')].filter(b=>b.offsetParent && !b.closest('main')).filter(b=>{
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

  await step('empty project to first version',async()=>{
    const s = studio(), page = await open(s);
    await page.locator('.av-brano').click();
    const start = page.locator('.idea-inizio');
    await start.waitFor();
    assert.deepEqual(await start.locator('button').allTextContents(),['Registra l’idea','Chiedi in chat','Inizia vuoto']);
    await page.shot('1-progetto-vuoto');
    await page.press1('Chiedi in chat');
    assert.match(await page.evaluate(()=>navigator.clipboard.readText()),/progetti\/vuota[\s\S]*La base che voglio: $/);

    // R records: with no notes there is nothing else to record on.
    await page.keyboard.press('r');
    await page.phase('pronto');
    await page.shot('2-pronto');
    await page.keyboard.press('Space');
    await page.phase('registro');
    // None of the shortcuts of Tela may act on the song behind.
    for (const key of ['s','m','l','2','3','Enter','ArrowRight']) if (key!=='Enter') await page.keyboard.press(key);
    await page.waitForTimeout(2600);
    assert.equal(await page.locator('.idea-voce').getAttribute('data-fase'),'registro');
    assert.match(await page.locator('.iv-registra time').textContent(),/0:0[2-4]/);
    assert.ok(await page.evaluate(()=>{
      const c = document.querySelector('.iv-onda'), d = c.getContext('2d').getImageData(0,0,c.width,c.height).data;
      let red = 0;
      for (let i=0;i<d.length;i+=4) if (d[i]>200 && d[i+1]<130 && d[i+3]>200) red++;
      return red;
    })>500,'the live voice is drawn');
    await page.shot('3-registro');
    await page.keyboard.press('Space');
    await page.phase('presa');
    await page.shot('4-presa');

    // The take stays in memory through a failed save and through Esc.
    s.fail = 1;
    await page.press1('Tieni');
    await page.getByRole('button',{name:'Riprova'}).waitFor();
    assert.match(await page.says(),/disco pieno.*ancora qui/);
    await page.keyboard.press('Escape');
    await page.getByRole('button',{name:'Chiudi senza tenerla'}).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.idea-voce').count(),1);
    const saving = blockWrite(s,'/api/idea');
    await page.press1('Tieni');
    await saving(page,'salvo');
    await page.phase('partitura');
    assert.equal(s.log.filter(l=>l[0]==='idea').length,1);
    const wav = s.log.find(l=>l[0]==='idea')[3];
    assert.equal(wav.readUInt16LE(22),1);
    assert.equal(wav.readUInt32LE(24),48000);
    assert.equal(wav.readUInt16LE(34),24);
    assert.ok(wav.length/144000>2 && wav.length/144000<5);

    const bpm = page.getByRole('spinbutton',{name:'Tempo in BPM'});
    assert.equal(await bpm.inputValue(),'92');
    assert.match(await page.locator('.iv-parole').textContent(),/lenta e cupa/);
    assert.match(await page.locator('.iv-onda').getAttribute('aria-label'),/0:00 Parole, 0:01 Melodia, 0:02 Batteria/);
    assert.equal(await page.locator('.iv-passi').count(),3);
    assert.deepEqual(await page.locator('.iv-stile button').allTextContents(),['Boom bap','Lo-fi hip hop']);
    await page.shot('5-partitura');
    assert.deepEqual(await fits(page),{wide:false,out:[]});

    await page.getByRole('button',{name:'Raddoppia il tempo'}).click();
    assert.equal(await bpm.inputValue(),'184');
    await page.getByRole('button',{name:'Dimezza il tempo'}).click();
    await page.getByRole('combobox',{name:'Tonalità'}).selectOption('C major');
    await page.press1('Lo-fi hip hop');
    // The ear took the tune for a bass line: one press swaps it.
    assert.equal(await page.locator('.iv-note button').textContent(),'basso');
    await page.locator('.iv-note button').click();
    assert.equal(await page.locator('.iv-note button').textContent(),'melodia');
    const building = blockWrite(s,'/api/idea/bozza');
    await page.press1('Costruisci la base');
    await building(page,'costruisco');
    await page.locator('.idea-voce').waitFor({state:'detached'});
    assert.equal(s.log.filter(l=>l[0]==='bozza').length,1);
    await page.waitForFunction(()=>document.querySelector('.hud-numero')?.textContent.trim().toLowerCase()==='v1');
    const [,body] = s.log.findLast(l=>l[0]==='ascolta');
    assert.deepEqual([body.bpm,body.tonalita],[92,'C major']);
    assert.deepEqual(s.log.findLast(l=>l[0]==='bozza')[1],{p:P,n:1,genere:'lofi-hip-hop',bpm:92,tonalita:'C major',ruoli:{2:'lead'}});
    assert.match(await page.locator('#avvisi').textContent(),/Dalla tua voce: cassa · Aggiunti: clap/);
    assert.equal(await page.locator('.idea-inizio').isVisible(),false);
    await page.shot('6-prima-versione');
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

  await step('from the home, with the click',async()=>{
    const s = studio();
    delete s.projects[P];
    const page = await open(s,{viewport:{width:1100,height:700},reducedMotion:'reduce'});
    await page.locator('#avvio .king-linked').waitFor();
    assert.equal(await page.locator('#avvio .king-location').count(),0);
    await page.press1('Idea a voce');
    await page.phase('pronto');
    assert.match(await page.locator('#iv-titolo').textContent(),/^Idea del \d+ [a-z]+$/);
    await page.press1('Clic spento');
    const clickBpm = page.getByRole('spinbutton',{name:'BPM del clic'});
    assert.equal(await clickBpm.inputValue(),'90');
    await clickBpm.fill('150');
    await page.keyboard.press('Tab');
    await page.locator('.iv-rec').click();
    await page.phase('conto');
    await page.shot('8-conto');
    await page.phase('registro');
    await page.waitForTimeout(1500);
    await page.locator('.iv-rec').click();
    await page.phase('presa');
    assert.equal(s.log.length,0,'nothing is created before the take is kept');
    // Do it again, then change your mind: the first take is still there.
    await page.press1('Rifai');
    await page.getByRole('button',{name:/^Torna alla registrazione/}).click();
    await page.press1('Tieni');
    await page.phase('partitura');
    assert.deepEqual(s.log.slice(0,2).map(l=>l[0]),['nuovo','idea']);
    assert.deepEqual(s.log[1][2],{click_bpm:150,count_in_beats:4,first_beat_s:0});
    assert.deepEqual(await fits(page),{wide:false,out:[]});
    await page.shot('9-partitura-1100');
    // Leaving now lands on the new project, with the idea one press away.
    await page.press1('Chiudi');
    await page.locator('.idea-inizio').getByRole('button',{name:'Apri l’idea'}).click();
    await page.phase('partitura');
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
    await page.press1('Tieni');
    await page.phase('chat');
    await page.shot('10-cartella');
    await page.press1('Copia per la chat');
    await page.locator('.idea-voce').waitFor({state:'detached'});
    const text = await page.evaluate(()=>navigator.clipboard.readText());
    assert.match(text,/progetti\/vuota/);
    assert.match(text,/voice_idea, action="listen" e idea=1/);
    const saved = await page.evaluate(async p=>({
      wav:(await take(p+'/references/idea-1.wav')).size,
      requests:JSON.parse(await (await take('.studio/richieste.json')).text()).richieste,
      log:(await (await take('.studio/registro.jsonl')).text()).trim().split('\n').map(JSON.parse),
    }),P);
    assert.ok(saved.wav>144000);
    assert.equal(saved.requests[0].progetto,P);
    assert.equal(saved.log.filter(l=>l.azione==='idea').length,1);
    await page.locator('.idea-inizio strong').filter({hasText:'Idea 1 registrata'}).waitFor();
    await page.shot('11-cartella-attesa');

    // The AI listens in chat and writes its report beside the recording.
    await page.evaluate(async ({p,analisi,stile})=>{
      const f = await take(p+'/references/idea-1.wav');
      await put(p+'/references/idea-1.json',JSON.stringify({file:'idea-1.wav',bytes:f.size,mtime_ns:f.lastModified*1e6,analisi,stile}));
    },{p:P,analisi:report(),stile:style});
    await page.locator('.idea-inizio p').filter({hasText:'l’ha ascoltata'}).waitFor();
    await page.press1('Apri l’idea');
    await page.phase('partitura');
    assert.equal(await page.getByRole('button',{name:'Costruisci la base'}).count(),0);
    await page.press1('Chiudi');
    // Its first version opens by itself.
    await page.evaluate(async ({p,arr})=>put(p+'/arrangements/v1.json',JSON.stringify(arr)),{p:P,arr:arrangement('Vuota')});
    await page.waitForFunction(()=>document.querySelector('.hud-numero')?.textContent.trim().toLowerCase()==='v1');
    assert.deepEqual(page.errors,[]);
    await page.context().close();
  });

  console.log('Idea a voce:',done.join(' · '));
}
main().catch(err=>{console.error(err); process.exit(1);});
