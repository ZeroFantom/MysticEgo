import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer,request} from 'node:http';
import {once} from 'node:events';
import {clearPersonalHistory,createOrchestraConnection,createPersonalChat} from './personal-chat.mjs';
import {localReply} from './local-chat.mjs';
import {createSpeechService} from './speech-service.mjs';

const central = 'https://orchestra.example.test:8443';
const session = {central, token:'private-credential', id:'owner', login:'owner'};
const sent = {id:'1', role:'user', text:'Привет!', at:'2026-12-13T16:00:00Z'};
const received = {...sent, id:'2', role:'assistant', text:'Здравствуйте!'};
const secret = 'private-credential';

function fixture(overrides = {}) {
  const calls = [];
  let generation = 7;
  const chat = createPersonalChat({
    isAgent:false, generation:()=>generation, authorized:async()=>session,
    json:async(url, options)=>{
      calls.push({url, ...options});
      if (options.method === 'POST')
        return {sent:{...sent, owner:secret}, received, proposals:[secret], token:secret};
      if (options.method === 'DELETE') return null;
      return [sent, {...received, metadata:secret}];
    },
    ...overrides
  });
  return {chat, calls, switchAccount:()=>generation++};
}

test('reads shared history, sends once and clears with a 204 response', async()=>{
  const {chat,calls} = fixture();
  assert.deepEqual(await chat.history(7), [sent,received]);
  assert.deepEqual(await chat.send('  Привет!  ',7), [sent,received]);
  assert.deepEqual(await chat.clear(7), []);
  const base = central + '/api/v1/assistant/workbench/';
  assert.deepEqual(calls.map(c=>[c.method,c.url]), [
    ['GET', base+'history'], ['POST', base+'chat'], ['DELETE', base+'history']
  ]);
  assert.deepEqual(JSON.parse(calls[1].body), {text:sent.text});
  for (const call of calls) {
    assert.equal(call.headers.Authorization,'Bearer '+session.token);
    assert.equal(call.redirect,'error');
    assert.equal(call.cache,'no-store');
    assert.equal(call.credentials,'omit');
  }
});

test('rejects Agent and stale renderer generations before any session lookup', async()=>{
  let authorizedCount = 0;
  const authorized = async()=>{ authorizedCount++; return session; };
  for (const isAgent of [true,false]) {
    const {chat,calls} = fixture({isAgent,authorized});
    const expected = isAgent ? 7 : 6;
    await assert.rejects(chat.history(expected));
    await assert.rejects(chat.send('text',expected));
    await assert.rejects(chat.clear(expected));
    assert.equal(calls.length,0);
  }
  assert.equal(authorizedCount,0);
});

test('switches during token refresh or HTTP requests never transfer a message to another account', async()=>{
  const early = fixture({authorized:async()=>{early.switchAccount();return session;}});
  await assert.rejects(early.chat.send('hello'), /изменилась/);
  assert.equal(early.calls.length,0);
  const late = fixture({json:async()=>{late.switchAccount();return [sent,received];}});
  await assert.rejects(late.chat.history(), /изменилась/);
});

test('refuses HTTP, URL credentials, paths, query strings and fragments', async()=>{
  for (const address of ['http://127.0.0.1:5500','https://user:pass@example.test',central+'/wrong',central+'?query',central+'#test','invalid']) {
    const {chat,calls} = fixture({authorized:async()=>({...session, central:address})});
    await assert.rejects(chat.history());
    assert.equal(calls.length,0);
  }
});

test('validates input and filters untrusted reply fields', async()=>{
  const {chat,calls} = fixture();
  for (const value of [null, 2, '', '  ', 'a'.repeat(4001)]) await assert.rejects(chat.send(value), /4000/);
  assert.equal(calls.length,0);
  await chat.send('a'.repeat(4000));
  assert.equal(calls.length,1);
  for (const invalid of [null,{},[{...sent,role:'system'}],[{...sent,text:42}],[{...sent,at:'invalid'}]]) {
    await assert.rejects(fixture({json:async()=>invalid}).chat.history(), /Некорректный/);
  }
  await assert.rejects(fixture({json:async()=>({sent,received:sent})}).chat.send('hello'), /Некорректный/);
});

