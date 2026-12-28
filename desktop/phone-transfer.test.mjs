import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parsePose,encodePose,modelId,poseSeconds,wirePhase} from './renderer/src/transferProtocol.ts';
import {createDanceClock} from '../frontend/packages/ui/src/avatar/danceClock.ts';

const now=1700000000000;
const wire='ME1;1700000000000;dance;happy;7000;120;1;750;500;1000;scout';
const state={time:now,motion:'dance',mood:'happy',phaseMs:7000,bpm:120,playing:true,x:750,y:500,scale:1000,model:'scout'};

test('ME1 matches the Android fixture exactly and never serializes extra fields',()=>{
 assert.deepEqual(parsePose(wire,now),state);
 assert.equal(encodePose({...state,token:'ignored',path:'ignored'}),wire);
 for(const model of ['builtin','scout','0123abcdef456789']){
  for(const motion of ['wave','dance','sit','idle','nod','walk']){
   const value={...state,playing:false,x:0,y:1000,bpm:60,phaseMs:3600000,scale:1700,model,motion};
   assert.deepEqual(parsePose(encodePose(value),now),value);
  }
 }
});

test('rejects noncanonical ASCII, extra data, file paths, commands and out-of-range values',()=>{
 for(const bad of [null,23,{},wire+'\n',' '+wire,wire+';extra',wire+'\x00',wire+'\r',wire.replaceAll(';',','),'1'.repeat(10000)])
  assert.throws(()=>parsePose(bad,now));
 for(const [field,values] of [
  [0,['me1','ME2']],[1,['01700000000000','1.7e12','170000000000','0000000000001']],
  [2,['press','crawl','point','constructor','Walk']],[3,['smile','toString','__proto__']],
  [4,['-1','1.5','3600001','001','1e3','1\n','５']],[5,['59','201','+90','120.0']],
  [6,['true','2','00','01','']],[7,['-1','1001','00']],[8,['0x10','-0','1001']],
  [9,['649','1701','NaN']],[10,['file:///a.vrm','../a','scоut','0123456789ABCDEF','0123456789abcdef0','0123456789abcde']]
 ]){
  for(const input of values){
   const parts=wire.split(';');parts[field]=input;
   assert.throws(()=>parsePose(parts.join(';'),now),String(input));
  }
 }
});

test('bounds are inclusive and a checked preview can expire before confirmation',()=>{
 assert.equal(parsePose(wire,now+120000).time,now);
 assert.equal(parsePose(wire,now-5000).time,now);
 assert.throws(()=>parsePose(wire,now+120001));
 assert.throws(()=>parsePose(wire,now-5001));
});

test('dance transport advances by wall time through the 140 BPM transition, pause and resume',()=>{
 for(const bpm of [60,89,120,140,141,160,200]){
  const pose={...state,bpm};
  const rate=createDanceClock()(0,1,0,1,{bpm});
  const paused=poseSeconds({...pose,playing:false},now+9000);
  assert.equal(paused,7*rate);
  assert.equal(wirePhase('dance',paused,bpm),7000);
  assert.equal(poseSeconds(pose,now-5000),paused);
  const resumed=poseSeconds(pose,now+9000);
  assert.equal(resumed,16*rate);
  assert.equal(wirePhase('dance',resumed,bpm),16000);
  assert.equal(poseSeconds({...pose,motion:'walk'},now+9000),7);
  assert.equal(poseSeconds(pose,now+9000,true),16);
 }
 assert.equal(poseSeconds({...state,phaseMs:3599000},now+2000),1);
});

test('the model fingerprint is the first 16 lowercase hex SHA-256 digits of the blob only',async()=>{
 const id=await modelId(new Blob(['abc']));
 assert.equal(id,'ba7816bf8f01cfea');
 assert.equal(id,await modelId(new File(['abc'],'private-name.vrm')));
 assert.notEqual(id,await modelId(new Blob(['abd'])));
});
