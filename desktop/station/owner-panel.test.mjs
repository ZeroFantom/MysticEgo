import test from 'node:test';
import assert from 'node:assert/strict';
import {captureOwnerProfile,createOwnerPanel} from './owner-panel.mjs';

const user={
  id:'private-id',login:'synthetic',nickname:'  User  ',isActive:true,statusText:'Testing',
  createdAt:'2026-03-05T12:15:40.1234567',lastLoginAt:'2026-12-17T15:40:00+03:00',
  avatarUrl:'https://private.test/',createdByUserId:'private-id',roles:['private-role']
};
const card={nickname:'User',statusText:'Testing',createdAt:'2026-03-05T12:15:40.123Z',lastLoginAt:'2026-12-17T12:40:00.000Z'};
const session={ownerProfile:captureOwnerProfile(user),central:'https://example.test',token:'private-token'};
const cpu=(user,idle)=>({model:'private-model',times:{user,idle,nice:0,sys:0,irq:0}});
const fail=()=>assert.fail('Unexpected call');
const setup=options=>createOwnerPanel({
  isAgent:false,active:g=>g===7,authorized:fail,request:fail,home:'/private-volume',
  system:{cpus:fail,totalmem:fail,freemem:fail},disk:fail,pause:async()=>{},...options
});

test('Auth profile is an explicit projection of display fields in UTC',()=>{
  assert.deepEqual(captureOwnerProfile(user),card);
  assert.deepEqual(captureOwnerProfile({...user,nickname:' ',statusText:'\n',createdAt:'unexpected',lastLoginAt:null}),
    {nickname:'synthetic',statusText:null,createdAt:null,lastLoginAt:null});
  assert.equal(captureOwnerProfile({...user,isActive:false}),null);
  assert.equal(captureOwnerProfile({...user,id:undefined}),null);
  assert.equal(captureOwnerProfile({...user,statusText:'x'.repeat(201)}).statusText,null);
});

test('profile requires a current HTTPS session and never returns application credentials, roles or owner IDs',async()=>{
  const events=[];
  const panel=setup({
    authorized:async()=>{events.push('auth');return session},
    request:async(auth,route)=>{events.push(route);assert.equal(auth,session);return Response.json({active:true,id:'private'})}
  });
  assert.deepEqual(events,[]);
  assert.deepEqual(await panel.profile(7),card);
  assert.deepEqual(events,['auth','sessions/current']);
  for(const request of [async()=>Response.error(),async()=>Response.json({active:false}),
    async()=>new Response('private'),async()=>{throw Error('private')}]){
    await assert.rejects(setup({authorized:async()=>session,request}).profile(7),error=>!error.message.includes('private'));
  }
  await assert.rejects(setup({authorized:async()=>({...session,central:'http://127.0.0.1'})}).profile(7));
});

test('rejects Agent and stale, locked or missing sessions without collecting data',async()=>{
  const events=[];
  const trace=()=>events.push(1);
  for(const [options,generation] of [[{isAgent:true},7],[{active:()=>false},7],[{},8],[{},null],[{},'7']]){
    const panel=setup({...options,authorized:trace,request:trace,disk:trace,system:{cpus:trace,totalmem:trace}});
    await assert.rejects(panel.stats(generation));
    await assert.rejects(panel.profile(generation));
  }
  assert.deepEqual(events,[]);
});

test('account changes during authentication, verification, sampling and disk reads discard results',async()=>{
  for(const stage of ['auth','session','sample','disk']){
    let valid=true;
    const panel=setup({
      active:()=>valid,
      authorized:async()=>{if(stage==='auth')valid=false;return session},
      request:async()=>{if(stage==='session')valid=false;return Response.json({active:true})},
      system:{cpus:()=>[],totalmem:()=>100,freemem:()=>42},
      pause:async()=>{if(stage==='sample')valid=false},
      disk:async()=>{if(stage==='disk')valid=false;return {bsize:4096n,blocks:4n,bfree:3n}}
    });
    await assert.rejects(stage==='auth'||stage==='session'?panel.profile(7):panel.stats(7));
  }
});

test('CPU usage is weighted across cores, RAM and volume usage are bytes, no network lookup or duplicate probes',async()=>{
  const calls=[];
  const samples=[[cpu(20,10),cpu(40,20)],[cpu(20,40),cpu(50,20)]];
  const panel=setup({
    authorized:()=>calls.push('network'),request:()=>calls.push('network'),
    system:{cpus:()=>samples.shift(),totalmem:()=>1024,freemem:()=>124},
    pause:async ms=>calls.push(ms),
    disk:async path=>{calls.push(path);return {bsize:4096n,blocks:10n,bfree:2n,bavail:1n}}
  });
  const result={cpuPercent:25,ramTotal:1024,ramUsed:900,diskUsed:32768,diskTotal:40960};
  assert.deepEqual(await Promise.all([panel.stats(7,'bad-path'),panel.stats(7)]),[result,result]);
  assert.deepEqual(calls,['/private-volume',300]);
});

test('unavailable counters are null and sensitive errors do not leave the main process',async()=>{
  const samples=[[cpu(10,20)],[cpu(10,10)]];
  const panel=setup({
    system:{cpus:()=>samples.shift(),totalmem:()=>100,freemem:()=>101},
    disk:async()=>{throw Error('/private-volume')}
  });
  assert.deepEqual(await panel.stats(7),{cpuPercent:null,ramUsed:null,ramTotal:null,diskUsed:null,diskTotal:null});
});
