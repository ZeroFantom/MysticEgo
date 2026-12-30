import test from 'node:test';
import assert from 'node:assert/strict';
import {createDeviceCatalog} from './device-catalog.mjs';
import {createDevicePermissions} from './device-permissions.mjs';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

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
test('running Solaar pauses Linux G502 actions without claiming LED ownership or blocking MSI',async()=>{
  const {api,data,events,first}=fixture();
  data.installed=['solaar'];
  data.running=['solaar'];
  const {key,reason,install}=await first();
  assert.equal(reason,'solaar');
  assert.equal(install,null);
  assert.equal((await api.install(id,{key,packageId:'ratbagd',automatic:true})).reason,'blocked');
  data.installed.push('ratbagd');
  assert.equal((await api.activate(id,key)).reason,'blocked');
  data.running.push('ratbagd');
  const blocked=await first();
  assert.equal(blocked.reason,'solaar');
  assert.deepEqual(blocked.zones,[]);
  for(const color of ['#001122','restore'])
    assert.equal((await api.apply(id,{key,zone:1,color})).reason,'blocked');
  assert.deepEqual(events,[]);
  data.usb=[keyboard];
  assert.equal((await first()).install,'openrgb');
  data.usb=[mouse];
  data.running=['ratbagd'];
  assert.equal((await first()).reason,'ready');
});

test('Solaar started during confirmation cancels a color change',async()=>{
  const {api,data,events,first}=fixture({confirm:()=>{data.running.push('solaar');return true}});
  data.running=['ratbagd'];
  const key=(await first()).key;
  assert.equal((await api.apply(id,{key,zone:1,color:'#112233'})).reason,'changed');
  assert.deepEqual(events,[]);
});

