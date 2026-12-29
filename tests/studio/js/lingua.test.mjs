import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseLanguage } from '../../../src/roccia_music/studio/web/js/lingua.js';

test('interface language follows browser order with English fallback and a limited URL override',()=>{
  assert.equal(chooseLanguage(['IT-ch','en-GB']),'it');
  assert.equal(chooseLanguage(['en-US','it']),'en');
  assert.equal(chooseLanguage(['de','it-IT']),'it');
  assert.equal(chooseLanguage(['ja-JP']),'en');
  assert.equal(chooseLanguage([]),'en');
  assert.equal(chooseLanguage(['it'],'en'),'en');
  assert.equal(chooseLanguage(['en'],'it'),'it');
  assert.equal(chooseLanguage(['it'],'unknown'),'it');
});
