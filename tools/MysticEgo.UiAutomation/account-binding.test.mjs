import test from 'node:test';
import assert from 'node:assert/strict';
import {AccountBinding} from './account-binding.mjs';
import {ConsentLease} from './consent-lease.mjs';
const accountId='2f4d8314-0a0a-45da-8a03-f6ca78cb17aa',sessionId='c7946628-1db2-438d-a56b-ad8bac787931';
const config={authOrigin:'https://auth.fixture.invalid',accountId,sessionId};
const bearer=(claims={})=>'Bearer e30.'+Buffer.from(JSON.stringify({sub:accountId,mystic_session:sessionId,...claims})).toString('base64url')+'.fixture';
function fixture(){
 let status=204,calls=0,stops=0;
 const service={lease:new ConsentLease(30000),async stop(){stops++;this.lease.revoke();}};
 const binding=new AccountBinding(config,service,{intervalMs:60000,fetcher:async(url,options)=>{
  calls++;
  assert.equal(url,config.authOrigin+'/api/auth/sessions/validate');
  assert.equal(options.method,'GET');assert.equal(options.redirect,'error');
  assert.equal(options.credentials,'omit');assert.ok(options.headers.Authorization.startsWith('Bearer '));
  if(status===0)throw new Error('fixture outage');
  return new Response(null,{status});
 }});
 return {binding,service,setStatus:x=>status=x,calls:()=>calls,stops:()=>stops};
}
test('exact locally selected account and session, live Auth mandatory',async()=>{
 const f=fixture();
 try{
  for(const claims of [{sub:sessionId},{mystic_session:accountId},{token_use:'device'},{token_use:'service'},{mystic_session:[sessionId,sessionId]}])
   assert.equal(await f.binding.admit(bearer(claims)),false);
  assert.equal(f.calls(),0);
  f.setStatus(401);assert.equal(await f.binding.admit(bearer()),false);
  f.setStatus(204);assert.equal(await f.binding.admit(bearer()),true);
  assert.equal(f.stops(),0);
  f.service.lease.revoke();
  assert.equal(await f.binding.admit(bearer()),false);
 }finally{f.binding.close();f.service.lease.revoke();}
});
for(const status of [401,503,0])test('idle bound consent is revoked on Auth denial or outage '+status,async()=>{
 const f=fixture();
 try{
  assert.equal(await f.binding.admit(bearer()),true);
  f.setStatus(status);await f.binding.check();
  assert.equal(f.stops(),1);assert.equal(f.service.lease.active,false);
  f.setStatus(204);assert.equal(await f.binding.admit(bearer()),false);
 }finally{f.binding.close();f.service.lease.revoke();}
});
test('requires HTTPS origin and local consent',()=>{
 const service={lease:new ConsentLease(10000)};
 try{
  for(const authOrigin of ['http://127.0.0.1','https://auth.fixture.invalid/path','https://user@auth.fixture.invalid'])
   assert.throws(()=>new AccountBinding({...config,authOrigin},service));
  service.lease.revoke();assert.throws(()=>new AccountBinding(config,service));
 }finally{service.lease.revoke();}
});
