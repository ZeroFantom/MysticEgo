import {test} from 'node:test';
import assert from 'node:assert/strict';
import {previewBranches} from '../src/components/previewBranches.ts';

const row=(id,parentId='')=>({id,parentId});
const pairs=rows=>previewBranches(rows).visible.map(({row,depth})=>[row.id,depth]);

test('dashboard order follows parents and preserves sibling order',()=>{
  assert.deepEqual(pairs([row('a','site'),row('g','o'),row('o'),row('site','g'),row('h','o')]),
    [['o',0],['g',1],['site',2],['a',3],['h',1]]);
});
test('a filtered parent, repeated ID or cycle never hides other rows',()=>{
  const rows=[row('a','b'),row('b','a'),row('local','private'),row('solo','solo'),row('a')];
  assert.deepEqual(pairs(rows),[['local',0],['solo',0],['a',0],['b',1]]);
  assert.equal(previewBranches(rows).total,4);
});
test('long paths stay bounded and expose their full size',()=>{
  const rows=Array.from({length:20000},(_,i)=>row(String(i),i?String(i-1):''));
  const {visible,total}=previewBranches(rows);
  assert.equal(total,20000);
  assert.equal(visible.length,250);
  assert.equal(visible.at(-1).depth,249);
  assert.deepEqual(previewBranches([]),{visible:[],total:0});
});
