import test from 'node:test';
import assert from 'node:assert/strict';
import {addressedPrompt,createHearing} from './local-hearing.mjs';

const webm=Uint8Array.of(0x1a,0x45,0xdf,0xa3,1,2);
function setup(overrides={}){
  const calls=[];
  const script={time:0,generation:4,authorized:true,consent:true,status:'ready',text:'Мистик, как дела?'};
  const hearing=createHearing({
    allowed:id=>id===script.generation,
    authorize:async()=>script.authorized,
    confirm:async questions=>{calls.push(['consent',questions]);return script.consent},
    request:async(url,options)=>{
      calls.push([url,options]);
      return Response.json(options.body?{text:script.text}:{status:script.status});
    },
    now:()=>script.time,...overrides
  });
  return {calls,script,hearing};
}
test('only a short addressed utterance, or specifically enabled short question, leaves recognition',()=>{
  assert.equal(addressedPrompt('Мистик, как дела?'),'как дела?');
  assert.equal(addressedPrompt('Mystic Ego: what time is it?'),'what time is it?');
  assert.equal(addressedPrompt('小秘，几点了？'),'几点了？');
  assert.equal(addressedPrompt('미스틱, 몇 시야?'),'몇 시야?');
  assert.equal(addressedPrompt('Что нам обсудить?'),'');
  assert.equal(addressedPrompt('Что нам обсудить?',true),'Что нам обсудить?');
  for(const line of ['Где мой Мистик?', 'Мистик', 'Мистический вечер', 'Мистик, где ты? Он ответил.',
    'Мистик, узнай мой пароль', 'Мистик, код 2345', 'Мистик, позвони +7 800 600',
    'Mystic, read http://example.com','Что это? А это?', 'Мистик, читай\nсообщение', 'Мистик, '+'д'.repeat(350)]){
    assert.equal(addressedPrompt(line),'',line);
  }
  for(const line of ['Включи свет', 'Что слышно', 'Какой пароль?', 'Кто '+'а'.repeat(119)+'?', 'Кто это? А это?']){
    assert.equal(addressedPrompt(line,true),'',line);
  }
});
test('requires a valid account, a healthy local endpoint and separate native consent',async()=>{
  const {hearing,calls,script}=setup();
  assert.equal(await hearing.start(5),'denied');
  script.authorized=false;
  assert.equal(await hearing.start(4),'denied');
  assert.equal(calls.length,0);
  script.authorized=true;
  script.status='offline';
  assert.equal(await hearing.start(4),'unavailable');
  assert.equal(calls.length,1);
  script.status='ready';
  script.consent=false;
  assert.equal(await hearing.start(4,true),'cancelled');
  assert.deepEqual(calls.at(-1),['consent',true]);
  assert.equal(hearing.active,false);
  assert.equal(await hearing.hear(4,webm),null);
});
test('only WebM to fixed loopback, no credentials or redirects, per-session cooldown',async()=>{
  const {hearing,calls,script}=setup();
  assert.equal(await hearing.start(4),'ready');
  assert.equal(await hearing.start(4,true),'denied');
  assert.equal(hearing.active,true);
  for(const bytes of [[],null,new Uint8Array(100),new Uint8Array(1024*1024)]){
    assert.equal(await hearing.hear(4,bytes),null);
  }
  assert.equal(await hearing.hear(7,webm),null);
  assert.equal(calls.length,2);
  assert.equal(await hearing.hear(4,webm),'как дела?');
  assert.deepEqual(calls.map(c=>c[0]),['http://127.0.0.1:1237/health','consent','http://127.0.0.1:1237/v1/audio/transcriptions']);
  const [,options]=calls.at(-1);
  assert.equal(options.redirect,'error');
  assert.equal(options.credentials,'omit');
  assert.equal(options.headers,undefined);
  assert.deepEqual([...options.body.keys()],['file']);
  assert.deepEqual(new Uint8Array(await options.body.get('file').arrayBuffer()),webm);
  script.time=7999;
  assert.equal(await hearing.hear(4,webm),'');
  assert.equal(calls.length,3);
  script.time=8000;
  script.text='Когда обед?';
  assert.equal(await hearing.hear(4,webm),'');
  hearing.stop();
  assert.equal(await hearing.start(4,true),'ready');
  assert.equal(await hearing.hear(4,webm),script.text);
  script.time+=29000;
  assert.equal(await hearing.hear(4,webm),'');
  script.time+=1000;
  assert.equal(await hearing.hear(4,webm),script.text);
});
test('stop aborts pending local recognition, overlapping audio and stale results are discarded',async()=>{
  let complete,signal;
  const {hearing}=setup({request:async(_,opts)=>{
    if(!opts.body)return Response.json({status:'ready'});
    signal=opts.signal;
    return new Promise(resolve=>{complete=resolve});
  }});
  await hearing.start(4);
  const pending=hearing.hear(4,webm);
  assert.equal(await hearing.hear(4,webm),'');
  hearing.stop();
  assert.equal(signal.aborted,true);
  complete(Response.json({text:'Мистик, проверь'}));
  assert.equal(await pending,null);
  assert.equal(hearing.active,false);
});
test('change of account or revocation blocks delivery to the personal chat',async()=>{
  const {hearing,script}=setup();
  await hearing.start(4);
  script.authorized=false;
  assert.equal(await hearing.hear(4,webm),null);
  script.generation++;
  assert.equal(hearing.active,false);
  assert.equal(await hearing.hear(4,webm),null);
});
test('failed or excessive local replies are not interpreted as prompts',async()=>{
  for(const response of [new Response('no'),Response.json({status:'ready',text:'a'.repeat(2000)}),Response.error()]){
    const {hearing}=setup({request:async()=>response});
    assert.equal(await hearing.start(4),'unavailable');
    assert.equal(hearing.active,false);
  }
});
test('background listening needs separate consent and a live system indicator',async()=>{
  let icon=false,closed=0;
  const consent=[];
  const {hearing}=setup({
    confirm:async(questions,background)=>{consent.push([questions,background]);return true},
    indicator:()=>{icon=true;return {active:()=>icon,close:()=>{icon=false;closed++}}}
  });
  assert.equal(await hearing.start(4,true),'ready');
  assert.equal(hearing.inBackground,false);
  assert.equal(icon,false);
  hearing.stop();
  assert.equal(await hearing.start(4,false,true),'background');
  assert.equal(hearing.inBackground,true);
  assert.deepEqual(consent,[[true,false],[false,true]]);
  icon=false;
  assert.equal(hearing.inBackground,false);
  hearing.stop();
  assert.equal(closed,1);
  const unavailable=setup({indicator:()=>null}).hearing;
  assert.equal(await unavailable.start(4,false,true),'ready');
  assert.equal(unavailable.inBackground,false);
  unavailable.stop();
});

