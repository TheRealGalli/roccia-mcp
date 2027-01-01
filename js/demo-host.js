import { language, t } from './lingua.js';
// Keep an untouched copy of Studio's empty shell. The session gets its own
// module graph (store, history, audio, watchers) and a memory-only folder.
// No live document contents, launcher state or bundled songs go to the frame.
let shell;
export function rememberShell() {
  const elements=Array.from(document.body.children)
    .filter(el=>el.id && el.tagName!=='SCRIPT')
    .map(el=>el.cloneNode(false).outerHTML).join('');
  const entry=document.querySelector('body > script[type="module"]');
  shell={elements,entry:entry?.outerHTML};
}

export async function openDemo() {
  if (!shell?.entry) throw Error(t('Ricarica la pagina per avviare Studio.','Reload the page to start Studio.'));
  if (document.querySelector('.studio-demo-host')) return;
  const previous=document.activeElement;
  const host=document.createElement('dialog');
  host.className='studio-demo-host';
  host.setAttribute('aria-label',t('Demo di Roccia MCP','Roccia MCP demo'));
  const frame=document.createElement('iframe');
  frame.title=t('Roccia MCP · Progetto di prova','Roccia MCP · Demo project');
  frame.className='studio-demo-frame';
  frame.allow="microphone 'none'; camera 'none'; midi 'none'";
  const status=document.createElement('div');
  status.className='studio-demo-loading';
  status.setAttribute('role','status');
  status.textContent=t('Apro il progetto di prova…','Opening the demo project…');
  const cancel=document.createElement('button');
  cancel.textContent=t('Esci','Exit');
  status.append(cancel);
  const resources=Array.from(document.head.querySelectorAll('link[rel="stylesheet"],style,script[type="importmap"]'))
    .map(el=>el.outerHTML).join('');
  frame.srcdoc='<!doctype html><html lang="'+language+'" data-studio-demo><head><meta charset="utf-8">'+
    resources+'</head><body>'+shell.elements+shell.entry+'</body></html>';
  host.append(frame,status);
  document.body.append(host);
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>finish(new Error(t('Studio non ha risposto in tempo.','Studio took too long to respond.'))),30000);
    function finish(err) {
      if (!host.isConnected) return;
      clearTimeout(timer);
      host.close();
      host.remove();
      if(previous?.isConnected) previous.focus({preventScroll:true});
      window.dispatchEvent(new Event('studio-demo-closed'));
      if(err) reject(err);
      else resolve();
    }
    host.onclose=cancel.onclick=()=>finish();
    host.oncancel=e=>{e.preventDefault();finish();};
    frame.addEventListener('studio-ready',()=>{
      clearTimeout(timer);
      status.remove();
      frame.focus();
    },{once:true});
    frame.addEventListener('studio-exit',()=>finish(),{once:true});
    frame.addEventListener('studio-failed',()=>finish(new Error(t('Riprova ad aprire la demo.','Try opening the demo again.'))),{once:true});
    host.showModal();
  });
}

export async function bootDemo() {
  const report=name=>window.frameElement?.dispatchEvent(new Event(name));
  let app,store,done=false;
  function stop(failed=false) {
    if(done) return;
    done=true;
    try {
      const audio=store?.services.audio;
      audio?.stop?.();
      app?.shutdown();
      audio?.closeSession?.();
    } finally { report(failed?'studio-failed':'studio-exit'); }
  }
  try {
    globalThis.__ROCCIA_NO_BOOT__=true;
    const [{createDemoAPI},{startTour},studio,state]=await Promise.all([
      import('./demo-project.js'),import('./demo-tour.js'),import('./app.js?v=79defbf9428693'),import('./store.js')
    ]);
    app=studio;
    store=state.store;
    const folder=await createDemoAPI();
    if(!folder?.demo) throw Error(t('Cartella di prova non disponibile','Demo folder unavailable'));
    await app.boot(folder);
    report('studio-ready');
    await startTour({stop:()=>stop()});
  } catch(error) {
    console.error('Demo Studio',error);
    stop(true);
  }
}
