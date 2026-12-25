// Pick a real preset for a pronounced gesture. Wait for its playable note
// before replacing anything. Escape, re-grabbing, a new model or leaving
// Suono retires every outstanding read.
import {projectScore} from './spartito.js';
import {melodicParts} from './affinita.js';
import {choosePatch,patchBank} from './tavolozza.js';
import {buildModel,edit} from './model.js';
import {response} from './gesto.js';

export function variation(store,base,records,wake) {
  const {audio,api}=store.services;
  let generation=0, timer, key='', choices=[], loading=false;
  const project=store.state.project?.p;
  const available=!!(api?.soundMap && audio?.update);
  const score=available ? projectScore(api,project,base).then(s=>melodicParts(s,base)) : null;
  if (available) patchBank(api);
  function install(next) {
    if (choices.length || next.length) {
      choices=next;
      if (store.state.model===base)
        audio.update(next.length ? buildModel(edit.setSounds(base.arr,next),base) : base,null,!!next.length);
    }
    wake();
  }
  function clear() {
    generation++;
    clearTimeout(timer);
    key='';
    loading=false;
    install([]);
  }
  function plan(move,bar) {
    if (!available || !move || move.amount<.57 || store.state.voiceRec) {
      if (key) clear();
      return;
    }
    const {band,x,y}=move;
    const token=[band,Math.round(x*3),Math.round(y*3)].join('/');
    if (key===token) return;
    key=token;
    const run=++generation;
    clearTimeout(timer);
    const valid=()=>run===generation && store.state.model===base && !store.state.voiceRec;
    loading=true;
    timer=setTimeout(async()=>{
      try {
        const notes=await score;
        if (!valid()) return;
        const pool=[];
        for (const {track:t,id,family,balance} of records) {
          if (t.mute || store.state.mute?.includes(id) || store.state.solo?.length && !store.state.solo.includes(id)) continue;
          if (!['melody','bass'].includes(family) ||
              [t.bus,t.id,t.ref,t.role].some(v=>/(?:^|[\/_ .-])(?:voce|voci|voice|vocals?|vox|takes?|registrazioni)(?:$|[\/_ .-]|\d)/i.test(v))) continue;
          const events=t.kind==='stem'?notes.get(id):t.events;
          if (!events?.length || !events.some(e=>Number.isFinite(e.note))) continue;
          const info=api.soundInfo?.(t.ref);
          if (base.arr.meta?.voice_takes?.[id] || info?.upload || info?.category==='vocal') continue;
          if (t.kind==='sound' && !t.ref.startsWith('pack:presets/') && info?.category!=='synth' &&
              !(family==='bass' && info?.category==='bass')) continue;
          const soon=events.some(e=>e.t+(e.max_s || info?.duration_s || .5)>=bar*base.barS && e.t<(bar+2)*base.barS);
          const affinity=response(family,band,balance);
          if (affinity<.23 || (band===0 && family!=='bass' && affinity<.6)) continue;
          const suited=band===0 ? family==='bass' : band===1 ? /pad|chord|drone|strings/.test(id)
            : band===2 ? /lead|solo|pluck/.test(id) : /leadhi|counter|wind/.test(id);
          pool.push({id,t,family,events,rank:affinity+(soon ? .45 : 0)+(suited ? .39 : 0)});
        }
        const next=[];
        for (const {id,t,events,family} of pool.sort((a,b)=>b.rank-a.rank).slice(0,move.amount>.86 ? 2 : 1)) {
          const root=t.root_midi ?? events.find(e=>e.note!=null).note;
          const p=await choosePatch(api,{id,family,ref:t.ref,root,band,x,y});
          if (!valid()) return;
          if (!p || next.some(c=>c.ref===p.ref)) continue;
          if (audio.prepareHover && !await audio.prepareHover(p.ref,project)) continue;
          if (!valid()) return;
          next.push({id,ref:p.ref,events:t.kind==='stem'?events:null,name:p.description?.split(' · ')[0] || p.ref.split('/').pop(),
            options:{role:p.role,licence:p.licence,root_midi:p.root_midi,description:p.description,
              gain_db:t.kind==='stem'?Math.min(-3,-8-t.gain_db):Math.min(0,t.sound_gain_db)}});
        }
        if (valid()) install(next);
      } catch {
        if (valid()) install([]);
      } finally {
        if (run===generation) { loading=false; wake(); }
      }
    },85);
  }
  return {plan,clear,get choices(){return choices;},get loading(){return loading;}};
}
