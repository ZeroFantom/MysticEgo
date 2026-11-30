import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createJournal,readJournal,appendJournal,sweepJournal} from './lab-journal.mjs';
const fixture=fn=>{const dir=mkdtempSync(join(tmpdir(),'mystic-lab-'));try{fn(dir)}finally{rmSync(dir,{recursive:true,force:true})}};
test('replay preserves deadline and unresolved intent across process restart',()=>fixture(dir=>{
 let j=createJournal(dir,'sim-1','sim-account',['orchestra','global']);
 j=appendJournal(dir,j.revision,{type:'intent',at:1000,role:'orchestra'});
 assert.equal(readJournal(dir).state.deadline,901000);
 assert.equal(readJournal(dir).state.resources[0].state,'intent');
 assert.throws(()=>appendJournal(dir,j.revision,{type:'intent',at:1001,role:'global'}));
 const swept=sweepJournal(dir,901000);
 assert.equal(swept.state.phase,'cleanup-pending');
 assert.equal(swept.state.deadline,901000);
 assert.equal(readJournal(dir).state.resources[0].state,'intent');
}));
test('stale writer cannot overwrite committed event or change identity',()=>fixture(dir=>{
 const a=createJournal(dir,'sim-1','sim-account',['orchestra']);
 const b=appendJournal(dir,a.revision,{type:'intent',at:1000,role:'orchestra'});
 assert.throws(()=>appendJournal(dir,a.revision,{type:'stop',at:1001}),/revision/i);
 assert.throws(()=>createJournal(dir,'other','other',['global']));
 assert.equal(readJournal(dir).revision,b.revision);
}));
test('invalid event and unexpected secret field are not written',()=>fixture(dir=>{
 const a=createJournal(dir,'sim-1','sim-account',['orchestra']);
 assert.throws(()=>appendJournal(dir,a.revision,{type:'intent',at:1000,role:'orchestra',token:'DO-NOT-STORE'}));
 assert.throws(()=>appendJournal(dir,a.revision,{type:'delete-intent',at:1000,id:'123'}));
 assert.equal(readJournal(dir).revision,a.revision);
 assert(!readdirSync(dir).some(name=>readFileSync(join(dir,name),'utf8').includes('DO-NOT-STORE')));
}));
test('corrupt or missing event fails closed rather than starting a fresh run',()=>fixture(dir=>{
 let a=createJournal(dir,'sim-1','sim-account',['orchestra']);
 a=appendJournal(dir,a.revision,{type:'intent',at:1000,role:'orchestra'});
 a=appendJournal(dir,a.revision,{type:'unknown',at:1001,role:'orchestra'});
 const first=join(dir,'000001.json'),data=JSON.parse(readFileSync(first,'utf8'));
 data.body.event.at=9999;writeFileSync(first,JSON.stringify(data));
 assert.throws(()=>readJournal(dir),/checksum/i);
 assert.throws(()=>sweepJournal(dir,999999));
 rmSync(first);assert.throws(()=>readJournal(dir),/sequence/i);
}));
test('sweep starts cleanup at minute 12 and never marks an unknown order absent',()=>fixture(dir=>{
 let a=createJournal(dir,'sim-1','sim-account',['orchestra']);
 a=appendJournal(dir,a.revision,{type:'intent',at:1000,role:'orchestra'});
 assert.equal(sweepJournal(dir,720999).revision,a.revision);
 const b=sweepJournal(dir,721000);assert.equal(b.state.phase,'cleanup');
 const c=sweepJournal(dir,901000);assert.equal(c.state.phase,'cleanup-pending');
 assert.equal(sweepJournal(dir,902000).revision,c.revision);
 assert.equal(c.state.resources[0].id,null);
 assert.throws(()=>sweepJournal(dir,900000),/clock/i);
}));
