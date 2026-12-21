// Installed, playable synth previews only. No plugin scan on pointermove.
const banks=new WeakMap();
export function patchBank(api) {
  if (!api?.soundMap) return Promise.resolve([]);
  if (!banks.has(api)) banks.set(api,Promise.resolve().then(()=>api.soundMap({limite:10000}))
    .then(map=>(map?.punti || []).filter(s=>s.ref?.startsWith('pack:presets/'))
      .map(s=>api.soundInfo?.(s.ref) || s).filter(s=>Number.isFinite(s.root_midi)))
    .catch(()=>{ banks.delete(api); return []; }));
  return banks.get(api);
}

export async function choosePatch(api,{id,family,band,x,y,root,ref}) {
  const patches=await patchBank(api);
  const bass=family==='bass', bright=y>0;
  const roles=bass ? ['bass','808','sub'] : [
    ['pad','strings','keys'],['keys','pad','brass'],['pluck','lead','poly'],['bell','pluck','pad'],
  ][band];
  const goal=Math.min(.94,Math.max(.06,[.23,.4,.57,.72][band]+.19*y+.1*x));
  const salt=[id,ref,band,Math.round(x*3),Math.round(y*3)].join('/');
  let best=-Infinity,patch=null;
  for (const p of patches) {
    if (p.ref===ref || bass!==['bass','808','sub'].includes(p.role) || !roles.includes(p.role)) continue;
    const distance=Math.abs((root ?? p.root_midi)-p.root_midi);
    if (distance>27) continue;
    let h=0;
    for (const c of salt+p.ref) h=Math.imul(h^c.charCodeAt(0),16777619);
    const color=p.x ?? .5;
    const target=bright ? roles[0] : roles.at(-1);
    const score=(p.role===target ? .17 : 0)-Math.abs(color-goal)*2.6-distance*.027+(h>>>0)/4294967296*.25;
    if (score>best) { best=score; patch=p; }
  }
  return patch;
}
