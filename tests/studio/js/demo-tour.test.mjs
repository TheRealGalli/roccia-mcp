import test from 'node:test';
import assert from 'node:assert/strict';
import { spotlight, steps, positionCard, chapterFor, chapters } from '../../../src/roccia_music/studio/web/js/demo-tour.js';

test('desktop spotlight follows both canvas and DOM controls within the viewport', () => {
  assert.deepEqual(spotlight({left:38,top:15,width:32,height:18},1440,900),
    {x:31,y:8,w:46,h:32});
  assert.deepEqual(spotlight({left:38,top:15,width:32,height:18},1440,900,0),
    {x:38,y:15,w:32,h:18});
  assert.deepEqual(spotlight({x:-10,y:720,width:2000,height:130},1280,768),
    {x:0,y:713,w:1280,h:55});
  for (const rect of [null, {}, {width:50,height:5}, {x:3,y:7,width:50,height:0},
    {x:1200,y:0,width:5,height:14}]) {
    assert.equal(spotlight(rect,1024,768),null);
  }
});

test('the first demo can start without a song and follows the project through to a master', () => {
  assert.deepEqual(steps.map(([stage]) => stage), [
    'project','setup','kick','bass','music','full','lines','chat','solo',
    'library','constellation','save','voice','input','start','takes',
    'doubles','comp','vocalchat','mix','auto','versions','master','stems','daw','finale',
  ]);
  assert.match(steps[0][2], /temporaneo/);
  assert.match(steps.find(([id]) => id === 'voice')[2], /microfono resta spento/);
  assert.match(steps.find(([id]) => id === 'comp')[2], /0–3 di T1.*4–7 di T2/);
});

test('the guide points to the live controls without covering them', () => {
  const w = 366, h = 275;
  for (const [arrow, box] of Object.entries({
    top: {x:940, y:60, w:44, h:40},
    bottom: {x:10, y:630, w:900, h:68},
    left: {x:10, y:60, w:618, h:596},
    right: {x:650, y:90, w:360, h:480},
  })) {
    const p = positionCard(box,1024,710,w,h);
    assert.equal(p.arrow,arrow);
    assert.ok(p.x >= 12 && p.y >= 12 && p.x+w <= 1012 && p.y+h <= 698);
    assert.ok(p.x+w <= box.x || p.x >= box.x+box.w || p.y+h <= box.y || p.y >= box.y+box.h);
  }
  assert.deepEqual(positionCard(null,1024,710,w,h),{x:329,y:217.5,arrow:'none'});
  const small = positionCard({x:0,y:0,w:568,h:330},568,330,366,270);
  assert.equal(small.arrow,'none');
  assert.ok(small.x >= 12 && small.y >= 12 && small.x+366 <= 556 && small.y+270 <= 318);
});

test('chapters begin at a real step and cover the whole manual walkthrough', () => {
  const starts = chapters.map(([id]) => id);
  assert.deepEqual(starts, ['project','kick','lines','library','voice','doubles','mix','master','finale']);
  let active;
  steps.forEach(([id],index) => {
    if (starts.includes(id)) active=id;
    assert.equal(chapterFor(index),active,id);
  });
});

test('chat examples are reusable outside the temporary Studio folder', () => {
  const asks = new Map(steps.filter(s => s[3]).map(([id,,,request]) => [id,request]));
  for (const id of ['setup','kick','chat','library','comp','vocalchat','mix','stems','daw','finale']) {
    assert.ok(asks.get(id)?.length > 40,id);
    assert.doesNotMatch(asks.get(id),/demo-supercastle|progetti\/|#0[478]/i);
  }
  assert.match(asks.get('setup'),/github.com/);
  assert.match(asks.get('comp'),/take 1.*take 2/);
  assert.match(asks.get('daw'),/MIDI.*REAPER/);
});
