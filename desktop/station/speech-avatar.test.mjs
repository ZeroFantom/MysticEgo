import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {buttonPosition,createSpeechAvatar} from './speech-avatar.mjs';
import {speechFrame,followSpeech,followUtterance} from './speech-analyser.mjs';
import {createPersonalChat} from './personal-chat.mjs';
import {createSpeechService} from './speech-service.mjs';

function fixture(){
  let owner=7,time=100;
  const messages=[];
  const child=Object.assign(new EventEmitter(),{connected:true,send:packet=>messages.push(packet)});
  const account=()=>owner;
  const avatar=createSpeechAvatar({account,now:()=>time});
  avatar.attach(child,7);
  const bytes=new Uint8Array([99,42]);
  const output=createSpeechService({env:{},account,onReset:avatar.endVoice,
    offline:{available:()=>true,speak:async()=>({mime:'audio/wav',bytes})}});
  const sent={role:'user',id:'u',text:'Question',at:'2026-10-19T13:00:00Z'};
  const received={role:'assistant',id:'a',text:'Private reply',at:sent.at,
    avatar:{motion:'dance',mood:'happy',token:'secret'}};
  const chat=createPersonalChat({isAgent:false,generation:account,prepareReply:avatar.prepareReply,
    authorized:async()=>({central:'https://test.invalid',token:'secret'}),
    json:async(_,opts)=>opts.method==='GET'?[received]:{sent,received}});
  const start=async()=>{
    assert.equal(await output.enable('espeak',7,'ru'),true);
    await output.send(chat.send,'Hello',7);
    return (await avatar.speak(output,7)).playbackTicket;
  };
  return {avatar,chat,child,output,start,messages,advance:()=>{time+=100},swap:()=>{owner++}};
}

test('live personal replies animate the owner companion without exposing metadata or requiring TTS',async()=>{
  const {chat,messages,avatar,output}=fixture();
  await chat.history(7);
  assert.deepEqual(messages,[]);
  const result=await output.send(chat.send,'Hello',7);
  assert.equal(result[1].avatar,undefined);
  assert.deepEqual(messages,[{type:'audit-avatar',motion:'dance',mood:'happy'}]);
  await assert.rejects(avatar.speak(output,7));
  assert.equal(avatar.frame(7,1,7,0),false);
  avatar.prepareReply(7)({motion:'stop',mood:'secret'});
  assert.deepEqual(messages.at(-1),{type:'audit-avatar',motion:'idle',mood:'neutral'});
});

test('owner commands, disconnection, stop and account changes invalidate pending reactions',()=>{
  const {avatar,messages,child,swap}=fixture();
  const reply=avatar.prepareReply(7);
  assert.deepEqual(avatar.command(7,'wave','surprised'),{ok:true});
  assert.equal(avatar.command(7,'__proto__','sad').ok,false);
  assert.equal(avatar.command(6,'wave','sad').ok,false);
  assert.equal(avatar.command(7,'stop','neutral').ok,true);
  reply({motion:'wave',mood:'happy'});
  assert.deepEqual(messages.at(-1),{type:'audit-avatar-stop'});
  child.emit('disconnect');
  assert.equal(avatar.command(7,'sit','neutral').ok,false);
  avatar.attach(child,7);
  swap();
  assert.equal(avatar.command(7,'wave','neutral').ok,false);
  assert.equal(avatar.command(8,'wave','neutral').ok,false);
});

test('only bounded animation data crosses the active playback channel',async()=>{
  const {start,avatar,messages,output,advance,swap}=fixture();
  const ticket=await start();
  assert.ok(Number.isSafeInteger(ticket));
  assert.equal(avatar.frame(6,ticket,4,0),false);
  for(const [level,shape] of [[16,0],[1.5,1],[9,-1],[0,5],[NaN,0],['secret',4],[3,'ih']])
    assert.equal(avatar.frame(7,ticket,level,shape),false);
  assert.equal(avatar.frame(7,ticket,12,2),true);
  assert.equal(avatar.frame(7,ticket,5,0),false);
  assert.deepEqual(messages.at(-1),{type:'audit-voice',speech:0.8,viseme:'ou',speaking:true});
  advance();
  assert.equal(avatar.frame(7,ticket,0,0),true);
  assert.equal(avatar.frame(7,ticket,-1,0),true);
  assert.deepEqual(messages.at(-1),{type:'audit-voice',speech:0,viseme:'aa',speaking:false});
  const next=await start();
  assert.notEqual(ticket,next);
  assert.equal(avatar.frame(7,ticket,4,0),false);
  assert.equal(avatar.frame(7,next,4,0),true);
  output.reset();
  assert.equal(messages.at(-1).speaking,false);
  assert.equal(avatar.frame(7,next,4,0),false);
  const current=await start();
  swap();
  assert.equal(avatar.frame(7,current,4,0),false);
  avatar.detach();
});

test('late synthesis cannot resume after stop or reconnect',async()=>{
  const {avatar,child}=fixture();
  let resolve;
  const pending=avatar.speak({speak:()=>new Promise(done=>{resolve=done})},7);
  avatar.stop();
  avatar.attach(child,7);
  resolve({bytes:new Uint8Array([1])});
  assert.equal((await pending).playbackTicket,undefined);
});

