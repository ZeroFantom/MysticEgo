import test from 'node:test';
import assert from 'node:assert/strict';
import {downloadNames,reviewNames} from './download-check.mjs';

test('old kits, incomplete downloads and ambiguous words do not trigger a match',()=>{
  assert.equal(downloadNames(undefined),null);
  const result=reviewNames(['setup.exe','Steam.msi','umbrella.exe','cs2-anticheat.exe','dota2.zip',
    'neverlose.exe.part','neverlose.crdownload','aimware.exe.txt','archive.zip.exe','neverlose.exe.png']);
  assert.deepEqual(result,{checked:6,skipped:4,matches:[]});
});
test('bounded literal club entries match game, Unicode case, duplicates and versions without partial hits',()=>{
  const kit={cs2:['Мой-пример','Code 1'],dota2:['Sample List']};
  const files=['МОЙ_ПРИМЕР (2).zip','Code-1.exe','Code-10.exe','Sample List v1.3.0.msi','CS2 Wallhack.exe','Melonity.zip'];
  const result=reviewNames(files,kit);
  assert.equal(result.checked,6);
  assert.deepEqual(result.matches.map(m=>m.games),[['cs2'],['cs2'],['dota2'],['cs2'],['dota2']]);
  assert.equal(result.matches.some(m=>m.filename==='Code-10.exe'),false);
  assert.equal(reviewNames(files).matches.length,2);
});
test('invalid or altered lists cannot supply patterns, executable data or an external source',()=>{
  for(const cs2 of [['a.*b'],['..'],['<tag>'],['a/bcde'],['file.zip'],['test','T-EST'],['setup'],
    ['1234'],['abc-'],['abc'],[null],['a'.repeat(49)],Array.from({length:33},(_,i)=>'Name'+i),null,{}])
    assert.throws(()=>downloadNames({cs2,dota2:[]}));
  assert.throws(()=>downloadNames({cs2:[],dota2:[],url:'https://example.invalid/'}));
  assert.deepEqual(reviewNames(['../neverlose.zip','C:\\neverlose.zip','\u202eneverlose.exe']),{checked:0,skipped:3,matches:[]});
});
