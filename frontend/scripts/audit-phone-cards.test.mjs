import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {nativePhoneCardMessage,phoneCardPage,phoneCardSession} from '../packages/ui/src/app/auditPhoneCardPolicy.ts';

const owner=randomUUID(),id=randomUUID(),file='ether-portrait-v1-keeper.webp';
const friend={id:randomUUID(),status:'accepted',person:{id,nickname:'Player',displayName:'Sample',avatarUrl:'/assets/'+file},last:{text:'never forward'}};
const card={id,allowed:true,rank:'SS',nickname:'Player',tags:['private']};
const detail=()=>({op:'detail',owner,id,request:randomUUID()});
const list=()=>({op:'list',request:randomUUID()});
function fixture(rows=[friend],profile=card){
 const output=[],paths=[];
 const session=phoneCardSession(owner,async(path,options)=>{
  paths.push(path);
  assert.equal(options.cache,'no-store');
  assert.equal(options.redirect,'error');
  assert.equal(options.credentials,'omit');
  assert.ok(options.signal instanceof AbortSignal);
  if(path==='/collective/contacts')return rows;
  assert.equal(path,'/collective/players/'+id);
  return profile;
 },path=>path==='/assets/'+file?{file}:undefined,x=>output.push(JSON.parse(x)));
 return {output,paths,send:q=>session.receive(JSON.stringify(q)),close:session.close};
}

test('only native messages on the same HTTPS Audit portal',()=>{
 const origin='https://example.invalid',path='/audit-portal/collective';
 assert.equal(phoneCardPage(origin,origin,path),true);
 for(const url of ['http://example.invalid','https://foreign.invalid','https://user@example.invalid','not a URL'])
  assert.equal(phoneCardPage(url,origin,path),false);
 for(const other of ['/','/audit-portal','/audit-portal/../profile','/audit-portal/%2e%2e/profile'])
  assert.equal(phoneCardPage(origin,origin,other),false);
 const event={isTrusted:true,source:null,ports:[],origin:''};
 assert.equal(nativePhoneCardMessage(event,origin),true);
 for(const change of [{source:{}},{isTrusted:false},{origin:'https://foreign.invalid'},{ports:[{}]}])
  assert.equal(nativePhoneCardMessage({...event,...change},origin),false);
 assert.equal(phoneCardSession('00000000-0000-0000-0000-000000000000'),undefined);
});
test('owner query is local, scoped to this session and accepts only a fresh UUID',async()=>{
 const f=fixture(),query={op:'owner',request:randomUUID()};
 for(const invalid of [{op:'owner'},{...query,id},{...query,owner:randomUUID()},{...query,request:'invalid'},
  {...query,request:'00000000-0000-0000-0000-000000000000'}])await f.send(invalid);
 assert.deepEqual(f.output,[]);
 await f.send(query);
 await f.send(query);
 assert.deepEqual(f.output,[{...query,owner}]);
 f.close();
 await f.send({...query,request:randomUUID()});
 assert.deepEqual(f.output,[{...query,owner},{op:'reset'}]);
 assert.deepEqual(f.paths,[]);
});
test('list exposes only accepted, unique peers and nicknames, capped at 200',async()=>{
 const rows=[null,{...friend,status:'pending'},friend,friend,{...friend,person:{id:owner,nickname:'Me'}},
  {...friend,person:{id:randomUUID(),nickname:'X'.repeat(65)}},...Array.from({length:220},()=>({status:'accepted',person:{id:randomUUID(),nickname:'Other'}}))];
 const f=fixture(rows),q=list();
 await f.send(q);
 assert.deepEqual(f.paths,['/collective/contacts']);
 const [result]=f.output;
 assert.deepEqual(Object.keys(result).sort(),['op','owner','people','request']);
 assert.equal(result.owner,owner);assert.equal(result.request,q.request);assert.equal(result.op,'list');
 assert.equal(result.people.length,200);
 assert.equal(new Set(result.people.map(x=>x.id)).size,200);
 assert.deepEqual(result.people[0],{id,name:'Player'});
 assert.ok(result.people.slice(1).every(p=>p.name==='Other'&&p.id!==owner));
});
test('detail rechecks friendship and privacy, passes only catalog filename and valid rank',async()=>{
 const f=fixture(),q=detail();
 await f.send(q);
 assert.deepEqual(f.paths,['/collective/contacts','/collective/players/'+id]);
 assert.deepEqual(f.output,[{...q,name:'Player',rank:'SS',portrait:file}]);
 for(const avatarUrl of ['https://outside.invalid/'+file,'/assets/ether-portrait-v1-unknown.webp','/assets/../'+file]){
  const other=fixture([{...friend,person:{id,nickname:'Player',avatarUrl}}],{...card,rank:'SSSS'});
  await other.send(q);
  assert.deepEqual(other.output,[{...q,name:'Player',rank:null,portrait:null}]);
 }
 for(const rank of ['F','E','D','C','B','A','S','SS','SSS',null]){
  const other=fixture([friend],{...card,rank});
  await other.send(q);
  assert.equal(other.output[0].rank,rank);
 }
});
test('self, wrong owner, revoked friendship, missing profile grants and mismatched id fail closed',async()=>{
 for(const [q,rows,profile,count] of [
  [{...detail(),owner:randomUUID()},[friend],card,0],[{...detail(),id:owner},[friend],card,0],
  [detail(),[{...friend,status:'pending'}],card,1],[detail(),[],card,1],[detail(),null,card,1],
  [detail(),[friend],{...card,allowed:false},2],[detail(),[friend],{...card,id:owner},2],[detail(),[friend],undefined,2]
 ]){
  const f=fixture(rows,profile===undefined?null:profile);
  await f.send(q);
  assert.deepEqual(f.output,[{op:'reset',request:q.request}]);
  assert.equal(f.paths.length,count);
 }
});
test('unrecognized fields, arbitrary operations, repeated requests and floods cannot trigger extra reads',async()=>{
 const f=fixture(),q=list();
 for(const input of [{...q,url:'https://outside.invalid'}, {...q,op:'call'}, {...detail(),id:'../me'}, {...q,request:'invalid'},null,'javascript:alert(1)'])await f.send(input);
 assert.equal(f.paths.length,0);
 await f.send(q);await f.send(q);
 assert.equal(f.paths.length,1);
 for(let i=0;i<20;i++)await f.send(list());
 assert.equal(f.paths.length,8);
});
test('session teardown aborts outstanding queries, resets once and discards late results',async()=>{
 for(const stage of ['contacts','profile']){
  const gate=Promise.withResolvers(),started=Promise.withResolvers();
  let signal;
  const replies=[];
  const session=phoneCardSession(owner,async(path,options)=>{
   if(stage==='profile'&&path.endsWith('contacts'))return [friend];
   signal=options.signal;started.resolve();return gate.promise;
  },()=>undefined,m=>replies.push(JSON.parse(m)));
  const waiting=session.receive(JSON.stringify(detail()));
  await started.promise;
  session.close();session.close();
  assert.equal(signal.aborted,true);
  gate.resolve(stage==='profile'?card:[friend]);
  await waiting;
  await session.receive(JSON.stringify(list()));
  assert.deepEqual(replies,[{op:'reset'}]);
 }
});
test('transport errors never include diagnostics and parallel requests are bounded',async()=>{
 const replies=[],gate=Promise.withResolvers();
 let count=0;
 const session=phoneCardSession(owner,async()=>{count++;await gate.promise;throw Error('private error')},
  ()=>undefined,m=>replies.push(JSON.parse(m)));
 const requests=[list(),list(),list()];
 const pending=requests.map(q=>session.receive(JSON.stringify(q)));
 assert.equal(count,2);
 assert.deepEqual(replies,[{op:'reset',request:requests[2].request}]);
 gate.resolve();
 await Promise.all(pending);
 assert.equal(replies.length,3);
 for(const q of requests)assert.deepEqual(replies.find(x=>x.request===q.request),{op:'reset',request:q.request});
});
test('a contact removed after selection cannot be read from an earlier snapshot',async()=>{
 const replies=[],q=list(),pick=detail();
 let calls=0;
 const session=phoneCardSession(owner,async path=>{
  assert.equal(path,'/collective/contacts');
  return ++calls===1?[friend]:[];
 },()=>undefined,m=>replies.push(JSON.parse(m)));
 await session.receive(JSON.stringify(q));
 await session.receive(JSON.stringify(pick));
 assert.equal(calls,2);
 assert.deepEqual(replies,[{...q,owner,people:[{id,name:'Player'}]},{op:'reset',request:pick.request}]);
});

