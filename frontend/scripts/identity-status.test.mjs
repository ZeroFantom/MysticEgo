import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {identityLabels,localIdentitySupported,parseIdentityStatus,readIdentityStatus} from '../packages/ui/src/app/identityStatus.ts';

test('local HTTPS exact origin and token required',()=>{
 for(const origin of ['https://localhost:7443','https://127.0.0.1:7443'])assert.equal(localIdentitySupported(origin+'/',origin,true,'fixture'),true);
 for(const origin of ['http://localhost:7443','https://evil.invalid','https://localhost.evil.invalid','invalid'])
  assert.equal(localIdentitySupported(origin,origin,true,'fixture'),false);
 assert.equal(localIdentitySupported('https://localhost:7444','https://localhost:7443',true,'fixture'),false);
 assert.equal(localIdentitySupported('https://localhost','https://localhost',false,'fixture'),false);
 assert.equal(localIdentitySupported('https://localhost','https://localhost',true,''),false);
});
test('exact read-only response; no unknown or privileged state',()=>{
 for(const state of Object.keys(identityLabels))assert.equal(parseIdentityStatus({state,verificationAvailable:false}),state);
 for(const input of [null,[],{state:'verified',verificationAvailable:false},{state:'pending',verificationAvailable:true},
  {state:'pending',verificationAvailable:false,personId:'secret'},{state:'__proto__',verificationAvailable:false}])
  assert.equal(parseIdentityStatus(input),null);
});
test('discovery has no credentials; status fetch uses fixed bearer-only route',async()=>{
 const calls=[];let loading=0;
 const fetcher=async(path,options)=>{calls.push([path,options]);return Response.json(path.endsWith('/browser/status')?
  {kycStatusPilot:true}:{state:'pending',verificationAvailable:false})};
 const signal=new AbortController().signal;
 assert.deepEqual(await readIdentityStatus(fetcher,'fixture',signal,()=>loading++),{kind:'status',state:'pending'});
 assert.equal(loading,1);assert.equal(calls.length,2);
 assert.equal(calls[0][0],'/api/auth/browser/status');assert.equal(calls[0][1].headers,undefined);
 assert.equal(calls[1][0],'/api/auth/browser/kyc/status');
 assert.deepEqual(calls[1][1].headers,{Authorization:'Bearer fixture','X-Mystic-Browser':'1'});
 for(const [,o] of calls){assert.equal(o.credentials,'omit');assert.equal(o.redirect,'error');assert.equal(o.cache,'no-store')}
});
test('disabled, malformed, outage and canceled requests never show verified',async()=>{
 let calls=0;const signal=new AbortController().signal;
 assert.deepEqual(await readIdentityStatus(async()=>{calls++;return Response.json({kycStatusPilot:false})},'fixture',signal,()=>assert.fail()),{kind:'hidden'});
 assert.equal(calls,1);
 for(const response of [new Response('private',{status:401}),Response.json({state:'verified',verificationAvailable:false})]){
  calls=0;assert.deepEqual(await readIdentityStatus(async()=>++calls===1?Response.json({kycStatusPilot:true}):response,'fixture',signal,()=>{}),{kind:'unavailable'});
 }
 calls=0;assert.deepEqual(await readIdentityStatus(async()=>{if(++calls===1)return Response.json({kycStatusPilot:true});throw Error('offline')},'fixture',signal,()=>{}),{kind:'unavailable'});
 const controller=new AbortController();
 calls=0;assert.deepEqual(await readIdentityStatus(async()=>{calls++;controller.abort();return Response.json({kycStatusPilot:true})},'fixture',controller.signal,()=>assert.fail()),{kind:'hidden'});
 assert.equal(calls,1);
});
test('native handoffs keep fixed account-security paths without opening KYC itself',async()=>{
 const read=path=>readFile(new URL('../../'+path,import.meta.url),'utf8');
 const android=await read('mobile/android/app/src/main/java/ru/isdarkline/mysticego/MobileRoutes.java');
 assert.ok(android.includes('routes.put("audit-security", "/audit-portal/account-security")'));
 assert.ok(android.includes('routes.put("orchestra-security", "/account-security")'));
 const station=await read('desktop/station/main.mjs');
 assert.ok(station.includes("base+(isAgent?'/account-security':'/audit-portal/account-security')"));
 const local=await read('desktop/local/main.mjs');
 assert.ok(local.includes("shell.openExternal(origin(value,true)+'/account-security')"));
 assert.doesNotMatch(local,/refreshToken|installBrowserPairing/);
 assert.doesNotMatch(await read('desktop/local/view.js'),/accessToken|refreshToken|window\.local\b/);
 for(const [id,path] of [['audit','/audit-portal/account-security'],['orchestra','/account-security']]){
  const qml=await read('desktop/plasma/ru.isdarkline.mysticego.'+id+'/contents/ui/main.qml');
  assert.ok(qml.includes('https://orchestra.isdarkline.ru'+path+'"'));
 }
 const cloud=await read('tools/MysticEgo.CloudDesk/desktop/main.cjs');
 assert.ok(cloud.includes("shell.openExternal('https://orchestra.isdarkline.ru/account-security')"));
});

