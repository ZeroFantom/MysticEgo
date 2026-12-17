import {test} from 'node:test';
import assert from 'node:assert/strict';
import {stationPlayback} from './renderer/src/stationPlayback.ts';
import {placeFingertip} from './desktop-roaming.mjs';

const gesture={type:'audit-avatar',motion:'wave',mood:'happy'};
const lip={type:'audit-voice',speech:0.6,viseme:'ee',speaking:true};
const end={type:'audit-avatar-stop'};

function fixture(t){
 const timers=new Map();
 let id=0;
 globalThis.window={
  setTimeout(fn,delay){assert.equal(delay,600);timers.set(++id,fn);return id},
  clearTimeout(key){timers.delete(key)}
 };
 t.after(()=>{delete globalThis.window});
 const cues=[],mouth=[],stops=[],faces=[];
 const playback=stationPlayback({
  react:event=>cues.push(event),stop:()=>stops.push(true),
  say:()=>assert.fail('Station audio must never be resynthesized in Companion')
 },frame=>mouth.push(frame),direction=>faces.push(direction));
 return {...playback,cues,mouth,stops,timers,faces};
}

test('station gestures are visual only and speech ends without cancelling the pose',t=>{
 const {receive,cues,stops,mouth,timers}=fixture(t);
 receive(gesture);
 assert.deepEqual(cues,[{motion:'wave',mood:'happy'}]);
 receive(lip);
 assert.deepEqual(mouth.at(-1),{speech:0.6,viseme:'ee',speaking:true});
 receive({...lip,speech:0,speaking:false});
 assert.equal(mouth.at(-1),null);
 assert.equal(timers.size,0);
 assert.equal(stops.length,1);
});

test('a gesture during speech preserves the mouth frame until a stop or watchdog timeout',t=>{
 const {receive,cues,mouth,timers}=fixture(t);
 receive(gesture);receive(lip);receive(lip);
 assert.equal(timers.size,1);
 timers.values().next().value();
 assert.equal(mouth.at(-1),null);
 receive(lip);receive({...gesture,motion:'nod'});
 assert.equal(timers.size,1);
 assert.equal(mouth.at(-1).viseme,'ee');
 assert.deepEqual(cues.at(-1),{motion:'nod',mood:'happy'});
 receive(lip);receive(end);
 assert.equal(timers.size,0);
 assert.equal(mouth.at(-1),null);
});

test('late station frames and stops cannot interrupt a local reply after reset',t=>{
 const {receive,reset,mouth,stops}=fixture(t);
 receive(lip);receive(end);
 assert.deepEqual([mouth.length,stops.length],[0,0]);
 receive(gesture);receive(lip);reset();
 const counts=[mouth.length,stops.length];
 receive(lip);receive(end);reset();
 assert.deepEqual([mouth.length,stops.length],counts);
 receive(gesture);receive(lip);
 assert.equal(mouth.at(-1).viseme,'ee');
});

test('a station target aligns the projected fingertip on either side of the avatar',()=>{
 const work={x:-1280,y:0,width:1280,height:760},body={x:-700,y:15,width:180,height:235};
 for(const target of [{x:-930,y:180},{x:-250,y:500}]){
  const first=placeFingertip(body,work,target);
  assert.equal(first.facing,target.x<-700?-1:1);
  const tip={x:first.facing===1?138:42,y:95,facing:first.facing};
  const corrected=placeFingertip(body,work,target,tip);
  assert.equal(corrected.x+tip.x,target.x);
  assert.equal(corrected.y+tip.y,target.y);
 }
 for(const target of [{x:-1280,y:0},{x:-750,y:759},{x:1,y:200},{x:NaN,y:145}])
  assert.equal(placeFingertip(body,work,target),null);
 assert.equal(placeFingertip(body,work,{x:-250,y:500},{x:190,y:85,facing:1}),null);
});
test('station gesture forwards a direction without forwarding any target data',t=>{
 const {receive,cues,faces}=fixture(t);
 for(const motion of ['crawl','point','press','think','celebrate','shrug','stretch']){
  receive({...gesture,motion,facing:-1,target:{x:1,y:2}});
  assert.deepEqual(cues.at(-1),{motion,mood:'happy'});
  assert.equal(faces.at(-1),-1);
 }
});