test('a process change during installation prevents granting automatic reinstallation',async()=>{
  const {api,data,first}=fixture({packages:{inspect:()=>data,install:async()=>{
    data.installed=['ratbagd'];
    data.running=['solaar'];
    return true;
  }}});
  const key=(await first()).key;
  assert.equal((await api.install(id,{key,packageId:'ratbagd',automatic:true})).reason,'changed');
  assert.deepEqual((await api.list(id)).automatic,[]);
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

async function permissionFixture(t){
  const root=await mkdtemp(join(tmpdir(),'audit-device-grants-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const auth={central:'https://test.invalid',id:'11111111-1111-4111-8111-111111111111'};
  const deviceId='22222222-2222-4222-8222-222222222222';
  const file=scope=>join(root,scope+'.json');
  const data={session:true,allow:true,approval:true,active:true,dialogs:[],posts:[],scans:0};
  const consent={accepted:true,permissionPolicyVersion:'1',enabledScopes:['peripherals','vendor-updates'],
    terms:{version:'1'},privacy:{version:'1'},license:{version:'1'},grants:[]};
  const authorize=createDevicePermissions({
    authorized:async()=>auth,
    identity:async(_,scope)=>({deviceId,scope,file:file(scope)}),
    confirm:async scopes=>{data.dialogs.push(scopes);data.during?.();return data.allow},
    request:async(_,route,body)=>{
      if(route==='sessions/current')return {ok:data.session};
      if(route==='consents')return {ok:true,json:async()=>structuredClone(consent)};
      if(route!=='device-grants/approve')throw Error('unexpected route');
      data.posts.push(body);
      if(!data.approval)return {ok:false,status:503};
      consent.grants=consent.grants.filter(g=>g.scope!==body.scope);
      consent.grants.push(body);
      return {ok:true};
    }
  });
  const request=(kind,interactive=false)=>authorize(id,kind,{current:()=>data.active,interactive});
  return {data,consent,request,authorize,file};
}

test('discovery checks session, documents and peripherals before probing, without a grant prompt',async t=>{
  const {data,consent,authorize}=await permissionFixture(t);
  const {api}=fixture({authorize,probe:async()=>{data.scans++;return [mouse]}});
  data.session=false;
  assert.equal((await api.list(id)).reason,'permissions');
  data.session=true;
  consent.accepted=false;
  assert.equal((await api.list(id)).reason,'permissions');
  consent.accepted=true;
  consent.enabledScopes=['desktop-control','vendor-updates'];
  assert.equal((await api.list(id)).reason,'permissions');
  assert.equal(data.scans,0);
  consent.enabledScopes=['peripherals'];
  const result=await api.list(id);
  assert.equal(result.devices.length,1);
  assert.equal((await api.install(id,{key:result.devices[0].key,packageId:'ratbagd',automatic:false})).reason,'blocked');
  assert.deepEqual(data.dialogs,[]);
  assert.deepEqual(data.posts,[]);
});

test('first write approves only peripherals. Installation also requires matching vendor grants',async t=>{
  const {data,request,file,consent}=await permissionFixture(t);
  assert.equal(await request('activate'),null);
  const stamp=await request('activate',true);
  assert.ok(stamp);
  assert.equal(await request('apply'),stamp);
  assert.equal(await request('install'),null);
  assert.ok(await request('install',true));
  assert.deepEqual(data.dialogs,[['peripherals'],['vendor-updates']]);
  assert.equal(data.posts.length,2);
  const [hardware,vendor]=data.posts;
  assert.deepEqual(JSON.parse(await readFile(file('peripherals'),'utf8')),{grantId:hardware.grantId,policyVersion:'1'});
  assert.deepEqual(Object.keys(hardware).sort(),['deviceId','grantId','policyVersion','scope']);
  await rm(file('vendor-updates'));
  assert.equal(await request('install'),null);
  assert.equal(await request('apply'),stamp);
  consent.grants=[vendor];
  assert.equal(await request('apply'),null);
  assert.equal(data.dialogs.length,2);
});

test('no local approval on guarded Auth rejection, user denial or policy change while dialog is open',async t=>{
  for(const change of ['policy','allow','session','approval','scope','active','documents']){
    const {data,request,file,consent}=await permissionFixture(t);
    data.during=()=>{
      if(change==='policy')consent.permissionPolicyVersion='2';
      else if(change==='scope')consent.enabledScopes=['peripherals'];
      else if(change==='documents')consent.terms.version='2';
      else data[change]=false;
    };
    assert.equal(await request('install',true),null);
    assert.equal(data.posts.length,change==='approval'?1:0);
    await assert.rejects(readFile(file('peripherals')),{code:'ENOENT'});
  }
});

test('replacement of both local and remote grants during confirmation blocks this operation',async t=>{
  const {authorize,consent,file}=await permissionFixture(t);
  const {api,events,first}=fixture({authorize,confirm:async()=>{
    const row=consent.grants[0];
    row.grantId='33333333-3333-4333-8333-333333333333';
    await writeFile(file(row.scope),JSON.stringify({grantId:row.grantId,policyVersion:'1'}));
    return true;
  }});
  const result=await api.install(id,{key:(await first()).key,packageId:'ratbagd',automatic:false});
  assert.equal(result.reason,'blocked');
  assert.deepEqual(events,[]);
});

test('revoked vendor approval cancels silent reconnect with no new OS or application prompt',async t=>{
  const access=await permissionFixture(t);
  const {api,data,events,first}=fixture({authorize:access.authorize});
  assert.ok((await api.install(id,{key:(await first()).key,packageId:'ratbagd',automatic:true})).ok);
  assert.deepEqual(access.data.dialogs,[['peripherals','vendor-updates']]);
  access.consent.grants=access.consent.grants.filter(g=>g.scope!=='vendor-updates');
  data.installed=[];data.usb=[{...mouse,instance:'1:9'}];
  assert.deepEqual((await api.list(id)).automatic,[]);
  assert.deepEqual(events,['confirm:install','install:ratbagd']);
  assert.equal(access.data.dialogs.length,1);
  assert.equal(access.data.posts.length,2);
});

test('background checks abort a pending OS installation on loss of this PC grant',async t=>{
  const access=await permissionFixture(t);
  let entered;
  const waiting=new Promise(resolve=>{entered=resolve});
  const {api,first}=fixture({authorize:access.authorize,
    packages:{inspect:()=>({installed:[],running:[],canInstall:['ratbagd']}),
      install:(_,opts)=>new Promise(resolve=>{opts.signal.onabort=()=>resolve(false);entered()})}});
  const pending=api.install(id,{key:(await first()).key,packageId:'ratbagd',automatic:true});
  await waiting;
  await rm(access.file('peripherals'));
  await api.recheck(id);
  assert.equal((await pending).reason,'changed');
  assert.equal(api.active,false);
  assert.equal(access.data.dialogs.length,1);
});
