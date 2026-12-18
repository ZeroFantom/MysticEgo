import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {request} from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {serveAdmin} from './admin-web.mjs';
import updater from '../desktop-updates.cjs';

async function fixture(t){
  const home=await fs.mkdtemp(path.join(os.tmpdir(),'local-admin-'));
  let launch,clock=0,count=0;
  const actions=new Map([['status',()=>({online:true})],['start',()=>++count],['connect',()=>{throw Error('secret upstream response')}]]);
  const server=await serveAdmin({home,actions,now:()=>clock,openPath:async file=>{launch=file;return ''}});
  t.after(async()=>{await server.close();await fs.rm(home,{recursive:true,force:true})});
  const {origin}=server;
  const post=(name,key,headers={},body='null')=>fetch(origin+'/api/'+name,{
    method:'POST',headers:{origin,'content-type':'application/json','x-mystic-local':key,...headers},body
  });
  async function grant(){
    await server.open();
    const html=await fs.readFile(launch,'utf8');
    assert.ok(html.includes('url='+origin+'/local/#'));
    if(process.platform!=='win32')assert.equal((await fs.stat(launch)).mode&0o777,0o600);
    return html.match(/#([a-f0-9]{64})/)[1];
  }
  return {origin,post,grant,advance:ms=>clock+=ms};
}
test('Local serves only the browser assets and rejects rebinding',async t=>{
  const {origin}=await fixture(t);
  assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
  for(const name of ['/local/','/local/view.js','/local/inventory-view.mjs','/local/local.css','/control/effects.js','/control/style.css']){
    const response=await fetch(origin+name);
    assert.equal(response.status,200);
    assert.equal(response.headers.get('cache-control'),'no-store');
    assert.match(response.headers.get('content-security-policy'),/frame-ancestors 'none'/);
    assert.doesNotMatch(await response.text(),/window\.local\b|window-frame|desktopFrame/);
  }
  for(const name of ['/local/main.mjs','/local/site-inventory.mjs','/local/inventory-smoke.mjs','/site.json','/local/preload.cjs','/control/center.mjs','/api/status'])
    assert.equal((await fetch(origin+name)).status,404);
  const badHost=await new Promise((resolve,reject)=>request(origin+'/local/',{headers:{host:'foreign.invalid'}},r=>{r.resume();resolve(r.statusCode)}).on('error',reject).end());
  assert.equal(badHost,403);
});
test('Only the one-time launch file authorizes the browser, never a LAN site or a replay',async t=>{
  const {post,grant,advance}=await fixture(t);
  const code=await grant();
  assert.equal((await post('session',code,{origin:'https://foreign.invalid'})).status,403);
  assert.equal((await post('start',code)).status,403);
  const key=await (await post('session',code)).json();
  assert.notEqual(code,key);
  assert.equal((await post('session',code)).status,403);
  assert.equal((await post('start',key,{origin:'null'})).status,403);
  assert.equal((await post('start',key,{'content-type':'text/plain'})).status,403);
  assert.equal((await post('start',key,{},'x'.repeat(16385))).status,413);
  assert.equal(await (await post('start',key)).json(),1);
  assert.doesNotMatch(await (await post('connect',key)).text(),/secret/);
  const second=await (await post('session',await grant())).json();
  assert.equal((await post('start',key)).status,403);
  assert.equal((await post('logout',second)).status,200);
  assert.equal((await post('start',second)).status,403);
  const old=await grant();
  advance(60001);
  assert.equal((await post('session',old)).status,403);
  const expired=await (await post('session',await grant())).json();
  advance(8*3600_000);
  assert.equal((await post('start',expired)).status,403);
});
test('The web service can restart after an update only when its listener and lifecycle allow it',()=>{
  let active=false,ready=true;
  const options={app:{getPath:()=>os.tmpdir()},root:os.tmpdir(),serviceActive:()=>active,canRestart:()=>ready};
  const local=updater.createUpdateController({...options,product:'LocalDesktop'});
  assert.equal(local.status().canRestart,false);
  active=true;
  assert.equal(local.status().canRestart,true);
  assert.equal(updater.createUpdateController({...options,product:'AgentDesktop'}).status().canRestart,false);
  ready=false;
  assert.equal(local.status().canRestart,false);
});
test('A pending OS browser launch never blocks a second shortcut or leaves two valid launch files',async t=>{
  const home=await fs.mkdtemp(path.join(os.tmpdir(),'local-browser-'));
  const opened=[];
  const server=await serveAdmin({home,actions:new Map(),openPath:file=>{
    opened.push(file);
    return new Promise(()=>{});
  }});
  t.after(async()=>{await server.close();await fs.rm(home,{recursive:true,force:true})});
  await server.open();
  await server.open();
  assert.equal(opened.length,2);
  assert.deepEqual(await fs.readdir(home),[path.basename(opened[1])]);
});
