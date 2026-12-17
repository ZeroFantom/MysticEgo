import test from 'node:test';
import assert from 'node:assert/strict';
import {createDeviceCatalog} from './device-catalog.mjs';

const mouse={vid:'046d',pid:'c08b',name:'Logitech G502 SE HERO',revision:'2701',instance:'1:4'};
const keyboard={vid:'0db0',pid:'0b30',name:'USB',revision:'1456',instance:'1:5'};
const id=3;
function fixture(opts={}){
  const events=[];
  const data={usb:[mouse],installed:[],running:[],canInstall:['ratbagd','piper','openrgb','ghub','msicenter'],ok:true,active:true};
  const api=createDeviceCatalog({
    active:g=>data.active&&g===id,authorize:()=>data.ok,platform:'linux',probe:async()=>data.usb,
    confirm:({kind})=>{events.push('confirm:'+kind);return true},
    packages:{inspect:async()=>data,install:async(pkg,{signal})=>{
      events.push('install:'+pkg);
      if(!data.ok||signal.aborted||data.fail)return false;
      data.installed.push(pkg);return true;
    }},
    ratbag:{inspect:async d=>{assert.equal(d.instance,mouse.instance);return [{zone:1,color:'#00ff00',canRestore:false}]},
      activate:async()=>{events.push('activate');data.running.push('ratbagd');return true},
      clear(){events.push('clear')},apply:async(d,z,c)=>{events.push([d.instance,z,c]);return true}},
    ...opts
  });
  const first=async()=>(await api.list(id)).devices[0];
  return {api,data,events,first};
}
test('exact product match, no serial, no duplicate targets, no action by a different owner',async()=>{
  const {api,data,events,first}=fixture();
  data.usb=[{...mouse,pid:'c08c',name:'USB 046d:c08c',serial:'private'},keyboard];
  const result=await api.list(id);
  assert.equal(result.devices[0].install,'openrgb');
  assert.equal(result.devices[1].reason,'unsupported');
  assert.ok(!JSON.stringify(result).includes('private'));
  assert.ok(!JSON.stringify(result).includes('1:5'));
  data.usb=[mouse,{...mouse,instance:'1:2'}];
  assert.equal((await first()).reason,'ambiguous');
  assert.equal((await api.list(4)).reason,'permissions');
  const key=(await first()).key;
  assert.equal((await api.install(id,{key,packageId:'piper',automatic:false})).reason,'blocked');
  assert.deepEqual(events,[]);
});
test('vendor first on Windows, MSI detector unreleased on Linux, other controller wins over installing',async()=>{
  const {data,first,api}=fixture({platform:'win32'});
  const selected=await first();
  assert.equal(selected.install,'ghub');
  assert.equal((await api.install(id,{key:selected.key,packageId:'ghub',automatic:true})).reason,'blocked');
  data.usb=[keyboard];
  assert.equal((await first()).install,'msicenter');
  data.installed=['openrgb'];
  assert.equal((await first()).install,null);
  assert.equal((await first()).reason,'installed');
  const linux=fixture();
  linux.data.usb=[{...keyboard,pid:'0d11'}];
  assert.equal((await linux.first()).reason,'unsupported');
});
test('exact trusted package, explicit daemon activation, zone checks and conflicts',async()=>{
  const {api,data,events,first}=fixture();
  const {key}=await first();
  const install={key,packageId:'ratbagd',automatic:false};
  assert.equal((await api.install(id,{...install,packageId:'openrgb'})).reason,'blocked');
  assert.ok((await api.install(id,install)).ok);
  assert.equal((await first()).activate,true);
  assert.ok((await api.activate(id,key)).ok);
  assert.equal((await first()).reason,'ready');
  for(const [zone,color] of [[1,'restore'],[0,'#000000'],[1,'#abc;'],['1','#ffffffff']])
    assert.equal((await api.apply(id,{key,zone,color})).reason,'blocked');
  assert.ok((await api.apply(id,{key,zone:1,color:'#ff0000'})).ok);
  data.running.push('openrgb');
  assert.equal((await first()).reason,'conflict');
  assert.deepEqual(events,['confirm:install','install:ratbagd','confirm:activate','activate','confirm:apply',['1:4',1,'#ff0000']]);
});
test('session grant applies once to a new connection with the same revision and is revocable offline',async()=>{
  const {api,data,events,first}=fixture();
  const {key}=await first();
  assert.ok((await api.install(id,{key,packageId:'ratbagd',automatic:true})).ok);
  data.installed=[];
  await first();
  data.usb=[{...mouse,instance:'1:6',revision:'2702'}];await first();
  assert.equal(events.length,2);
  data.usb=[{...mouse,instance:'1:7'}];await first();await first();
  assert.equal(events.length,3);
  data.usb=[];
  const [grant]=(await api.list(id)).automatic;
  assert.ok(api.revoke(id,grant.key).ok);
  assert.deepEqual((await api.list(id)).automatic,[]);
  api.clear();
  data.usb=[mouse];assert.notEqual((await first()).key,key);
});
test('no saved permission on failed install, no retry after reconnect failure',async()=>{
  const {api,data,events,first}=fixture();
  const params={key:(await first()).key,packageId:'ratbagd',automatic:true};
  data.fail=true;
  assert.equal((await api.install(id,params)).reason,'failed');
  assert.equal((await api.list(id)).automatic.length,0);
  data.fail=false;
  await api.install(id,params);
  data.installed=[];data.fail=true;
  data.usb=[{...mouse,instance:'1:8'}];
  assert.equal((await api.list(id)).automatic.length,0);
  data.usb=[{...mouse,instance:'1:9'}];await first();
  assert.equal(events.filter(x=>x.startsWith('install')).length,3);
});
test('device swaps, refusal, revoked grant or logout during the prompt cancel the operation',async()=>{
  for(const [change,reason] of [['swap','changed'],['consent','blocked'],['logout','blocked'],['cancel','cancelled']]){
    const {api,data,first,events}=fixture({confirm:()=>{
      if(change==='swap')data.usb=[{...mouse,instance:'1:9'}];
      if(change==='consent')data.ok=false;
      if(change==='logout')api.clear();
      return change!=='cancel';
    }});
    const result=await api.install(id,{key:(await first()).key,packageId:'ratbagd',automatic:true});
    assert.equal(result.reason,reason);
    assert.ok(!events.some(x=>x.startsWith('install')));
  }
});
test('no concurrent installs and no surviving grants after lock while the OS waits',async()=>{
  let begin;
  const starting=new Promise(resolve=>{begin=resolve});
  const {api,first}=fixture({packages:{inspect:()=>({running:[],installed:[],canInstall:['ratbagd']}),
    install:(_,opts)=>new Promise(resolve=>{opts.signal.onabort=()=>resolve(false);begin()})}});
  const args={key:(await first()).key,packageId:'ratbagd',automatic:true};
  const pending=api.install(id,args);
  await starting;
  assert.equal((await api.install(id,args)).reason,'busy');
  api.clear();
  assert.equal((await pending).reason,'changed');
  assert.equal((await api.list(id)).automatic.length,0);
});