test('late microphone consent is discarded on mode or account change, even after switching back',async()=>{
  for(const reason of ['owner','mode','roundTrip']){
    let mode='offline',show,approve;
    const pending=new Promise(resolve=>{show=resolve});
    const {hearing,script}=setup({
      mode:()=>mode,
      confirm:(_questions,_background,destination)=>{
        show(destination);
        return new Promise(resolve=>{approve=resolve});
      }
    });
    assert.equal(await hearing.start(4,true,true,'online'),'denied');
    const offer=hearing.start(4,true,true,'offline');
    assert.equal(await pending,'offline');
    assert.equal(hearing.engaged,true);
    if(reason==='owner')script.generation++;
    else mode='online';
    if(reason==='roundTrip'){
      hearing.stop();
      mode='offline';
    }
    approve(true);
    assert.equal(await offer,'cancelled');
    assert.equal(hearing.active,false);
    assert.equal(hearing.engaged,false);
    assert.equal(await hearing.hear(4,webm,'offline'),null);
  }
});

test('a late local transcript cannot cross to the shared chat or a replacement microphone session',async()=>{
  let mode='offline',complete,calls=0;
  const {hearing}=setup({
    mode:()=>mode,
    request:async(_url,options)=>{
      if(!options.body)return Response.json({status:'ready'});
      calls++;
      return new Promise(resolve=>{complete=resolve});
    }
  });
  assert.equal(await hearing.start(4,true,false,'offline'),'ready');
  assert.equal(await hearing.hear(4,webm,'online'),null);
  assert.equal(calls,0);
  const old=hearing.hear(4,webm,'offline');
  mode='online';
  hearing.stop();
  assert.equal(await hearing.start(4,true,false,mode),'ready');
  assert.equal(await hearing.hear(4,webm,'offline'),null);
  complete(Response.json({text:'Мистик, личный вопрос'}));
  assert.equal(await old,null);
  assert.equal(hearing.active,true);
  assert.equal(calls,1);
});
