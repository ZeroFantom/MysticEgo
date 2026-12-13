import assert from 'node:assert/strict';
import {test} from 'node:test';
import {siteInventory} from './site-inventory.mjs';

const node=(kind,id,parentId,enabled=true)=>({kind,id,name:id,parentId,enabled});
const site=node('local','A','organization');
const report={seen:'2026-12-13T09:00:00Z',error:'private logs',inventory:{
  platform:'linux',architecture:'x64',logicalProcessors:4,hostname:'private',
}};
test('Local exposes only its immediate Agent children, bounded fields and no machine details for disabled agents',()=>{
  const list=siteInventory([{node:site},{node:node('agent','desk','A'),report},
    {node:node('audit','home','A'),report},{node:node('agent','another-site','B'),report},
    {node:node('agent','inactive','A',false),report},{node:node('agent','older-client','A'),report:{seen:report.seen}}],
  'A','organization');
  assert.deepEqual(list.map(row=>row.name),['desk','inactive','older-client']);
  assert.deepEqual(list[0],{name:'desk',enabled:true,seen:report.seen,platform:'linux',architecture:'x64',logicalProcessors:4});
  assert.equal(list[1].platform,undefined);
  assert.equal(list[2].platform,undefined);
});
test('A removed, disabled or reassigned Local cannot open an inventory',()=>{
  for(const rows of [[],[{node:{...site,enabled:false}}],[{node:{...site,parentId:'other'}}]])
    assert.throws(()=>siteInventory(rows,'A','organization'));
});