test('Web Audio follows real samples, clamps levels and cleans up if stopped before resume',async()=>{
  const bins=new Uint8Array(1024);
  const samples=new Float32Array(2048);
  assert.deepEqual(speechFrame(samples,bins,48000),[0,0]);
  samples.fill(1);
  bins[10]=224;
  assert.deepEqual(speechFrame(samples,bins,48000),[15,2]);
  bins[104]=255;
  assert.deepEqual(speechFrame(samples,bins,48000),[15,3]);
  let resume,closed=false;
  class Paused{
    state='suspended';
    resume(){return new Promise(done=>{resume=done})}
    close(){closed=true;return Promise.resolve()}
  }
  const frames=[];
  const stop=followSpeech({},(...values)=>frames.push(values),Paused);
  stop();stop();resume();await Promise.resolve();
  assert.equal(closed,true);
  assert.deepEqual(frames,[[-1,0]]);
});

test('system voice receives a single bounded playback ticket only for a fresh authorized reply',async()=>{
  const {chat,output,avatar,messages,swap}=fixture();
  await output.send(chat.send,'Hello',7);
  assert.equal(await output.enable('system',7),true);
  await assert.rejects(avatar.speak(output,7));
  await output.send(chat.send,'Hello',7);
  const packet=await avatar.speak(output,7);
  assert.deepEqual(packet,{system:true,playbackTicket:1});
  await assert.rejects(avatar.speak(output,7));
  assert.equal(avatar.frame(7,1,7,1),true);
  output.disable(7);
  assert.deepEqual(messages.at(-1),{type:'audit-voice',speech:0,viseme:'aa',speaking:false});
  assert.equal(avatar.frame(7,1,7,1),false);
  swap();
  await assert.rejects(output.enable('system',7));
});

test('English and Russian system boundaries realign the estimate and stop severs callbacks',t=>{
  t.mock.timers.enable({apis:['setInterval']});
  const utterance={text:'Алиса Hello Юля'},frames=[];
  const stop=followUtterance(utterance,(...frame)=>frames.push(frame));
  const pending=utterance.onboundary;
  t.mock.timers.tick(500);
  assert.deepEqual(frames,[]);
  utterance.onstart();
  assert.deepEqual(frames.at(-1),[13,0]);
  utterance.onboundary({name:'word',charIndex:6});
  t.mock.timers.tick(105);
  assert.deepEqual(frames.at(-1),[10,3]);
  utterance.onpause();
  t.mock.timers.tick(105);
  assert.deepEqual(frames.at(-1),[0,0]);
  utterance.onresume();
  utterance.onboundary({name:'word',charIndex:12});
  t.mock.timers.tick(105);
  assert.deepEqual(frames.at(-1),[9,2]);
  stop();
  pending({charIndex:6});
  t.mock.timers.tick(500);
  assert.deepEqual(frames,[[13,0],[10,3],[0,0],[9,2],[-1,0]]);
  assert.equal(utterance.onstart,null);
  assert.equal(utterance.onboundary,null);
});

test('button targeting maps client coordinates to the current station at fractional scale only',()=>{
  const box={x:-1280,y:20,width:800,height:640};
  const pos=buttonPosition({x:100,y:140},box,1.25);
  assert.deepEqual(pos,{x:-1155,y:195});
  for(const x of [0,640,700,-4,Infinity,NaN,'20'])
    assert.equal(buttonPosition({x,y:1},box,1.25),null);
  const {avatar,messages}=fixture();
  assert.ok(avatar.command(7,'press','neutral',{...pos,button:'untrusted'}).ok);
  assert.deepEqual(messages.pop(),{type:'audit-avatar',motion:'press',mood:'neutral',target:pos});
  assert.equal(avatar.command(7,'dance','neutral',pos).ok,false);
  assert.equal(avatar.command(8,'point','neutral',pos).ok,false);
  avatar.prepareReply(7)({motion:'press',mood:'neutral',target:pos});
  assert.deepEqual(messages.pop(),{type:'audit-avatar',motion:'press',mood:'neutral'});
});

test('a late reply cannot replace an explicit gesture or suppress voice playback', async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {avatar,messages}=fixture();
  const reply=avatar.prepareReply(7);
  t.mock.timers.tick(410);
  const target={x:148,y:212};
  assert.ok(avatar.command(7,'press','neutral',target).ok);
  t.mock.timers.tick(440); // The earlier prompt would start a think gesture now.
  reply({motion:'nod',mood:'happy'});
  assert.deepEqual(messages,[{type:'audit-avatar',motion:'press',mood:'neutral',target}]);
  const pending=avatar.speak({speak:async()=>({system:true})},7);
  assert.ok(avatar.command(7,'point','neutral',target).ok);
  const {playbackTicket}=await pending;
  assert.equal(avatar.frame(7,playbackTicket,12,2),true);
  assert.equal(messages.at(-1).type,'audit-voice');
  const next=avatar.prepareReply(7);
  assert.equal(avatar.command(7,'press','neutral',{x:NaN,y:1}).ok,false);
  next({motion:'wave',mood:'happy'});
  assert.equal(messages.at(-1).motion,'wave');
});
