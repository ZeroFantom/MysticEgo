import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {fetchProfile,ownerSites,readInventory,signIn,siteInventory,sitesPath} from './site-inventory.mjs';
import {stationMatches} from './inventory-view.mjs';

const globalId=randomUUID(),siteId=randomUUID(),serial=3;
const site={id:siteId,name:'Arena',enabled:true,mode:'native',publicUrl:'https://club.example'};
const overview={globalId,canManageSites:true,sites:[site]};
const inventory={platform:'linux',architecture:'x64',logicalProcessors:4,serviceVersion:'1.0.8',hostname:'private'};
const station={id:randomUUID(),name:'PC1',enabled:true,reportState:'current',lastReportAt:'2026-12-13T09:00:00Z',inventory};
const project=(fields={})=>siteInventory({siteId,stations:[{...station,...fields}]},siteId)[0];

test('Local requires the bound Global and an explicit owner grant, including with an old server',()=>{
  assert.deepEqual(ownerSites({...overview,sites:[site,{...site,id:randomUUID(),enabled:false},
    {...site,id:randomUUID(),mode:'other'}]},globalId),[{id:siteId,name:site.name,publicUrl:site.publicUrl}]);
  assert.deepEqual(ownerSites({...overview,sites:[]},globalId),[]);
  assert.throws(()=>ownerSites(overview,randomUUID()));
  assert.throws(()=>ownerSites({...overview,canManageSites:false},globalId),/владелец/);
  for(const bad of [{sites:[]},[{node:site}],{globalId,sites:[]},{...overview,sites:[site,site]}])
    assert.throws(()=>ownerSites(bad,globalId),/обновите Orchestra/);
});
test('Sign-in rejects expired credentials and legacy API responses without falling back to topology',async()=>{
  const base='https://global.example';
  const targets=[];
  let expiresAt='2000-01-01T00:00:00Z';
  const request=async(url,options)=>{
    targets.push(url);
    if(url===base+'/api/auth/login')return {accessToken:'fixture',expiresAt};
    if(url===base+'/api/v1/public/runtime')return {nodeId:globalId};
    assert.equal(options.headers.Authorization,'Bearer fixture');
    return {sites:[]};
  };
  await assert.rejects(signIn('http://global.example',{},request));
  assert.deepEqual(targets,[]);
  await assert.rejects(signIn(base,{},request),/Войдите/);
  assert.deepEqual(targets,[base+'/api/auth/login']);
  expiresAt=new Date(Date.now()+60000).toISOString();
  await assert.rejects(signIn(base,{},request),/обновите Orchestra/);
  assert.deepEqual(targets.slice(1),[base+'/api/auth/login',base+'/api/v1/public/runtime',base+sitesPath]);
});
test('Only the configured site may be requested and responses must match it',async()=>{
  const session={base:'https://global.example',headers:{Authorization:'Bearer fixture'},serial};
  const current=()=>({session,siteId});
  const expected={serial,siteId};
  let calls=0;
  const request=async(url,options)=>{
    calls++;
    assert.equal(url,session.base+sitesPath+'/'+siteId+'/stations');
    assert.deepEqual(options,{headers:session.headers});
    return {siteId,stations:[]};
  };
  for(const foreign of [null,{serial,siteId:'../topology'},{serial,siteId:randomUUID()},{serial:4,siteId}])
    await assert.rejects(readInventory(foreign,current,request));
  assert.equal(calls,0);
  assert.deepEqual(await readInventory(expected,current,request),[]);
  assert.equal(calls,1);
  await assert.rejects(readInventory(expected,current,()=>({siteId:randomUUID(),stations:[station]})));
  for(const changed of [{},{session,siteId:randomUUID()},{session:{...session},siteId}]){
    let context=current();
    await assert.rejects(readInventory(expected,()=>context,async()=>{
      context=changed;
      return {siteId,stations:[station]};
    }),/Подключитесь/);
  }
});
test('Hardware and service version appear only in fresh reports and all fields are bounded',()=>{
  assert.deepEqual(project({error:'private'}),{id:station.id,name:station.name,reportState:'current',
    lastReportAt:'2026-12-13T09:00:00.000Z',inventory:{platform:'linux',architecture:'x64',logicalProcessors:4,serviceVersion:'1.0.8'}});
  assert.equal(project({reportState:'issue'}).inventory.serviceVersion,'1.0.8');
  assert.equal(project({reportState:'stale'}).inventory,undefined);
  assert.equal(project({reportState:'missing',lastReportAt:null}).inventory,undefined);
  assert.equal(project({reportState:'disabled',enabled:false,lastReportAt:null}).inventory,undefined);
  for(const value of [null,{...inventory,logicalProcessors:0},{...inventory,architecture:'secret'}])
    assert.equal(project({inventory:value}).inventory,undefined);
  for(const serviceVersion of [null,undefined,'untrusted','1.0\nprivate','1.2.3.4.5'])
    assert.equal(project({inventory:{...inventory,serviceVersion}}).inventory.serviceVersion,undefined);
  for(const bad of [{enabled:false},{reportState:'unknown'},{lastReportAt:'bad'},{lastReportAt:null},{id:'PC1'}])
    assert.throws(()=>project(bad));
});
test('PC1 stays distinct from PC10 after filtering, renaming or loss of a station',()=>{
  const others=[{...station,id:randomUUID(),name:'PC10',reportState:'missing'}];
  const both=[...others,station];
  const hit=stationMatches(both,' pc1 ','all');
  assert.deepEqual(hit,{id:station.id,visible:[station]});
  assert.deepEqual(stationMatches(both,'PC','all').visible,both);
  assert.deepEqual(stationMatches(both,'PC','missing').visible,others);
  assert.deepEqual(stationMatches(others,'PC1','all',hit.id).visible,[]);
  assert.deepEqual(stationMatches(both,'PC1','missing',hit.id).visible,[]);
});

test('The site profile must match the bound Global, assigned Local and approved URL',async()=>{
  const base='https://global.example',session={base,globalId,sites:[site],headers:{}};
  const credentials=[{kind:'local',identityId:siteId}];
  const endpoints={mode:'native',globalId,parentId:globalId,publicUrl:site.publicUrl,globalUrl:base};
  const entry={credentials,endpoints};
  assert.equal(await fetchProfile(session,siteId,async()=>entry),entry);
  await assert.rejects(fetchProfile(session,randomUUID(),()=>assert.fail()),/площадку/);
  for(const patch of [{globalId:randomUUID()},{parentId:randomUUID()},{publicUrl:base},{globalUrl:site.publicUrl},{mode:'docker'}])
    await assert.rejects(fetchProfile(session,siteId,async()=>({credentials,endpoints:{...endpoints,...patch}})));
  for(const patch of [{kind:'audit'},{identityId:randomUUID()}])
    await assert.rejects(fetchProfile(session,siteId,async()=>({credentials:[{...credentials[0],...patch}],endpoints})));
});
