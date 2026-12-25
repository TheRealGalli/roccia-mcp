import {rememberShell,bootDemo} from './demo-host.js';

// iPadOS often reports a desktop Mac even in landscape with a keyboard.
export function handheld(nav, media) {
  return !!(nav.userAgentData?.mobile || /Android|iPhone|iPod|iPad|Mobile|Tablet|Silk\//i.test(nav.userAgent) ||
    (/Mac/.test(nav.platform) && nav.maxTouchPoints>1) || media('(pointer:coarse) and (hover:none)').matches);
}

export function startSite() {
  if(document.documentElement.hasAttribute('data-studio-demo')) return bootDemo();
  rememberShell();
  const size=matchMedia('(max-width: 1023px)');
  const device=handheld(navigator,q=>matchMedia(q));
  const preview=new URLSearchParams(location.search).has('demo') || document.getElementById('presentazione').hasAttribute('data-demo');
  let session, cleanup, presenting;
  const root=document.getElementById('presentazione');
  const studio=Array.from(document.body.children).filter(el=>el!==root && el.tagName!=='SCRIPT');
  async function change() {
    const mobile=device || preview || size.matches;
    if (document.querySelector('.studio-demo-host')) return;
    if (mobile===presenting) return;
    // A Mac window can be resized during a take. Keep that session on screen.
    if (mobile && session && (await session).hasOpenSong()) return;
    if (mobile!==(device || preview || size.matches)) return;
    presenting=mobile;
    for (const el of studio) el.inert=mobile;
    document.body.classList.toggle('showcase',mobile);
    root.hidden=!mobile;
    if (mobile) {
      const {mount}=await import('./showcase.js');
      if (presenting && !cleanup) cleanup=mount(root,{desktop:!device && !size.matches && !root.hasAttribute("data-demo")});
    } else {
      cleanup?.();
      cleanup=null;
      session ??= import('./app.js');
    }
  }
  if (!device && !preview) size.addEventListener('change',change);
  window.addEventListener('studio-demo-closed',change);
  change();
}
if (typeof window!=='undefined' && document.getElementById('presentazione')) startSite();
