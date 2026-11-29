import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createJournal,appendJournal,initializeCheckpoint,verifyCheckpoint,watchdogSweep} from './lab-journal.mjs';
const fixture=fn=>{const root=mkdtempSync(join(tmpdir(),'mystic-watchdog-'));try{const journal=join(root,'journal'),anchor=join(root,'anchor');mkdirSync(journal,{mode:0o700});mkdirSync(anchor,{mode:0o700});fn(journal,anchor)}finally{rmSync(root,{recursive:true,force:true})}};
test('checkpoint detects loss of a previously witnessed final event',()=>fixture((dir,anchor)=>{
 const j=createJournal(dir,'run-1','account-1',['orchestra']);initializeCheckpoint(dir,anchor);
 appendJournal(dir,j.revision,{type:'intent',at:1000,role:'orchestra'});
 const witnessed=watchdogSweep(dir,anchor,1001);assert.equal(witnessed.revision,1);
 rmSync(join(dir,'000001.json'));
 assert.throws(()=>verifyCheckpoint(dir,anchor),/checkpoint/i);
 assert.throws(()=>watchdogSweep(dir,anchor,2000),/checkpoint/i);
}));
test('external sweep advances deadline and anchors its own transitions',()=>fixture((dir,anchor)=>{
 const j=createJournal(dir,'run-1','account-1',['orchestra']);initializeCheckpoint(dir,anchor);
 appendJournal(dir,j.revision,{type:'intent',at:1000,role:'orchestra'});
 const a=watchdogSweep(dir,anchor,721000);assert.equal(a.state.phase,'cleanup');assert.equal(a.state.deadline,901000);
 const b=watchdogSweep(dir,anchor,901000);assert.equal(b.state.phase,'cleanup-pending');assert.equal(b.state.resources[0].id,null);
 assert.equal(verifyCheckpoint(dir,anchor).anchoredRevision,b.revision);
 assert.equal(watchdogSweep(dir,anchor,902000).revision,b.revision);
}));
test('missing anchor, late initialization and overlapping directories fail closed',()=>fixture((dir,anchor)=>{
 const j=createJournal(dir,'run-1','account-1',['orchestra']);
 assert.throws(()=>watchdogSweep(dir,anchor,1000),/checkpoint/i);
 assert.throws(()=>initializeCheckpoint(dir,dir),/separate/i);
 appendJournal(dir,j.revision,{type:'intent',at:1000,role:'orchestra'});
 assert.throws(()=>initializeCheckpoint(dir,anchor),/revision zero/i);
}));
test('checkpoint mismatch detects a valid but different journal',()=>fixture((dir,anchor)=>{
 createJournal(dir,'run-1','account-1',['orchestra']);initializeCheckpoint(dir,anchor);
 rmSync(join(dir,'000000.json'));createJournal(dir,'run-2','account-1',['orchestra']);
 assert.throws(()=>verifyCheckpoint(dir,anchor),/checkpoint/i);
}));
test('checkpoint corruption and lost checkpoint header stop the watchdog',()=>fixture((dir,anchor)=>{
 createJournal(dir,'run-1','account-1',['orchestra']);initializeCheckpoint(dir,anchor);
 const path=join(anchor,'000000.json'),data=JSON.parse(readFileSync(path,'utf8'));
 data.body.journalChecksum='0'.repeat(64);writeFileSync(path,JSON.stringify(data));
 assert.throws(()=>watchdogSweep(dir,anchor,1000),/checksum/i);
 rmSync(path);assert.throws(()=>watchdogSweep(dir,anchor,1000),/checkpoint/i);
}));
