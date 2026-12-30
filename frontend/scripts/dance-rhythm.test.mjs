import test from 'node:test';
import assert from 'node:assert/strict';
import {createDanceRhythm,danceLevels} from '../packages/ui/src/avatar/danceRhythm.ts';
import {createMusicInput} from '../packages/ui/src/avatar/avatarAudio.ts';

// Synthetic kick envelopes, a quiet sustained midrange and deterministic frame jitter.
// No audio files, actual capture, browser or network are needed.
function simulate(update,start,bpm,amplitude,beats=10,sampleRate=48000){
 const period=60000/bpm,end=start+beats*period;
 const bins=new Float32Array(512).fill(-Infinity);
 let now=start,index=0,total=0,count=0,error=0,last;
 while(now<end){
  const n=Math.floor((now-start)/period),offset=now-start-n*period;
  const gain=amplitude*(n%4===0?1:.8);
  bins[2]=20*Math.log10(gain*Math.exp(-offset/58));
  bins[24]=20*Math.log10(amplitude*.08);
  const {accent,level}=danceLevels(bins,sampleRate);
  last=update(now,accent,level);
  assert.ok(last.beat>=0&&last.beat<=1&&last.rhythm.energy>=0&&last.rhythm.energy<=1);
  assert.ok(last.rhythm.confidence>=0&&last.rhythm.confidence<=1);
  if(n>=beats-3){
   total+=last.rhythm.energy;
   count++;
   error=Math.max(error,Math.abs(last.rhythm.lastBeatMs-(start+n*period)));
  }
  now+=1000/60+Math.sin(index++*1.6)*2;
 }
 return {end,...last.rhythm,mean:total/count,error};
}

for(const [bpm,sampleRate] of [[70,44100],[105,48000],[145,96000]]){
 test('detects '+bpm+' BPM with bounded phase error at '+sampleRate+' Hz',()=>{
  const result=simulate(createDanceRhythm(),1200,bpm,.3,12,sampleRate);
  assert.ok(Math.abs(result.bpm-bpm)<1.5,JSON.stringify(result));
  assert.ok(result.confidence>.85);
  assert.ok(result.error<20,'late by '+result.error+' ms');
 });
}

test('relocks after both faster and slower tempo changes and follows volume separately',()=>{
 const update=createDanceRhythm();
 const slow=simulate(update,100,70,.15);
 const fast=simulate(update,slow.end,145,.15);
 const soft=simulate(update,fast.end,105,.04);
 const loud=simulate(update,soft.end,105,.65);
 for(const [sample,bpm] of [[slow,70],[fast,145],[soft,105],[loud,105]]){
  assert.ok(Math.abs(sample.bpm-bpm)<2&&sample.confidence>.8,JSON.stringify(sample));
 }
 assert.ok(loud.mean>soft.mean*2);
});

test('two delayed beats do not displace a stable cluster',()=>{
 const update=createDanceRhythm();
 let now=0,result;
 for(const gap of [0,884,832,866,883,833,1000,1033,887]){
  now+=gap;
  for(let t=now-gap+16;t<now;t+=16)update(t,0);
  result=update(now,.6);
 }
 assert.ok(Math.abs(result.rhythm.bpm-70)<2);
 assert.ok(result.rhythm.confidence>.6);
});

test('silence, sustained notes and a suspended tab do not preserve a false tempo',()=>{
 const update=createDanceRhythm();
 assert.deepEqual(update(0,0),{beat:0,rhythm:{bpm:0,confidence:0,energy:0,lastBeatMs:0}});
 const {end}=simulate(update,500,145,.25);
 for(let i=0;i<100;i++)update(end+i*16,0);
 assert.deepEqual(update(end+1600,0),{beat:0,rhythm:{bpm:0,confidence:0,energy:0,lastBeatMs:0}});
 for(let i=0;i<100;i++)assert.equal(update(end+1700+i*16,.5).rhythm.confidence,0);
 const resume=simulate(update,end+3500,70,.25);
 assert.ok(Math.abs(resume.bpm-70)<2);
 assert.equal(update(resume.end+5000,.4).rhythm.confidence,0);
});

function fakeStream(audio=true){
 const track=kind=>Object.assign(new EventTarget(),{kind,enabled:true,readyState:'live',stop(){this.readyState='ended'}});
 const tracks=[track('video'),track('audio')];
 return {getTracks:()=>tracks,getAudioTracks:()=>audio?[tracks[1]]:[]};
}

function mockCapture(t){
 const requests=[],frames=new Map(),outputs=[];
 let closed=0,broken=false;
 const request=options=>new Promise(resolve=>requests.push({resolve,options}));
 class Context{
  state='running';sampleRate=48000;
  createMediaStreamSource(){return {connect(){},disconnect(){}}}
  createAnalyser(){
   if(broken)throw Error('audio unavailable');
   return {frequencyBinCount:512,getFloatFrequencyData:bins=>bins.fill(-Infinity)};
  }
  async close(){closed++}
 }
 const overrides={
  navigator:{mediaDevices:{getUserMedia:request,getDisplayMedia:request}},
  AudioContext:Context,requestAnimationFrame:fn=>{frames.set(1,fn);return 1},
  cancelAnimationFrame:id=>frames.delete(id)
 };
 for(const [key,value] of Object.entries(overrides)){
  const original=Object.getOwnPropertyDescriptor(globalThis,key);
  Object.defineProperty(globalThis,key,{configurable:true,value});
  t.after(()=>original?Object.defineProperty(globalThis,key,original):delete globalThis[key]);
 }
 const input=createMusicInput(frame=>outputs.push(frame));
 assert.equal(requests.length,0);
 return {input,requests,frames,outputs,closed:()=>closed,fail:()=>{broken=true}};
}

test('stop during permission, superseded requests and browser share ending release every track',async t=>{
 const {input,requests,frames,outputs,closed}=mockCapture(t);
 const first=input.start('mic'),a=fakeStream();
 input.stop();
 requests[0].resolve(a);
 assert.equal(await first,false);
 assert.ok(a.getTracks().every(track=>track.readyState==='ended'));
 const second=input.start('mic'),third=input.start('shared'),b=fakeStream(),c=fakeStream();
 assert.deepEqual(requests[2].options,{audio:true,video:true});
 requests[2].resolve(c);
 assert.equal(await third,true);
 assert.equal(c.getTracks()[0].enabled,false);
 assert.equal(c.getTracks()[1].enabled,true);
 requests[1].resolve(b);
 assert.equal(await second,false);
 assert.ok(b.getTracks().every(track=>track.readyState==='ended'));
 assert.ok(c.getTracks().every(track=>track.readyState==='live'));
 const stale=frames.get(1);
 stale();
 assert.equal(outputs.at(-1).rhythm.confidence,0);
 c.getTracks()[0].dispatchEvent(new Event('ended'));
 stale();
 assert.equal(frames.size,0);
 assert.ok(c.getTracks().every(track=>track.readyState==='ended'));
 assert.deepEqual(outputs.at(-1),{beat:0});
 assert.equal(closed(),1);
});

test('empty share and analyser failure both release streams',async t=>{
 const {input,requests,fail,closed}=mockCapture(t);
 for(const available of [false,true]){
  const stream=fakeStream(available);
  if(available)fail();
  const task=input.start('shared');
  requests.at(-1).resolve(stream);
  await assert.rejects(task);
  assert.ok(stream.getTracks().every(track=>track.readyState==='ended'));
 }
 assert.equal(closed(),1);
});
