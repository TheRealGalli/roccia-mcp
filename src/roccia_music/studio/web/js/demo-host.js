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
  if (!shell?.entry) throw Error('Ricarica la pagina per avviare Studio.');
  if (document.querySelector('.studio-demo-host')) return;
  const previous=document.activeElement;
  const host=document.createElement('dialog');
  host.className='studio-demo-host';
  host.setAttribute('aria-label','Demo di Roccia Studio');
  const frame=document.createElement('iframe');
  frame.title='Roccia Studio · Progetto di prova';
  frame.className='studio-demo-frame';
  frame.allow="microphone 'none'; camera 'none'; midi 'none'";
  const status=document.createElement('div');
  status.className='studio-demo-loading';
  status.setAttribute('role','status');
  status.textContent='Apro il progetto di prova…';
  const cancel=document.createElement('button');
  cancel.textContent='Esci';
  status.append(cancel);
  const resources=Array.from(document.head.querySelectorAll('link[rel="stylesheet"],style,script[type="importmap"]'))
    .map(el=>el.outerHTML).join('');
  frame.srcdoc='<!doctype html><html lang="it" data-studio-demo><head><meta charset="utf-8">'+
    resources+'</head><body>'+shell.elements+shell.entry+'</body></html>';
  host.append(frame,status);
  document.body.append(host);
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>finish(new Error('Studio non ha risposto in tempo.')),30000);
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
    cancel.onclick=()=>finish();
    host.oncancel=e=>{e.preventDefault();finish();};
    frame.addEventListener('studio-ready',()=>{
      clearTimeout(timer);
      status.remove();
      frame.focus();
    },{once:true});
    frame.addEventListener('studio-exit',()=>finish(),{once:true});
    frame.addEventListener('studio-failed',()=>finish(new Error('Riprova ad aprire la demo.')),{once:true});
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
      import('./demo-project.js'),import('./demo-tour.js'),import('./app.js'),import('./store.js')
    ]);
    app=studio;
    store=state.store;
    const folder=await createDemoAPI();
    if(!folder?.demo) throw Error('Cartella di prova non disponibile');
    await app.boot(folder);
    report('studio-ready');
    await startTour({stop:()=>stop()});
  } catch(error) {
    console.error('Demo Studio',error);
    stop(true);
  }
}