test('errors never echo credentials or trigger an automatic POST retry', async()=>{
  for (const status of [401,403,409,429,503,504,undefined]) {
    let count=0;
    const {chat} = fixture({json:async()=>{count++;throw Object.assign(Error(secret),{status});}});
    await assert.rejects(chat.send('hello'), error=>!error.message.includes(secret));
    assert.equal(count,1);
  }
  const {chat} = fixture({authorized:async()=>{throw Error(secret);}});
  await assert.rejects(chat.history(), error=>!error.message.includes(secret));
});

test('successful history deletion still acknowledges the original owner when logout races a 204',async()=>{
  const late=fixture({json:async(_,options)=>{
    assert.equal(options.method,'DELETE');
    late.switchAccount();
    return null;
  }});
  assert.deepEqual(await late.chat.clear(7),[]);
  await assert.rejects(late.chat.clear(7),/изменилась/);
});

test('Orchestra availability follows remote traffic, independent of node, model and stale failures',async()=>{
  let generation=1,fail;
  const status=createOrchestraConnection(async route=>{
    if(route==='delayed')return new Promise((_,reject)=>{fail=reject});
    if(route==='offline')throw Error('Network failed');
    if(route.endsWith('/chat')||route==='topology')throw Object.assign(Error('Disabled'),{status:503});
    return [];
  },()=>generation);
  assert.equal(status.online,null);
  await assert.rejects(status.json('offline'));
  assert.equal(status.online,false);
  const old=status.json('delayed');
  assert.deepEqual(await status.json('history'),[]);
  fail(Error('timed out'));
  await assert.rejects(old);
  assert.equal(status.online,true);
  await assert.rejects(status.json('topology'));
  assert.equal(status.online,false);
  await assert.rejects(status.json(central+'/api/v1/assistant/workbench/chat',{method:'POST'}));
  assert.equal(status.online,true);
  const cancellation=new AbortController();
  const switched=status.json('delayed',{signal:cancellation.signal});
  cancellation.abort();
  fail(Error('cancelled'));
  await assert.rejects(switched);
  assert.equal(status.online,true);
  const previous=status.json('delayed');
  generation++;
  fail(Error('old owner'));
  await assert.rejects(previous);
  assert.equal(status.online,null);
});

test('Audit switches in place with isolated memory, distinct delete, no automatic fallback or cross-account reuse',async()=>{
  const switches=[],contexts=[];
  const {chat,calls,switchAccount}=fixture({
    sessionActive:()=>true,onSwitch:()=>switches.push(chat.mode),
    replyLocal:async({text,history})=>{
      contexts.push(history.map(m=>m.text));
      if(text==='unavailable')throw Error('LM Studio');
      return {text:'local response'};
    }
  });
  assert.equal(chat.mode,'online');
  assert.deepEqual(await chat.history(7),[sent,received]);
  assert.throws(()=>chat.select('https://foo.test',7));
  assert.throws(()=>chat.select('offline',6));
  assert.equal(chat.select('offline',7),'offline');
  assert.deepEqual(await chat.history(7,'offline'),[]);
  await assert.rejects(chat.history(7));
  await assert.rejects(chat.send('old shared draft',7,'online'));
  await assert.rejects(chat.send(' ',7,'offline'));
  await assert.rejects(chat.clear(7,'online'));
  const pair=await chat.send('private',7,'offline');
  assert.deepEqual(pair.map(m=>m.text),['private','local response']);
  assert.deepEqual(contexts,[[]]);
  assert.equal(chat.select('online',7),'online');
  await assert.rejects(chat.send('private draft',7,'offline'));
  assert.deepEqual(await chat.history(7),[sent,received]);
  chat.select('offline',7);
  assert.deepEqual(await chat.history(7,'offline'),pair);
  await assert.rejects(chat.send('unavailable',7,'offline'),/LM Studio/);
  assert.deepEqual(await chat.history(7,'offline'),pair);
  assert.deepEqual(await chat.clear(7,'offline'),[]);
  assert.deepEqual(await chat.history(7,'offline'),[]);
  await chat.send('new private',7,'offline');
  switchAccount();
  await assert.rejects(chat.history(7,'offline'));
  await assert.rejects(chat.history(8,'offline'));
  chat.select('offline',8);
  assert.deepEqual(await chat.history(8,'offline'),[]);
  assert.deepEqual(switches,['offline','online','offline','offline']);
  assert.deepEqual(calls.map(c=>c.method),['GET','GET']);
  chat.reset();
  assert.equal(chat.mode,'online');
});

