import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {request} from 'node:http';
import {mapController} from './controller.mjs';
import {AccountBinding} from './account-binding.mjs';
import {ConsentLease} from './consent-lease.mjs';
const accountId='2f4d8314-0a0a-45da-8a03-f6ca78cb17aa',sessionId='c7946628-1db2-438d-a56b-ad8bac787931';
const token='fixture-local-secret-only-0000000000000000';
const account='Bearer e30.'+Buffer.from(JSON.stringify({sub:accountId,mystic_session:sessionId})).toString('base64url')+'.fixture';
test('real loopback HTTP bound mode rejects legacy route, wrong token, proxy, missing account, revoked session',async()=>{
 let status=204,authCalls=0,actions=0,stops=0;
 const service={lease:new ConsentLease(30000),async run(){actions++;return {fixture:true}},async stop(){stops++;this.lease.revoke();}};
 const binding=new AccountBinding({authOrigin:'https://auth.fixture.invalid',accountId,sessionId},service,{
  fetcher:async()=>{authCalls++;return new Response(null,{status});},intervalMs:60000});
 const app=express();app.use(express.json({limit:'64kb'}));mapController(app,service,token,binding);
 const server=await new Promise((resolve,reject)=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));s.on('error',reject);});
 try{
  const path='/auth-bound/api/v1/ui/ui_targets';
  // Node fetch may normalize Host to the ephemeral port. Use the actual HTTP Host header explicitly.
  const post=(p,h={})=>new Promise((resolve,reject)=>{
   const req=request({hostname:'127.0.0.1',port:server.address().port,path:p,method:'POST',
    headers:{Host:'127.0.0.1:1247',Authorization:'Bearer '+token,'Content-Type':'application/json','Content-Length':2,...h}},res=>{
    const chunks=[];res.on('data',c=>chunks.push(c));res.on('error',reject);res.on('end',()=>resolve({
     status:res.statusCode,headers:{get:key=>res.headers[key.toLowerCase()]},json:async()=>JSON.parse(Buffer.concat(chunks).toString('utf8'))
    }));
   });
   req.on('error',reject);req.setTimeout(5000,()=>req.destroy(new Error('Fixture HTTP timeout')));req.end('{}');
  });
  const valid={'X-Mystic-Account-Bearer':account};
  assert.equal((await post('/api/v1/ui/ui_targets',valid)).status,404);
  assert.equal((await post('/mcp',valid)).status,404);
  assert.equal((await post(path,{...valid,Authorization:'Bearer wrong'})).status,401);
  assert.equal((await post(path,{...valid,'X-Forwarded-Proto':'https'})).status,403);
  assert.equal((await post(path)).status,403);
  assert.equal(actions,0);assert.equal(authCalls,0);
  const ok=await post(path,valid);assert.equal(ok.status,200);assert.equal(ok.headers.get('cache-control'),'no-store');
  assert.deepEqual(await ok.json(),{fixture:true});assert.equal(actions,1);
  status=401;
  assert.equal((await post(path,valid)).status,403);assert.equal(actions,1);
  await binding.check();assert.equal(stops,1);
  status=204;assert.equal((await post(path,valid)).status,403);assert.equal(actions,1);
 }finally{binding.close();service.lease.revoke();await new Promise(resolve=>server.close(resolve));}
});
