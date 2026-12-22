// The sampler keeps the clock, meters and editable strips running. Only
// the monitor switches to the aligned master when nothing is being changed.
export function currentMaster(state,model) {
  const p=state.project;
  if (!model || !p || (model.project?.p ?? model.project)!==p.p || state.version!==model.version) return null;
  const r=p.versioni?.find(v=>v.nome===model.version)?.render;
  return r?.mix && (r.report || p.finale===model.version) ? r : null;
}

export function unchanged(state,s) {
  return state.model===s.model && (!state.dirty || s.score===s.model.arr) && !state.voiceRec && !s.isolation &&
    !s.phraseTrial && !s.previewParents && !s.libraryOnly && !s.libraryGroup &&
    !s.live.size && !s.overrides.size && !s.mute.length && !s.solo.length &&
    !s.firstMix && !s.monitorMix && (!s.layer || s.autoOn);
}

// Centre playback on the same downbeat as the sampler, including its
// compressor latency. Never send the file through the master a second time.
export function referenceMonitor(ctx,gate,destination,delay) {
  let current=null;
  function clear(t) {
    if (!current) return;
    const {node,gain}=current;
    current=null;
    gain.gain.cancelScheduledValues(t+delay);
    gain.gain.setTargetAtTime(0,t+delay,.004);
    node.stop(t+delay+.032);
    gate.gain.cancelScheduledValues(t);
    gate.gain.setTargetAtTime(1,t,.004);
  }
  function sync(buffer,at,offset,loop,initial=false) {
    if (buffer===current?.node.buffer && !initial) return;
    clear(at);
    if (!buffer || offset>=buffer.duration || (loop && loop[1]>buffer.duration+.001)) return;
    const node=ctx.createBufferSource(), gain=ctx.createGain();
    node.buffer=buffer;
    if (loop) {
      node.loop=true;
      [node.loopStart,node.loopEnd]=loop;
    }
    node.connect(gain);
    gain.connect(destination);
    gain.gain.value=0;
    node.onended=()=>{
      node.disconnect();
      gain.disconnect();
      if (current?.node===node) {
        current=null;
        gate.gain.setTargetAtTime(1,ctx.currentTime,.004);
      }
    };
    node.start(at+delay,offset);
    current={node,gain};
    gate.gain.cancelScheduledValues(at);
    if (initial) {
      gate.gain.setValueAtTime(0,at);
      gain.gain.setValueAtTime(0,at+delay);
      gain.gain.linearRampToValueAtTime(1,at+delay+.004);
    } else {
      gate.gain.setTargetAtTime(0,at,.006);
      gain.gain.setTargetAtTime(1,at+delay,.006);
    }
  }
  return {sync,clear};
}