test('hidden display name stays hidden, and an invalid name cannot invalidate the whole picker',async()=>{
 const q=detail(),f=fixture([friend],{...card,displayName:null});
 await f.send(q);
 assert.equal(f.output[0].name,card.nickname);
 const visible=fixture([friend],{...card,displayName:'Лира'});
 await visible.send(q);
 assert.equal(visible.output[0].name,'Лира');
 const rows=[{...friend,person:{id:randomUUID(),displayName:'Private'}},
  {...friend,person:{id:randomUUID(),displayName:'Private',nickname:'a\u200db'}},friend];
 const g=fixture(rows);await g.send(list());
 assert.deepEqual(g.output[0].people,[{id,name:'Player'}]);
});
test('the picker and link confirmation never expose a contact display name before a permitted card',async()=>{
 const q=list(),pick=detail(),f=fixture([friend],{...card,allowed:false,displayName:'Private'});
 await f.send(q);
 await f.send(pick);
 assert.deepEqual(f.output,[{...q,owner,people:[{id,name:friend.person.nickname}]},{op:'reset',request:pick.request}]);
});
test('a saved friend beyond the picker limit is rechecked separately',async()=>{
 const others=Array.from({length:200},()=>({...friend,person:{...friend.person,id:randomUUID()}}));
 const f=fixture([...others,friend]);
 await f.send(list());
 assert.ok(!f.output[0].people.some(p=>p.id===id));
 await f.send(detail());
 assert.equal(f.output[1].portrait,file);
});
