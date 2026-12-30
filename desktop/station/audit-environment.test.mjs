import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,mkdir,rm} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {createEnvironmentCheck} from './audit-environment.mjs';

const linux={XDG_SESSION_TYPE:'wayland',DISPLAY:':0',DBUS_SESSION_BUS_ADDRESS:'unix:path=/run/user/1000/bus'};
async function fixture(t){
  const root=await mkdtemp(join(tmpdir(),'audit-check-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const dotnet=join(root,'dotnet'),installer=join(root,'runtime','app','bin','MysticEgo.Installer.dll');
  const model=join(root,'runtime','avatars','mysticego.vrm');
  async function put(file,content='test'){
    await mkdir(dirname(file),{recursive:true});
    await writeFile(file,content,{mode:0o700});
  }
  for(const file of [dotnet,installer,...['main.mjs','preload.cjs','dist/index.html'].map(name=>join(root,'desktop',name))])await put(file);
  const bytes=Buffer.alloc(24);
  bytes.write('glTF');bytes.writeUInt32LE(2,4);bytes.writeUInt32LE(24,8);
  bytes.writeUInt32LE(4,12);bytes.write('JSON{}  ',16);
  await put(model,bytes);
  const requests=[],commands=[];
  const options={root,dotnet,installer,platform:'linux',env:linux,offline:{available:()=>true},
    request:async(...args)=>{requests.push(args);return Response.json({status:'ready',details:'SECRET'})},
    run:async(...args)=>{commands.push(args);return {stdout:"(['org.mpris.MediaPlayer2.SECRET'],)"}}};
  return {options,requests,commands,model,put};
}

test('simultaneous IPC calls share a bounded local check with no metadata or transcription',async t=>{
  const {options,requests,commands}=await fixture(t);
  const check=createEnvironmentCheck(options);
  const pending=check();
  assert.equal(pending,check());
  assert.deepEqual(await pending,{runtime:'found',avatar:'found',model:'found',graphics:'wayland',
    playback:'mpris',voice:'found',hearing:'ready'});
  assert.equal(requests.length,1);
  const [[url,init]]=requests;
  assert.equal(url,'http://127.0.0.1:1237/health');
  assert.deepEqual({...init,signal:undefined},{method:'GET',signal:undefined,credentials:'omit',cache:'no-store',redirect:'error'});
  assert.ok(init.signal instanceof AbortSignal);
  assert.equal(commands.length,1);
  const [[binary,args,config]]=commands;
  assert.equal(binary,'/usr/bin/gdbus');
  assert.deepEqual(args,['call','--session','--dest','org.freedesktop.DBus','--object-path','/org/freedesktop/DBus',
    '--method','org.freedesktop.DBus.ListNames']);
  assert.deepEqual(config.env,{DBUS_SESSION_BUS_ADDRESS:linux.DBUS_SESSION_BUS_ADDRESS});
  assert.equal(config.shell,false);
  assert.ok(config.timeout>0&&config.timeout<2000);
});

test('missing files and failed optional checks are independent and recover on retry',async t=>{
  const {options,model,put}=await fixture(t);
  let broken=true;
  const fail=()=>{throw Error('SECRET')};
  const check=createEnvironmentCheck({...options,offline:{available:()=>broken?fail():true},
    run:async()=>broken?fail():{stdout:"(['org.example.OTHER'],)"},
    request:async()=>broken?fail():Response.json({status:'ready'})});
  await rm(options.installer);
  await put(model,'glTF');
  assert.deepEqual(await check(),{runtime:'missing',avatar:'found',model:'missing',graphics:'wayland',
    playback:'unavailable',voice:'unavailable',hearing:'unavailable'});
  broken=false;
  await put(options.installer);
  assert.deepEqual(await check(),{runtime:'found',avatar:'found',model:'missing',graphics:'wayland',
    playback:'noPlayer',voice:'found',hearing:'ready'});
});

test('Windows checks only PowerShell presence and never launches it or requests media',async t=>{
  const {options,commands,put}=await fixture(t);
  const check=createEnvironmentCheck({...options,platform:'win32',env:{SystemRoot:options.root}});
  assert.equal((await check()).playback,'unavailable');
  await put(join(options.root,'System32','WindowsPowerShell','v1.0','powershell.exe'));
  const result=await check();
  assert.equal(result.playback,'onDemand');
  assert.equal(result.graphics,'windows');
  assert.deepEqual(commands,[]);
});

test('rejects remote or fallback D-Bus addresses, and malformed, large or unready Whisper responses',async t=>{
  const {options,commands}=await fixture(t);
  const responses=[Response.json({status:'loading'}),Response.json({status:'ready',data:'a'.repeat(1024)}),
    new Response('{"status":"ready"}'),Response.json({status:'ready'},{status:403})];
  for(const address of [undefined,'tcp:host=host','unix:path=/tmp/bus;autolaunch:','unixexec:path=/tmp/test']){
    const check=createEnvironmentCheck({...options,env:{XDG_SESSION_TYPE:'x11',DISPLAY:':1',DBUS_SESSION_BUS_ADDRESS:address},
      request:async()=>responses.shift()});
    const result=await check();
    assert.equal(result.playback,'unavailable');
    assert.equal(result.hearing,'unavailable');
    assert.equal(result.graphics,'x11');
  }
  assert.deepEqual(commands,[]);
});
