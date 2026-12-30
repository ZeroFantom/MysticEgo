import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createSpeechService} from './speech-service.mjs';
import {createEspeak} from './speech-espeak.mjs';

function header(){
  const output=Buffer.alloc(64);
  output.write('RIFF');
  output.write('WAVEfmt ',8);
  output.write('data',36);
  for(const [offset,n] of [[4,0x7ffff024],[16,16],[24,22050],[28,44100],[40,0x7ffff000]])output.writeUInt32LE(n,offset);
  for(const [offset,n] of [[20,1],[22,1],[32,2],[34,16],[46,1234]])output.writeUInt16LE(n,offset);
  return output;
}
function stat(file){
  const binary=file.endsWith('espeak-ng')||file.endsWith('espeak-ng.exe');
  return {uid:0,mode:0o755,isFile:()=>binary,isDirectory:()=>!binary,isSymbolicLink:()=>false};
}
function engine({output=header,calls=[],...overrides}={}){
  return createEspeak({
    platform:'linux',access:()=>{},stat,
    run(file,args,options,callback){
      const stdin=new EventEmitter();
      stdin.end=(text,encoding)=>{
        calls.push({file,args,options,text,encoding});
        queueMicrotask(()=>callback(null,output()));
      };
      return {stdin};
    },
    ...overrides
  });
}
function session(offline){
  return createSpeechService({
    account:()=>1,env:{},offline,
    confirmCloud:()=>assert.fail('offline speech must never request cloud consent'),
    request:()=>assert.fail('offline speech must never make an HTTP request')
  });
}
const respond=(service,text)=>service.send(async()=>[{},{role:'assistant',text}],'question',1);

test('checks only fixed installation paths, ownership, permissions and non-symlink directories',()=>{
  const paths=[];
  for(const platform of ['linux','win32','darwin']){
    const offline=engine({platform,access:file=>{paths.push(file);throw Error('Missing')}});
    assert.equal(offline.available(),false);
  }
  assert.deepEqual(paths,['/usr/bin/espeak-ng','/usr/local/bin/espeak-ng',
    'C:\\Program Files\\eSpeak NG\\espeak-ng.exe','C:\\Program Files (x86)\\eSpeak NG\\espeak-ng.exe']);
  for(const invalid of [{uid:1000},{mode:0o775},{isSymbolicLink:()=>true},{isDirectory:()=>false}]){
    const offline=engine({stat:file=>file==='/usr'?{...stat(file),...invalid}:stat(file)});
    assert.equal(offline.available(),false);
  }
  assert.equal(engine({platform:'win32',stat:file=>({...stat(file),isSymbolicLink:()=>file.endsWith('eSpeak NG')})}).available(),false);
});

test('eSpeak supports four UI languages, receives plain stdin and repairs the piped WAV lengths',async()=>{
  for(const [language,voice] of [['ru','ru'],['en','en'],['zh','cmn'],['ko','ko']]){
    const calls=[];
    const service=session(engine({calls}));
    assert.equal(service.options(1).espeak,true);
    await respond(service,'Unapproved');
    assert(await service.enable('espeak',1,language));
    await assert.rejects(service.speak(1));
    await respond(service,'<speak>Привет \u0001 [[пример]]</speak> \n <audio src="ignored"/> --version');
    const {mime,bytes}=await service.speak(1);
    const wave=Buffer.from(bytes);
    assert.equal(mime,'audio/wav');
    assert.equal(wave.readUInt32LE(4),wave.length-8);
    assert.equal(wave.readUInt32LE(40),wave.length-44);
    assert.equal(wave.readUInt16LE(46),1234);
    await assert.rejects(service.speak(1));
    assert.equal(calls.length,1);
    const [{file,args,options,text,encoding}]=calls;
    assert.equal(file,'/usr/bin/espeak-ng');
    assert.deepEqual(args,['--stdin','-b','1','-v',voice,'-s','156','--stdout']);
    assert.equal(text,'Привет пример --version');
    assert.equal(encoding,'utf8');
    assert.deepEqual(options.env,{});
    assert.equal(options.shell,false);
    assert.equal(options.cwd,'/usr/bin');
    assert.equal(options.windowsHide,true);
    assert(options.signal instanceof AbortSignal);
    assert.equal(options.timeout,15000);
    assert.equal(options.maxBuffer,8388608);
  }
});

test('invalid language, disappeared installation, oversized input and empty text cannot start eSpeak',async()=>{
  let exists=true;
  const calls=[];
  const service=session(engine({calls,access:()=>{if(!exists)throw Error('Removed')}}));
  for(const value of [undefined,null,42,'','fr','ru -m','../../file','__proto__','ru\u0000']){
    assert.equal(await service.enable('espeak',1,value),false);
  }
  assert(await service.enable('espeak',1,'en'));
  await respond(service,'<tag></tag>');
  await assert.rejects(service.speak(1));
  await respond(service,'x'.repeat(4097));
  assert.deepEqual(await service.speak(1),{error:'too-long'});
  await respond(service,'test');
  exists=false;
  await assert.rejects(service.speak(1));
  assert.equal(service.options(1).espeak,false);
  assert.equal(await service.enable('espeak',1,'ru'),false);
  assert.equal(calls.length,0);
});

test('a session reset aborts the process and discards late audio',async()=>{
  const calls=[];
  const service=session(engine({calls}));
  await service.enable('espeak',1,'en');
  await respond(service,'test');
  const pending=service.speak(1);
  service.reset();
  assert(calls[0].options.signal.aborted);
  await assert.rejects(pending);
});

test('invalid WAV format, partial samples, oversized output and child errors fail closed',async()=>{
  const signal=new AbortController().signal;
  for(const output of [()=>header().subarray(0,44),()=>header().subarray(0,63),
    ()=>Buffer.alloc(8388610),()=>Buffer.alloc(66),
    ()=>{const b=header();b.writeUInt16LE(3,20);return b}]){
    await assert.rejects(engine({output}).speak('test','en',signal));
  }
  const offline=engine({run:(_file,_args,_options,callback)=>{
    const stdin=new EventEmitter();
    stdin.end=()=>callback(Error('Private path and input'));
    return {stdin};
  }});
  await assert.rejects(offline.speak('test','en',signal),/^Error: Локальный голос недоступен\.$/);
});