test('switches abort outstanding requests and expired sessions cannot publish local replies or gestures',async()=>{
  let active=true,release,signal;
  const gestures=[];
  const {chat,calls}=fixture({
    sessionActive:()=>active,prepareReply:()=>value=>gestures.push(value),
    replyLocal:async options=>{
      signal=options.signal;
      return new Promise(resolve=>{release=()=>resolve({text:'stale'})});
    }
  });
  assert.throws(()=>fixture({isAgent:true}).chat.select('offline',7));
  chat.select('offline',7);
  const old=chat.send('private',7,'offline');
  await assert.rejects(chat.send('duplicate',7,'offline'),/Дождитесь/);
  await assert.rejects(chat.clear(7,'offline'),/Дождитесь/);
  chat.select('online',7);
  assert.equal(signal.aborted,true);
  chat.select('offline',7);
  release();
  await assert.rejects(old,/Режим/);
  const expiring=chat.send('valid until now',7,'offline');
  active=false;
  release();
  await assert.rejects(expiring,/Сессия истекла/);
  await assert.rejects(chat.history(7,'offline'),/Сессия истекла/);
  await assert.rejects(chat.send('expired',7,'offline'),/Сессия истекла/);
  assert.throws(()=>chat.select('offline',7),/Сессия истекла/);
  assert.deepEqual(gestures,[]);
  assert.deepEqual(calls,[]);
  active=true;
  assert.deepEqual(await chat.history(7,'offline'),[]);
  chat.select('online',7);
  const beforeToken=chat.send('shared',7);
  chat.select('offline',7);
  await assert.rejects(beforeToken,/Режим/);
  assert.deepEqual(calls,[]);
});

