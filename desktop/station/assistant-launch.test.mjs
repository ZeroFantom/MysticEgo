import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm,chmod,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAssistantLaunch} from './assistant-launch.mjs';
function setup(options={}){
  const events=[];
  const launch=createAssistantLaunch({active:g=>g===7,apps:()=>({player:'/fake/player'}),
    authorize:()=>{events.push('authorize');return true},confirm:(alias,file)=>{events.push([alias,file]);return true},
    inspect:async()=>'same',start:(...args)=>{events.push(args)},...options});
  return {launch,events};
}
test('only an exact local alias and active owner can reach the confirmation',async()=>{
  const {launch,events}=setup();
  for(const name of ['constructor','__proto__','player --args','player;ls','https://example.org','unknown','PLAYER',{},['player']])
    assert.equal((await launch(7,name)).reason,'unknown');
  assert.equal((await launch(8,'player')).reason,'denied');
  assert.deepEqual(events,[]);
  assert.ok((await launch(7,'player')).ok);
  assert.deepEqual(events,['authorize',['player','/fake/player'],'authorize',['/fake/player']]);
});
test('refusal, lock, expired grant and an exchanged executable fail closed',async()=>{
  for(const scenario of ['no','lock','revoke','replace','error']){
    let accepted=false;
    const {launch,events}=setup({
      confirm:()=>{accepted=true;return scenario!=='no'},
      epoch:()=>Number(accepted&&scenario==='lock'),
      authorize:()=>!accepted||scenario!=='revoke',
      inspect:()=>accepted&&scenario==='replace'?'replaced':'original',
      ...(scenario==='error'?{start:()=>{throw Error('private path')}}:{})
    });
    const result=await launch(7,'player');
    assert.equal(result.ok,false);assert.ok(!JSON.stringify(result).includes('private'));
    assert.deepEqual(events,[]);
  }
});
test('a pending dialog excludes concurrent launches',async()=>{
  let done;
  const wait=new Promise(resolve=>{done=resolve});
  const {launch}=setup({confirm:()=>wait});
  const pending=launch(7,'player');
  assert.equal((await launch(7,'player')).reason,'busy');
  done(false);
  assert.equal((await pending).reason,'cancelled');
});
test('native path check rejects links and rechecks file changes after the dialog',{skip:process.platform==='win32'},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'audit-launch-'));
  try{
    const file=join(dir,'file'),link=join(dir,'link');
    await writeFile(file,'fake');
    await chmod(file,0o700);
    await symlink(file,link);
    const {launch,events}=setup({inspect:undefined,apps:()=>({file,link}),
      confirm:async()=>{await writeFile(file,'changed');return true}});
    assert.equal((await launch(7,'link')).reason,'changed');
    assert.equal((await launch(7,'file')).reason,'changed');
    assert.deepEqual(events,['authorize','authorize','authorize']);
  }finally{await rm(dir,{recursive:true,force:true})}
});
test('real process receives neither command arguments nor private environment',{skip:process.platform!=='linux'},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'audit-argv-'));
  const file=join(dir,'sample');
  process.env.MYSTICEGO_TEST_SECRET='never-share';
  try{
    await writeFile(file,'#!/bin/sh\n[ "$#" -eq 0 ] && [ -z "$MYSTICEGO_TEST_SECRET" ] && touch ok\n',{mode:0o700});
    const {launch}=setup({inspect:undefined,start:undefined,apps:()=>({sample:file})});
    assert.ok((await launch(7,'sample')).ok);
    const {access}=await import('node:fs/promises');
    for(let i=0;i<100;i++){
      if(await access(join(dir,'ok')).then(()=>true,()=>false))return;
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    assert.fail('test process did not confirm clean environment');
  }finally{delete process.env.MYSTICEGO_TEST_SECRET;await rm(dir,{recursive:true,force:true})}
});
