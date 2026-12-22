import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once,EventEmitter} from 'node:events';
import {setImmediate as tick} from 'node:timers/promises';
import {detectLocal,localPresence,publicClub,listenForLocal} from './local-presence.mjs';

const club={localId:'eaa92319-5cd3-4ccc-ae5d-5e91ea015993',globalId:'947577ea-0db1-4735-a136-cdd1fe3d335f'};
const localOnly=async()=>{throw Error('offline')};

test('a Local on this PC works without DNS, unrelated JSON is ignored',async()=>{
  for(const entry of [null,{},[],{...club,globalId:[club.globalId]},{...club,localId:'00000000-0000-0000-0000-000000000000'},club]){
    assert.equal(await detectLocal({listen:localOnly,resolve:localOnly,request:async()=>entry}),entry===club);
  }
});

test('only pin a private IPv4 address returned for the Local alias',async()=>{
  for(const address of ['10.0.0.9','192.168.1.3','172.31.0.8','172.32.0.8','169.254.169.254','8.8.8.8','::1','outside.test']){
    const calls=[];
    const resolve=async(name,options)=>{calls.push([name,options.family]);return {address}};
    const request=async host=>{calls.push(host);return host==='127.0.0.1'?null:club};
    const allowed=['10.0.0.9','192.168.1.3','172.31.0.8'].includes(address);
    assert.equal(await detectLocal({listen:localOnly,resolve,request}),allowed);
    assert.deepEqual(calls,['127.0.0.1',['mysticego-local.local',4],...(allowed?[address]:[])]);
  }
});

test('read only the public endpoint without credentials, redirects or unbounded documents',async t=>{
  const received=[];
  let status=200,type='application/json; charset=utf-8',body=JSON.stringify(club);
  const server=createServer((req,res)=>{
    received.push([req.method,req.url,req.headers.authorization,req.headers.cookie]);
    res.writeHead(status,{'Content-Type':type,Location:'/next'});
    res.end(body);
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const check=()=>detectLocal({listen:localOnly,resolve:localOnly,request:(host,signal)=>publicClub(host,signal,server.address().port)});
  assert.equal(await check(),true);
  status=302;assert.equal(await check(),false);
  status=200;type='text/html';assert.equal(await check(),false);
  type='application/json';body+=' '.repeat(8193);assert.equal(await check(),false);
  body='{';assert.equal(await check(),false);
  assert.deepEqual(received,Array(5).fill(['GET','/api/v1/public/club',undefined,undefined]));
});

test('a stalled request is aborted and a delayed DNS result cannot start another one',async()=>{
  const dns=Promise.withResolvers(),calls=[];
  const request=(host,signal)=>{calls.push([host,signal]);return new Promise(()=>{})};
  assert.equal(await detectLocal({listen:localOnly,resolve:()=>dns.promise,request,timeout:10}),false);
  dns.resolve({address:'192.168.1.4'});
  await tick();
  assert.equal(calls.length,1);
  assert.equal(calls[0][1].aborted,true);
});

test('snapshots never block or start overlapping requests and clear stale availability',async()=>{
  let now=0,calls=0;
  const first=Promise.withResolvers();
  const read=localPresence(async()=>++calls===1?first.promise:false,()=>now);
  assert.equal(read(),false);
  now=40000;
  assert.equal(read(),false);
  assert.equal(calls,1);
  first.resolve(true);
  await tick();
  now+=29999;
  assert.equal(read(),true);
  assert.equal(calls,1);
  now++;
  read();
  await tick();
  assert.equal(read(),false);
  assert.equal(calls,2);
});

test('accept only the exact beacon from a connected subnet and release the socket',async()=>{
  const socket=new EventEmitter();
  let joined,closed=0;
  socket.bind=(_port,_addr,ready)=>ready();
  socket.addMembership=(group,ip)=>{joined=[group,ip]};
  socket.close=()=>closed++;
  const interfaces=()=>({lan:[{address:'192.168.10.17',cidr:'192.168.10.17/24'}]});
  const listen=signal=>listenForLocal(signal,{interfaces,create:()=>socket});
  const pending=detectLocal({listen,resolve:localOnly,request:localOnly});
  assert.deepEqual(joined,['239.255.52.10','192.168.10.17']);
  const marker=Buffer.from('MYSTICEGO_LOCAL_V1');
  socket.emit('message',marker,{address:'192.168.11.17'});
  socket.emit('message',marker,{address:'203.0.113.1'});
  socket.emit('message',Buffer.from('MYSTICEGO_LOCAL_V1 https://invalid.test'),{address:'192.168.10.5'});
  assert.equal(closed,0);
  socket.emit('message',marker,{address:'192.168.10.5'});
  assert.equal(await pending,true);
  assert.equal(closed,1);
});

test('release the multicast listener even if there is no Local',async()=>{
  const socket=new EventEmitter();
  let closed=0;
  socket.bind=()=>{};
  socket.close=()=>closed++;
  const interfaces=()=>({lan:[{address:'192.168.10.17',cidr:'192.168.10.17/24'}]});
  const listen=signal=>listenForLocal(signal,{interfaces,create:()=>socket});
  assert.equal(await detectLocal({listen,resolve:localOnly,request:localOnly,timeout:10}),false);
  assert.equal(closed,1);
});
