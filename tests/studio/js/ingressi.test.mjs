import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as flush } from 'node:timers/promises';
import { installDom } from './dom-stub.mjs';
import { chooseInput, inputError, levelProbe } from '../../../src/roccia_music/studio/web/js/ingressi.js';

function setup() {
  const calls = [], routes = [], closed = [];
  const node = type => ({
    type,
    connect(to, ch = 0) { routes.push([type, to.type, ch]); to.ch = ch; },
    disconnect() { closed.push(type); },
    getFloatTimeDomainData(buffer) { buffer.fill(this.ch === 1 ? .5 : .125); },
  });
  const ctx = {
    state: 'running', createMediaStreamSource: () => node('source'),
    createChannelSplitter: () => node('split'), createAnalyser: () => node('meter'),
    destination: node('speakers'),
  };
  const track = { getSettings: () => ({ deviceId: 'mic', channelCount: 2 }), stop: () => closed.push('mic') };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const media = {
    async getUserMedia(constraints) { calls.push(constraints); return stream; },
    async enumerateDevices() { return [{ kind: 'audioinput', deviceId: 'mic', label: calls.length ? 'Microfono' : '' }]; },
  };
  return { media, ctx, track, stream, calls, routes, closed };
}

for (const [mode, peak] of [['mono', -18], ['first', -18], ['second', -6], ['stereo', -6]]) {
  test('voice level probe isolates ' + mode + ' without opening a monitor or recording', async () => {
    const { ctx, media, closed, calls, routes } = setup();
    const ticket = new AbortController();
    const read = await levelProbe(ctx, media, 'mic', mode, ticket.signal);
    assert.deepEqual(calls[0].audio.deviceId, { exact: 'mic' });
    assert.equal(calls[0].audio.autoGainControl, false);
    assert.equal(read(), peak);
    assert.ok(!routes.some(r => r.includes('speakers')));
    ticket.abort();
    assert.equal(closed.filter(x => x === 'mic').length, 1);
    assert.equal(closed.filter(x => x === 'meter').length, mode === 'stereo' ? 2 : 1);
  });
}

test('permission arriving after dismissal and mono-only inputs are both released', async () => {
  const { ctx, media, closed, stream, track } = setup();
  const ticket = new AbortController();
  const pending = Promise.withResolvers();
  const checking = levelProbe(ctx, { getUserMedia: () => pending.promise }, '', 'mono', ticket.signal);
  ticket.abort();
  pending.resolve(stream);
  assert.equal(await checking, undefined);
  assert.deepEqual(closed, ['mic']);
  track.getSettings = () => ({ channelCount: 1 });
  await assert.rejects(levelProbe(ctx, media, '', 'second', new AbortController().signal), /Ingresso 2/);
  assert.deepEqual(closed, ['mic', 'mic']);
  assert.match(inputError({name:'NotAllowedError'}), /Consenti/);
  assert.match(inputError({name:'NotReadableError'}), /occupato/);
});

function panel(t, demo = false) {
  const dom = installDom();
  const { El } = dom;
  const rig = setup();
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: rig.media } });
  globalThis.Option = class {
    constructor(text, value) { this.text = text; this.value = value; }
  };
  t.after(() => { delete globalThis.navigator; delete globalThis.Option; dom.stop(); });
  Object.assign(El.prototype, {
    add(item) { this.appendChild(item); }, setAttribute(key, value) { this[key] = value; },
    showModal() { this.open = true; }, close() { this.open = false; this.onclose(); },
  });
  Object.defineProperty(El.prototype, 'length', { set(n) { this.children.length = n - 1; } });
  Object.defineProperty(El.prototype, 'selectedOptions', { get() { return this.children.filter(c => c.value === this.value); } });
  const inputs = new Map(), services = { audio: { ctx: rig.ctx }, api: { demo } };
  const events = [];
  chooseInput(new El('button'), 1, inputs, services, () => events.push(['record', rig.closed.includes('mic')]));
  const dialog = document.body.firstElementChild;
  return { ...rig, inputs, events, dialog, get: s => dialog.querySelector(s) };
}

test('microphone test needs a click, expires at ten seconds, and closes before Applica e registra', async t => {
  const { calls, closed, inputs, events, dialog, get } = panel(t);
  await flush();
  assert.equal(calls.length, 0);
  get('[name=device]').value = 'mic';
  get('[name=mode]').value = 'second';
  await get('.probe').onclick();
  await flush();
  assert.equal(get('meter').value, -6);
  assert.deepEqual(calls[0].audio.channelCount, { min: 2, ideal: 2 });
  t.mock.timers.tick(10000);
  assert.ok(closed.includes('mic'));
  assert.equal(inputs.size, 0);
  assert.match(get('[role=status]').textContent, /terminata/);
  closed.length = 0;
  await get('.probe').onclick();
  await get('.record').onclick();
  assert.deepEqual(events, [['record', true]]);
  assert.equal(dialog.open, false);
  assert.deepEqual(inputs.get(1), { name: 'Microfono', id: 'mic', mode: 'second' });
});

test('closing the voice dialog immediately stops its test', async t => {
  const { dialog, get, closed } = panel(t);
  await flush();
  await get('.probe').onclick();
  dialog.close();
  assert.ok(closed.includes('mic'));
});

test('demo keeps both the recorder and the microphone test off', async t => {
  const { calls, get } = panel(t, true);
  await flush();
  assert.equal(get('.probe').disabled, true);
  assert.equal(get('.record').hidden, true);
  await get('.probe').onclick();
  assert.equal(calls.length, 0);
});