import {parseOperationsSnapshot,readOperations} from '../packages/ui/src/app/identityOperations.ts';
import {createRequire} from 'node:module';
const {identityOperationsUrl}=createRequire(import.meta.url)('../../tools/MysticEgo.CloudDesk/desktop/identity-operations.cjs');
test('operations contract has fixed bands, no identity fields or fabricated health',async()=>{
 const good={mode:'diagnostic-pilot',webhookBacklog:'1-9',staleWebhookBacklog:'none',unreconciledEvidence:'100+',providerHealth:'not-configured',workerHealth:'not-configured'};
 assert.deepEqual(parseOperationsSnapshot(good),good);
 for(const bad of [{...good,personId:'secret'},{...good,providerHealth:'healthy'},{...good,webhookBacklog:'secret'},null])assert.equal(parseOperationsSnapshot(bad),null);
 const signal=new AbortController().signal;
 assert.deepEqual(await readOperations(async(path,o)=>{assert.equal(path,'/api/v1/orchestra/identity-operations/status');assert.equal(o.credentials,'omit');assert.equal(o.redirect,'error');assert.equal(o.cache,'no-store');assert.deepEqual(o.headers,{Authorization:'Bearer fixture','X-Mystic-Browser':'1'});return Response.json(good)},'fixture',signal),good);
 assert.equal(await readOperations(async()=>new Response('private',{status:403}),'fixture',signal),null);
});
test('CloudDesk operations handoff only explicit unpackaged local HTTPS origin',()=>{
 for(const v of ['https://localhost:7443','https://127.0.0.1:7443/'])assert.equal(identityOperationsUrl(false,v),new URL(v).origin+'/infrastructure/capacity');
 for(const v of ['http://localhost:7443','https://localhost.evil.invalid','https://user@localhost','https://localhost/path','https://localhost?token=secret','https://localhost/#secret',undefined])assert.equal(identityOperationsUrl(false,v),null);
 assert.equal(identityOperationsUrl(true,'https://localhost:7443'),null);
});

import {parseIdentityMetrics,readIdentityMetrics,errorCodes,durationBands} from '../packages/ui/src/app/identityMetrics.ts';
test('metrics exact window, categories, totals and heartbeat states',async()=>{
 const good={mode:'diagnostic-pilot',hours:Array.from({length:24},(_,i)=>({hourUtc:new Date(Date.UTC(2026,0,1,i)).toISOString().replace('.000Z','Z'),completed:1,retrying:0,dead:0})),errors:errorCodes.map(code=>({code,count:0})),durations:durationBands.map((band,i)=>({band,count:i===0?24:0})),quarantined:'none',workerHealth:'observed',freshReplicas:'1-9',staleReplicas:'none'};
 assert.deepEqual(parseIdentityMetrics(good),good);
 for(const bad of [{...good,personId:'secret'},{...good,workerHealth:'healthy'},{...good,freshReplicas:'none'},{...good,hours:good.hours.slice(1)},{...good,hours:good.hours.map(h=>({...h,completed:-1}))},{...good,errors:good.errors.map(e=>({...e,count:1}))}])assert.equal(parseIdentityMetrics(bad),null);
 const signal=new AbortController().signal;
 assert.deepEqual(await readIdentityMetrics(async(path,o)=>{assert.equal(path,'/api/v1/orchestra/identity-operations/metrics');assert.equal(o.credentials,'omit');assert.equal(o.redirect,'error');assert.equal(o.cache,'no-store');assert.deepEqual(o.headers,{Authorization:'Bearer fixture','X-Mystic-Browser':'1'});return Response.json(good)},'fixture',signal),good);
 assert.equal(await readIdentityMetrics(async()=>new Response('private',{status:503}),'fixture',signal),null);
});