async function loopback(t,serve){
  const traffic=[];
  const server=createServer(async(req,res)=>{
    let body='';
    for await(const part of req)body+=part;
    const entry={path:req.url,headers:req.headers,method:req.method,body:body&&JSON.parse(body)};
    traffic.push(entry);
    const {status=200,headers,data}=serve(entry);
    res.writeHead(status,{'Content-Type':'application/json',...headers});
    res.end(JSON.stringify(data));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  function replyLocal(options) {
    return localReply(options,(requestOptions,callback)=>{
      assert.equal(requestOptions.host,'127.0.0.1');
      assert.equal(requestOptions.port,1234);
      assert.equal(requestOptions.agent,false);
      return request({...requestOptions,port:server.address().port},callback);
    });
  }
  return {traffic,replyLocal};
}

const catalog={models:[
  {type:'embedding',loaded_instances:[{id:'ignore'}]},
  {type:'llm',key:'qwen/qwen3-1.7b',loaded_instances:[{id:'fixture'}]}
]};
const completion=content=>({choices:[{message:{role:'assistant',content,tool_calls:[]}}]});

test('LM Studio receives only recent private turns on loopback, with no tool or token and live gesture only',async t=>{
  let content='<think>private</think>\nОтвет.\n[[avatar:wave:happy]]';
  const {traffic,replyLocal}=await loopback(t,req=>({data:req.method==='GET'?catalog:completion(content)}));
  const gestures=[];
  const {chat,calls}=fixture({
    sessionActive:()=>true,replyLocal,prepareReply:()=>avatar=>gestures.push(avatar)
  });
  chat.select('offline',7);
  const pair=await chat.send('Привет',7,'offline');
  assert.equal(pair[1].text,'Ответ.');
  assert.deepEqual(gestures,[{motion:'wave',mood:'happy'}]);
  assert.equal(JSON.stringify(await chat.history(7,'offline')).includes('avatar'),false);
  content='Ответ 2\n[[avatar:press:happy]]\n[[avatar:wave:happy]]';
  await chat.send('Второй вопрос',7,'offline');
  assert.deepEqual(gestures[1],{motion:'idle',mood:'neutral'});
  assert.deepEqual(traffic.map(c=>c.path),['/api/v1/models','/v1/chat/completions','/api/v1/models','/v1/chat/completions']);
  const data=traffic.at(-1).body;
  assert.equal(data.model,'fixture');
  assert.equal(data.tools,undefined);
  assert.match(data.messages[0].content,/\[\[avatar:/);
  assert.deepEqual(data.messages.slice(1),[
    {role:'user',content:'Привет'},{role:'assistant',content:'Ответ.'},{role:'user',content:'Второй вопрос'}
  ]);
  assert.equal(JSON.stringify(traffic).includes(secret),false);
  assert.deepEqual(calls,[]);
});

test('no redirects, model auto-load, nested tool calls or unbounded provider responses',async t=>{
  let answer;
  const {traffic,replyLocal}=await loopback(t,()=>answer);
  const {chat,calls}=fixture({sessionActive:()=>true,replyLocal});
  chat.select('offline',7);
  answer={status:302,headers:{Location:central},data:secret};
  await assert.rejects(chat.send('private',7,'offline'),/Проверьте модель/);
  answer={data:{models:[{type:'llm',key:'qwen/qwen3-1.7b',loaded_instances:[]}]}};
  await assert.rejects(chat.send('private',7,'offline'),/Загрузите/);
  answer={data:{models:[],body:'a'.repeat(530000)}};
  await assert.rejects(chat.send('private',7,'offline'),/Проверьте модель/);
  answer={data:{...catalog,choices:[{message:{role:'assistant',content:secret,tool_calls:[{name:'shell'}]}}]}};
  await assert.rejects(chat.send('private',7,'offline'),/Проверьте модель/);
  assert.equal(traffic.filter(c=>c.method==='POST').length,1);
  assert.deepEqual(await chat.history(7,'offline'),[]);
  assert.deepEqual(calls,[]);
});

test('LM Studio scans older APIs without treating downloaded models as loaded, and rechecks session before POST',async t=>{
  let active=true;
  const {traffic,replyLocal}=await loopback(t,({path})=>{
    if(path==='/api/v1/models')return {status:404};
    if(path==='/api/v0/models'){
      active=false;
      return {data:{data:[{type:'llm',id:'legacy',state:'loaded'}]}};
    }
    throw Error('A revoked session must not reach completion');
  });
  const {chat}=fixture({sessionActive:()=>active,replyLocal});
  chat.select('offline',7);
  await assert.rejects(chat.send('private',7,'offline'),/Сессия истекла/);
  assert.deepEqual(traffic.map(c=>c.method),['GET','GET']);
});

test('a pending cloud approval cannot speak a private reply after switching mode or account',async()=>{
  for(const kind of ['orchestra','cloud']){
    for(const ownerChanges of [true,false]){
      let complete,owner=7,uploads=0;
      const speech=createSpeechService({
        env:{MYSTICEGO_AUDIT_TTS_CLOUD_URL:'https://voice.test/v1/audio/speech',MYSTICEGO_AUDIT_TTS_CLOUD_KEY:'private'},
        session:()=>({...session,expiration:Date.now()+60000}),account:()=>owner,
        confirmCloud:()=>new Promise(resolve=>{complete=resolve}),
        request:async()=>{uploads++;throw Error('unexpected network request')}
      });
      const {chat}=fixture({generation:()=>owner,sessionActive:()=>true,onSwitch:speech.reset,replyLocal:async()=>({text:'private'})});
      const approval=speech.enable(kind,owner);
      if(ownerChanges){owner++;chat.reset();speech.reset()}
      chat.select('offline',owner);
      complete(true);
      assert.equal(await approval,false);
      await speech.send((text,g)=>chat.send(text,g,'offline'),'private',owner);
      await assert.rejects(speech.speak(owner));
      assert.equal(uploads,0);
    }
  }
});

test('an offline clear and stale confirmation cannot delete shared history or the local journal',async()=>{
  const {chat,calls}=fixture({sessionActive:()=>true,replyLocal:async()=>({text:'local fixture'})});
  const cleared=[];
  const journal={clearHistory:async(g,clear)=>{const messages=await clear(g);cleared.push(g);return messages}};
  chat.select('offline',7);
  await chat.send('private',7,'offline');
  await assert.rejects(clearPersonalHistory(chat,journal,7,'online'),/Режим/);
  assert.equal((await chat.history(7,'offline')).length,2);
  assert.deepEqual(await clearPersonalHistory(chat,journal,7,'offline'),[]);
  assert.deepEqual(await chat.history(7,'offline'),[]);
  chat.select('online',7);
  await assert.rejects(clearPersonalHistory(chat,journal,7,'offline'),/Режим/);
  assert.deepEqual(calls,[]);
  assert.deepEqual(cleared,[]);
  assert.deepEqual(await clearPersonalHistory(chat,journal,7,'online'),[]);
  assert.deepEqual(calls.map(call=>call.method),['DELETE']);
  assert.deepEqual(cleared,[7]);
});
