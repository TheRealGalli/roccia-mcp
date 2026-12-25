import test from 'node:test';
import assert from 'node:assert/strict';
import { spotlight, steps } from '../../../src/roccia_music/studio/web/js/demo-tour.js';

test('desktop spotlight follows both canvas and DOM controls within the viewport', () => {
  assert.deepEqual(spotlight({left:38,top:15,width:32,height:18},1440,900),
    {x:31,y:8,w:46,h:32});
  assert.deepEqual(spotlight({x:-10,y:720,width:2000,height:130},1280,768),
    {x:0,y:713,w:1280,h:55});
  for (const rect of [null, {}, {width:50,height:5}, {x:3,y:7,width:50,height:0},
    {x:1200,y:0,width:5,height:14}]) {
    assert.equal(spotlight(rect,1024,768),null);
  }
});

test('the first demo can start without a song and follows the project through to a master', () => {
  assert.deepEqual(steps.map(([stage]) => stage), [
    'project','kick','bass','music','full','library','constellation','voice',
    'mix','versions','master','finale',
  ]);
  assert.match(steps[0][2], /temporaneo/);
  assert.match(steps.find(([id]) => id === 'voice')[2], /microfono resta spento/);
});
