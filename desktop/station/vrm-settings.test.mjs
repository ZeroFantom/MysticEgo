import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {mkdtemp,writeFile,truncate,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createVrmSettings,vrmFrame} from './vrm-settings.mjs';

function fixture(){
  const child=Object.assign(new EventEmitter(),{connected:true});
  const state={child,epoch:0,owner:3,messages:[],pick:()=>null};
  child.send=frame=>{
    state.messages.push(frame);
    child.emit('message',{type:'audit-vrm-reply',ticket:'wrong',status:'invalid'});
    child.emit('message',{type:'audit-vrm-reply',ticket:frame.ticket,status:'applied',path:'not-for-ui'});
  };
  state.set=createVrmSettings({target:()=>state.child,active:g=>g===state.owner,epoch:()=>state.epoch,pick:()=>state.pick()});
  return state;
}
test('owner can scale and reset only a connected private companion',async()=>{
  const q=fixture();
  for(const [g,op,param] of [[4,'reset'],[3,'scale',140],[3,'scale',74],[3,'scale',76],[3,'scale','100'],[3,'choose','/tmp/x.vrm'],[3,'eval']])
    assert.equal((await q.set(g,op,param)).ok,false);
  assert.equal(q.messages.length,0);
  assert.deepEqual(await q.set(3,'scale',110),{ok:true,status:'applied'});
  assert.equal(q.messages[0].percent,110);
  assert.equal((await q.set(3,'reset')).ok,true);
  assert.equal(q.child.listenerCount('message'),0);
  q.child.connected=false;
  assert.equal((await q.set(3,'reset')).ok,false);
});
test('cancel, lock, owner change and companion replacement invalidate pending picks',async()=>{
  const q=fixture();
  assert.equal((await q.set(3,'choose')).status,'cancelled');
  for(const change of [q=>q.owner++,q=>q.epoch++,q=>q.child=null]){
    const q=fixture();
    q.pick=()=>{change(q);return join(tmpdir(),'chosen.vrm')};
    assert.equal((await q.set(3,'choose')).ok,false);
    assert.equal(q.messages.length,0);
  }
});
test('the renderer receives bounded model bytes only, never the chosen path',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'audit-vrm-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,'private.VRM');
  const bytes=Buffer.alloc(64,7);
  await writeFile(file,bytes);
  const message={type:'audit-vrm-setting',ticket:randomUUID(),action:'choose',file};
  const frame=await vrmFrame(message);
  assert.deepEqual(Object.keys(frame).sort(),['action','data','ticket']);
  assert.deepEqual(Buffer.from(frame.data),bytes);
  assert.equal(await vrmFrame({...message,file:'relative.vrm'}),null);
  assert.equal(await vrmFrame({...message,extra:true}),null);
  await truncate(file,24*1024*1024+1);
  assert.equal(await vrmFrame(message),null);
});
