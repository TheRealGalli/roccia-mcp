import { language, t } from './lingua.js';
import { showPrivacy } from './privacy.js?v=ecbf0d09dd1486';
import {rememberShell,bootDemo} from './demo-host.js?v=ecbf0d09dd1486';

// iPadOS often reports a desktop Mac even in landscape with a keyboard.
function mobileDevice(nav) {
  return !!(nav.userAgentData?.mobile || /Android|iPhone|iPod|iPad|Mobile|Tablet|Silk\//i.test(nav.userAgent) ||
    (/Mac/.test(nav.platform) && nav.maxTouchPoints>1));
}

export function handheld(nav, media) {
  return mobileDevice(nav) || media('(pointer:coarse) and (hover:none)').matches;
}

// A small desktop window is still an editor. The public website keeps
// its mobile landing page, including on iPadOS with a desktop user agent.
export function localEditor(loc,nav,portal) {
  if (portal || mobileDevice(nav)) return false;
  return loc.protocol==='file:' || ['localhost','127.0.0.1','[::1]'].includes(loc.hostname);
}

export function startSite() {
  document.documentElement.lang=language;
  for (const [id,label] of Object.entries({
    tela:t('La tela del brano','Song canvas'), claude:t('Assistente AI','AI assistant'),
    palette:t('Comandi','Commands'), tasti:t('I tasti','Keyboard shortcuts')
  })) document.getElementById(id)?.setAttribute('aria-label',label);
  if(document.documentElement.hasAttribute('data-studio-demo')) return bootDemo();
  rememberShell();
  document.addEventListener('click', event=>{
    const button=event.target.closest('button[data-privacy]');
    if (button) showPrivacy(button.closest('#avvio, #presentazione'));
  });
  const size=matchMedia('(max-width: 1023px)');
  const device=handheld(navigator,q=>matchMedia(q));
  const preview=new URLSearchParams(location.search).has('demo') || document.getElementById('presentazione').hasAttribute('data-demo');
  const local=localEditor(location,navigator,document.querySelector('meta[name="roccia-portal"]'));
  const showPreview=()=>preview || (!local && (device || size.matches));
  let session, cleanup, presenting;
  const root=document.getElementById('presentazione');
  const studio=Array.from(document.body.children).filter(el=>el!==root && el.tagName!=='SCRIPT');
  async function change() {
    const mobile=showPreview();
    if (document.querySelector('.studio-demo-host,.rc-picker')) return;
    if (mobile===presenting) return;
    // A Mac window can be resized during a take. Keep that session on screen.
    if (mobile && session) {
      const app=await session;
      if (app.hasOpenSong() || app.folderReady()) return;
    }
    if (mobile!==showPreview() || document.querySelector('.rc-picker')) return;
    presenting=mobile;
    for (const el of studio) el.inert=mobile;
    document.body.classList.toggle('showcase',mobile);
    root.hidden=!mobile;
    if (mobile) {
      const {mount}=await import('./showcase.js?v=ecbf0d09dd1486');
      if (presenting && !cleanup) cleanup=mount(root,{desktop:!device && !size.matches && !root.hasAttribute("data-demo")});
    } else {
      cleanup?.();
      cleanup=null;
      session ??= import('./app.js?v=ecbf0d09dd1486');
    }
  }
  const launch=document.querySelector('.rc-start');
  async function update(){
    try {
      await change();
      if (!presenting) await (await session)?.ready;
      launch?.remove();
    } catch (error) {
      console.error('Roccia MCP',error);
      if(!launch)return;
      launch.classList.add('rc-failed');
      launch.querySelector('strong').textContent=t('Apertura non riuscita','Could not open Studio');
      document.body.append(launch);
    }
  }
  if (!local && !device && !preview) size.addEventListener('change',update);
  window.addEventListener('studio-demo-closed',update);
  update();
}
if (typeof window!=='undefined' && document.getElementById('presentazione')) startSite();
