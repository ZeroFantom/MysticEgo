import {test} from 'node:test';
import assert from 'node:assert/strict';
import {newRun,advance} from './lab-lifecycle.mjs';
const start=()=>newRun('run-1','account-1',['orchestra','global']);
const ev=(s,type,at,extra={})=>advance(s,{type,at,...extra});
const intent=(s,at=1000)=>ev(s,'intent',at,{role:'orchestra'});
const row=(role='orchestra',id='101')=>({id,role,run:'run-1',account:'account-1'});
const inventory=(s,at,rows)=>ev(s,'inventory',at,{account:'account-1',complete:true,rows});
test('TTL starts on first intent, stops work at minute 12, and never extends',()=>{
 let s=intent(start());assert.equal(s.deadline,901000);assert.equal(s.cleanupAt,721000);
 s=ev(s,'created',2000,row());s=ev(s,'tick',721000);assert.equal(s.phase,'cleanup');
 assert.throws(()=>ev(s,'intent',721001,{role:'global'}));
 s=ev(s,'tick',901000);assert.equal(s.phase,'cleanup-pending');assert.equal(s.deadline,901000);
});
test('unknown create must reconcile before any further request or completion',()=>{
 let s=intent(start());s=ev(s,'unknown',2000,{role:'orchestra'});
 assert.equal(s.phase,'cleanup');assert.throws(()=>ev(s,'intent',3000,{role:'global'}));
 s=inventory(s,4000,[]);assert.equal(s.phase,'cleanup');
 s=inventory(s,5000,[row()]);assert.equal(s.resources[0].id,'101');
 s=ev(s,'delete-intent',5001,{id:'101'});assert.notEqual(s.phase,'cleaned');
 s=inventory(s,6000,[]);assert.equal(s.phase,'cleaned');
});
test('never delete a foreign or unverified ID; complete inventory is mandatory',()=>{
 let s=ev(intent(start()),'created',2000,row());s=ev(s,'stop',3000);
 assert.throws(()=>ev(s,'delete-intent',3001,{id:'101'}));
 assert.throws(()=>ev(s,'inventory',4000,{account:'account-1',complete:false,rows:[]}));
 assert.throws(()=>inventory(s,4000,[{...row(),run:'another-run'}]));
 s=inventory(s,4000,[row(),{id:'999',account:'account-1',run:'other',role:'global'}]);
 assert.throws(()=>ev(s,'delete-intent',4001,{id:'999'}));
 s=ev(s,'delete-intent',4001,{id:'101'});s=inventory(s,5000,[row()]);assert.notEqual(s.phase,'cleaned');
 s=inventory(s,6000,[]);assert.equal(s.phase,'cleaned');
});
test('snapshot survives JSON restart, refuses clock rollback, and never retries unknown creation',()=>{
 let s=JSON.parse(JSON.stringify(intent(start())));assert.throws(()=>ev(s,'intent',1001,{role:'global'}));
 assert.throws(()=>ev(s,'tick',999));s=ev(s,'tick',901000);assert.equal(s.phase,'cleanup-pending');
 s=inventory(s,902000,[]);assert.equal(s.phase,'cleanup-pending');
});
