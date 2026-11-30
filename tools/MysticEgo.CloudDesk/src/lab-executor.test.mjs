import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createJournal,initializeCheckpoint,appendJournal,verifyCheckpoint} from './lab-journal.mjs';
import * as executor from './lab-executor.mjs';
const fixture=fn=>{const root=mkdtempSync(join(tmpdir(),'mystic-executor-'));try{const dir=join(root,'journal'),anchor=join(root,'anchor');mkdirSync(dir,{mode:0o700});mkdirSync(anchor,{mode:0o700});createJournal(dir,'run-1','account-1',['orchestra','global']);initializeCheckpoint(dir,anchor);fn(dir,anchor)}finally{rmSync(root,{recursive:true,force:true})}};
const other={id:'foreign-1',account:'account-1',run:'other-run',role:'orchestra'};
const provider=()=>new executor.SimulatedProvider([other]);
const step=(dir,anchor,p,now,fault='none')=>executor.simulateStep({dir,anchor,provider:p,now,fault});
test('creates two simulated roles, cleans at minute 12 and preserves another run',()=>fixture((dir,anchor)=>{
 const p=provider();assert.equal(step(dir,anchor,p,1000).state.resources.length,1);assert.equal(step(dir,anchor,p,2000).state.resources.length,2);
 const ready=step(dir,anchor,p,3000);assert.equal(ready.state.phase,'running');assert.equal(p.inventory('account-1').rows.length,3);
 step(dir,anchor,p,721000);step(dir,anchor,p,722000);const done=step(dir,anchor,p,723000);
 assert.equal(done.state.phase,'cleaned');assert.equal(done.state.deadline,901000);assert.deepEqual(p.inventory('account-1').rows,[other]);assert.equal(done.anchoredRevision,done.revision);
}));
test('lost create response is reconciled without a duplicate create',()=>fixture((dir,anchor)=>{
 const p=provider();const unknown=step(dir,anchor,p,1000,'create-after');assert.equal(unknown.state.phase,'cleanup');assert.equal(unknown.state.resources[0].state,'unknown');assert.equal(p.inventory('account-1').rows.length,2);
 step(dir,anchor,p,2000);const done=step(dir,anchor,p,3000);assert.equal(done.state.phase,'cleaned');assert.equal(done.state.resources.length,1);assert.deepEqual(p.inventory('account-1').rows,[other]);
}));
test('unknown create before commit stays unresolved after deadline',()=>fixture((dir,anchor)=>{
 const p=provider();step(dir,anchor,p,1000,'create-before');const a=step(dir,anchor,p,901000);assert.equal(a.state.phase,'cleanup-pending');assert.equal(a.state.resources[0].id,null);assert.deepEqual(p.inventory('account-1').rows,[other]);
}));
test('incomplete inventory blocks deletion and lost delete receipt is reconciled',()=>fixture((dir,anchor)=>{
 const p=provider();step(dir,anchor,p,1000);const a=step(dir,anchor,p,721000,'inventory-partial');assert.equal(a.state.phase,'cleanup');assert.equal(p.inventory('account-1').rows.length,2);
 const b=step(dir,anchor,p,722000,'delete-after');assert.equal(b.state.resources[0].state,'delete-intent');assert.deepEqual(p.inventory('account-1').rows,[other]);assert.equal(step(dir,anchor,p,723000).state.phase,'cleaned');
}));
test('recovery from a saved intent never resends create, even without a provider record',()=>fixture((dir,anchor)=>{
 const p=provider(),j=verifyCheckpoint(dir,anchor);appendJournal(dir,j.revision,{type:'intent',at:1000,role:'orchestra'});
 const a=step(dir,anchor,p,2000);assert.equal(a.state.phase,'cleanup');assert.equal(a.state.resources[0].state,'unknown');assert.deepEqual(p.inventory('account-1').rows,[other]);
}));
test('mock adapter refuses foreign exact ID and executor refuses arbitrary adapter',()=>fixture((dir,anchor)=>{
 const p=provider();assert.throws(()=>p.remove({id:other.id,account:other.account,run:'run-1',role:other.role}),/ownership/i);assert.deepEqual(p.inventory('account-1').rows,[other]);
 assert.throws(()=>step(dir,anchor,{create(){throw Error('called')}},1000),/simulation/i);
}));
