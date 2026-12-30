import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createSpeechService} from './speech-service.mjs';

const env={
  MYSTICEGO_AUDIT_TTS_CLOUD_URL:'https://voice.test/v1/audio/speech',
  MYSTICEGO_AUDIT_TTS_CLOUD_KEY:'provider-only'
};
const user={central:'https://orchestra.test',token:'session-only',expiration:Date.now()+60000};
const packet=()=>new Response('ID3-fake',{headers:{'content-type':'audio/mpeg'}});
function fixture(params={}){
  return createSpeechService({
    env,account:()=>4,session:()=>user,confirmCloud:async()=>true,
    request:async()=>{throw Error('Network disabled')},...params
  });
}
function respond(service,text='Новый ответ',id='assistant-45'){
  return service.send(async prompt=>[{id:'user-44',role:'user',text:prompt},{id,role:'assistant',text}],'Личный вопрос',4);
}

test('loopback OpenAI-compatible server receives a single fresh assistant reply only',async t=>{
  const calls=[];
  const server=createServer(async(req,res)=>{
    let body='';
    for await(const part of req)body+=part;
    calls.push({path:req.url,method:req.method,authorization:req.headers.authorization,body:JSON.parse(body)});
    res.writeHead(200,{'Content-Type':'audio/mpeg','Connection':'close'});
    res.end('ID3-fake');
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const service=fixture({env:{...env,
    MYSTICEGO_AUDIT_TTS_LOCAL_URL:'http://127.0.0.1:'+server.address().port+'/v1/audio/speech',
    MYSTICEGO_AUDIT_TTS_LOCAL_VOICE:'example',
    MYSTICEGO_AUDIT_TTS_LOCAL_MODEL:'voice-model'
  },request:fetch,confirmCloud:async()=>false});
  await respond(service);
  assert.equal(await service.enable('local',4),true);
  await assert.rejects(service.speak(4));
  await respond(service);
  const {mime,bytes}=await service.speak(4,'Ignored attacker input');
  assert.equal(mime,'audio/mpeg');
  assert.equal(Buffer.from(bytes).toString(),'ID3-fake');
  assert.equal(bytes.byteLength,bytes.buffer.byteLength);
  await assert.rejects(service.speak(4));
  assert.deepEqual(calls,[{path:'/v1/audio/speech',method:'POST',authorization:undefined,
    body:{input:'Новый ответ',voice:'example',model:'voice-model',response_format:'mp3'}}]);
});

test('rejects invalid endpoints and generations without contacting any provider',async()=>{
  for(const endpoint of ['http://voice.test','https://voice.test?bad','https://user@voice.test','https://127.0.0.1']){
    const service=fixture({env:{
      ...env,MYSTICEGO_AUDIT_TTS_CLOUD_URL:endpoint+'/v1/audio/speech',
      MYSTICEGO_AUDIT_TTS_LOCAL_URL:'http://lan.test/v1/audio/speech'
    },session:()=>({...user,central:'http://orchestra.test'})});
    assert.deepEqual(service.options(4),{espeak:false,local:false,cloud:null,orchestra:null});
    for(const mode of ['local','cloud','orchestra','constructor'])assert.equal(await service.enable(mode,4),false);
    assert.throws(()=>service.options(3));
    await assert.rejects(service.enable('orchestra',3));
  }
  assert.equal(fixture({env:{...env,MYSTICEGO_AUDIT_TTS_CLOUD_KEY:''}}).options(4).cloud,null);
});

test('native approval is mandatory, account reset invalidates an outstanding dialog and response',async()=>{
  for(const mode of ['orchestra','cloud']){
    const service=fixture({confirmCloud:async()=>false});
    assert.equal(await service.enable(mode,4),false);
    await respond(service);
    await assert.rejects(service.speak(4));
    const other=fixture();
    const pending=other.enable(mode,4);
    other.reset();
    assert.equal(await pending,false);
    await other.enable(mode,4);
    const reply=respond(other);
    other.disable(4);
    await reply;
    await assert.rejects(other.speak(4));
  }
});

test('separates package and external credentials and never accepts arbitrary destinations or request text',async()=>{
  const calls=[],approvals=[];
  const service=fixture({
    request:async(url,init)=>{calls.push({url,...init});return packet()},
    confirmCloud:async(origin,mode)=>{approvals.push([origin,mode]);return true}
  });
  assert.deepEqual(service.options(4),{espeak:false,local:false,cloud:'https://voice.test',orchestra:'https://orchestra.test'});
  for(const mode of ['orchestra','cloud']){
    assert(await service.enable(mode,4));
    await respond(service);
    await service.speak(4);
    await assert.rejects(service.speak(4));
  }
  assert.deepEqual(approvals,[['https://orchestra.test','orchestra'],['https://voice.test','cloud']]);
  assert.equal(calls.length,2);
  assert.equal(calls[0].url,user.central+'/api/v1/audit/cloud/speech');
  assert.equal(calls[0].headers.Authorization,'Bearer session-only');
  assert.deepEqual(JSON.parse(calls[0].body),{messageId:'assistant-45'});
  assert.equal(calls[1].url,env.MYSTICEGO_AUDIT_TTS_CLOUD_URL);
  assert.equal(calls[1].headers.Authorization,'Bearer provider-only');
  assert.equal(JSON.parse(calls[1].body).input,'Новый ответ');
  for(const call of calls){
    assert.equal(call.redirect,'error');
    assert.equal(call.credentials,'omit');
    assert.equal(call.cache,'no-store');
    assert.equal(call.method,'POST');
    assert.ok(call.signal instanceof AbortSignal);
  }
});

test('package requires a valid chat-issued reply ID and ignores renderer input',async()=>{
  const calls=[];
  const service=fixture({request:async(_,init)=>{calls.push(JSON.parse(init.body));return packet()}});
  assert(await service.enable('orchestra',4));
  await service.send(async()=>[{id:'user-5',role:'user'},{role:'assistant',text:'Без идентификатора'}],'Запрос',4);
  await assert.rejects(service.speak(4,'forged-id'));
  for(const id of [null,42,'','   ','invalid/id','a'.repeat(65)]){
    await respond(service,'Ответ',id);
    await assert.rejects(service.speak(4,'forged-id'));
  }
  assert.equal(calls.length,0);
  await respond(service,'Не пересылать текст','current_reply-6');
  await service.speak(4,'forged-id');
  assert.deepEqual(calls,[{messageId:'current_reply-6'}]);
  await assert.rejects(service.speak(4));
  assert.equal(calls.length,1);
});

test('package errors, length and media limits fail without retry or fallback',async()=>{
  for(const [status,expected] of [[402,'package-empty'],[404,'package-disabled'],[503,'package-disabled']]){
    let count=0;
    const service=fixture({request:async()=>{count++;return new Response('private',{status})}});
    await service.enable('orchestra',4);
    await respond(service,'a'.repeat(2001));
    assert.deepEqual(await service.speak(4),{error:'too-long'});
    assert.equal(count,0);
    await respond(service,'a'.repeat(2000));
    assert.deepEqual(await service.speak(4),{error:expected});
    await assert.rejects(service.speak(4));
    assert.equal(count,1);
  }
  for(const request of [
    async()=>new Response('ID3-fake',{headers:{'Content-Type':'audio/wav'}}),
    async()=>new Response('<html>',{headers:{'Content-Type':'audio/mpeg'}}),
    async()=>new Response('ID3-fake',{headers:{'Content-Type':'audio/mpeg','Content-Length':'5242881'}}),
    async()=>new Response(new Uint8Array(5242881),{headers:{'Content-Type':'audio/mpeg'}}),
    async()=>Response.redirect('https://elsewhere.test'),
    async()=>{throw Error('session-only')}
  ]){
    const service=fixture({request});
    await service.enable('orchestra',4);
    await respond(service);
    await assert.rejects(service.speak(4),/^Error: Синтез речи недоступен. Проверьте настройки.$/);
  }
});

test('revocation cancels in-flight speech, stale sessions cannot redirect the package',async()=>{
  let session=user,signal;
  const service=fixture({session:()=>session,request:async(_,init)=>{signal=init.signal;return packet()}});
  await service.enable('orchestra',4);
  await respond(service);
  session={...user,central:'https://other.test'};
  await assert.rejects(service.speak(4));
  assert.equal(signal,undefined);
  session=user;
  await respond(service);
  const pending=service.speak(4);
  service.reset();
  assert(signal.aborted);
  await assert.rejects(pending);
});
