import test from 'node:test';
import assert from 'node:assert/strict';
import {commandExamples,commandResult,executeCommand,localCommand} from './assistant-commands.mjs';

function fixture(){
  const calls=[];
  const options={
    generation:7,current:()=>true,
    snapshot:async()=>({isAgent:false,actor:'Owner',accountGeneration:7,personalOnline:true}),
    navigate:target=>{calls.push(['screen',target]);return target},
    gesture:async(...args)=>{calls.push(['gesture',...args]);return {ok:true}},
    stopSpeech:()=>calls.push(['stop']),
    launch:async(...args)=>{calls.push(['launch',...args]);return {ok:true}}
  };
  return {calls,options,execute:(text,extra)=>executeCommand(localCommand(text),{...options,...extra})};
}

test('match whole commands only, including every localized command example',()=>{
  assert.equal(localCommand('  ОТКРОЙ   настройки! '),'appearance');
  assert.equal(localCommand('что ты умеешь'),'help');
  for(const lang of ['ru','en','zh-CN','ko']){
    assert.deepEqual(commandExamples(lang).map(localCommand),[
      'help','connection','appearance','journal','tools','wave','nod','sit','dance','smile',
      'crawl','stretch','think','celebrate','shrug','stop',
      {kind:'point',screen:'journal'},{kind:'press',screen:'tools'}
    ]);
  }
  for(const text of ['«кивни»','сначала помаши','помаши и кивни','помаши\n','пома\u200bши',
      'что значит «открой журнал»?','помаши! кивни','покажи инструменты; запусти x',null,{},'constructor']){
    assert.equal(localCommand(text),undefined);
  }
});

test('screen navigation is local, named and isolated from device control',async()=>{
  const {execute,calls}=fixture();
  for(const text of ['открой настройки','открой журнал','покажи инструменты']){
    assert.equal((await execute(text)).message,'opened');
  }
  assert.equal((await execute('что ты умеешь')).message,'help');
  assert.deepEqual(calls,[['screen','appearance'],['screen','journal'],['screen','tools']]);
});

test('connection reports only the personal Audit health and drops stale or club results',async()=>{
  const {execute}=fixture();
  const status=async changes=>execute('проверь подключение',{snapshot:async()=>({
    isAgent:false,actor:'Owner',accountGeneration:7,online:true,...changes
  })});
  assert.equal((await status({})).message,'offline');
  assert.equal((await status({personalRunning:true})).message,'starting');
  assert.equal((await status({personalOnline:true})).message,'online');
  for(const changes of [{accountGeneration:8},{actor:null},{isAgent:true}]){
    assert.equal(await status(changes),null);
  }
});

test('gestures are fixed, owner-bound and stop also silences active playback',async()=>{
  const {calls,execute}=fixture();
  for(const text of ['помаши','кивни','потанцуй','присядь','улыбнись','стоп'])await execute(text);
  assert.deepEqual(calls,[
    ['gesture',7,'wave','happy'],['gesture',7,'nod','neutral'],['gesture',7,'dance','happy'],
    ['gesture',7,'sit','neutral'],['gesture',7,'idle','happy'],['stop'],['gesture',7,'stop','neutral']
  ]);
  assert.equal((await execute('помаши',{gesture:async()=>({ok:false})})).message,'absent');
  assert.equal((await execute('стоп',{gesture:async()=>{throw Error('SECRET')}})).message,'quiet');
});

test('launch accepts only explicit typed aliases, never speech, a path or trailing arguments',async()=>{
  const {calls,execute,options}=fixture();
  for(const text of ['запусти music','Запусти приложение music.player-2_a']){
    assert.equal(await execute(text),null);
    assert.equal((await execute(text,{typed:true})).message,'launched');
  }
  for(const alias of ['../foo','a/b','a;b','abc м','приложение','one two','x'.repeat(41),'c:\\app','file.exe --start','']){
    assert.equal(localCommand('запусти приложение '+alias),undefined);
    assert.equal(await executeCommand({kind:'launch',alias},{...options,typed:true}),null);
  }
  assert.deepEqual(calls,[['launch',7,'music'],['gesture',7,'celebrate','happy'],
    ['launch',7,'music.player-2_a'],['gesture',7,'celebrate','happy']]);
  for(const reason of ['unknown','denied','changed','cancelled','busy','failed','SECRET']){
    const result=await execute('запусти music',{typed:true,launch:async()=>({ok:false,reason})});
    assert.equal(result.message,reason==='SECRET'?'failed':reason);
    assert.doesNotMatch(commandResult(result,'ru'),/SECRET/);
    assert.deepEqual(calls.at(-1),['gesture',7,'shrug','surprised']);
  }
});

test('no invocation after sign-out and no late result reaching another owner',async()=>{
  const {calls,execute}=fixture();
  for(const text of ['открой настройки','помаши','стоп','запусти music']){
    assert.equal(await execute(text,{typed:true,current:()=>false}),null);
    assert.equal(await execute(text,{typed:true,generation:null}),null);
  }
  assert.deepEqual(calls,[]);
  let active=true;
  const late=execute('кивни',{current:()=>active,gesture:async()=>{active=false;return {ok:true}}});
  assert.equal(await late,null);
});

test('point and press only address the four named station sections',async()=>{
  const {execute,calls,options}=fixture();
  const guide=async(command,generation)=>{
    calls.push([command,generation]);
    return {message:'pointed'};
  };
  for(const [name,screen] of [['журнал','journal'],['инструменты','tools'],['оформление','appearance'],['обзор','overview']]){
    for(const [verb,kind] of [['покажи','point'],['нажми','press']]){
      await execute(verb+' кнопку '+name,{guide});
      assert.deepEqual(calls.at(-1),[{kind,screen},7]);
    }
  }
  for(const text of ['кнопку журнал','нажми кнопку удалить','нажми кнопку журнал дважды',
    'нажми кнопку #logout','покажи кнопку доступ','нажми кнопку журнал и выйди','нажми кнопку учётная запись']){
    assert.equal(localCommand(text),undefined);
  }
  for(const screen of ['account','chat','#logout','constructor','__proto__']){
    assert.equal(await executeCommand({kind:'press',screen},{...options,guide}),null);
  }
  assert.equal(calls.length,8);
});

test('additional gestures are owner-triggered and a missing companion does not break launch',async()=>{
  const {execute,calls}=fixture();
  for(const command of ['проползи','потянись','задумайся','порадуйся','пожми плечами'])await execute(command);
  assert.deepEqual(calls,[
    ['gesture',7,'crawl','neutral'],['gesture',7,'stretch','happy'],['gesture',7,'think','neutral'],
    ['gesture',7,'celebrate','happy'],['gesture',7,'shrug','surprised']
  ]);
  assert.equal((await execute('запусти music',{typed:true,gesture:async()=>{throw Error()}})).message,'launched');
});
