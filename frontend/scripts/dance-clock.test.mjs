import assert from 'node:assert/strict';
import test from 'node:test';
import {createDanceClock,danceStyle} from '../packages/ui/src/avatar/danceClock.ts';
import {samplePose} from '../packages/ui/src/avatar/avatarPose.ts';
for(const bpm of [70,105,145])test('lock a drifting clock to '+bpm+' BPM without time jumps',()=>{
 const danceTick=createDanceClock();
 const period=60000/bpm;
 let t=.12;
 for(let i=1;i<=360;i++){
  const now=i*1000/60;
  const rhythm={bpm,confidence:.85,energy:.65,lastBeatMs:Math.floor(now/period)*period};
  const next=danceTick(t,1/60,now,1,{rhythm});
  assert.ok(next>t&&next-t<.03);
  t=next;
 }
 assert.ok(Math.abs(t-6*bpm/(bpm>140?240:120))<.001);
});
test('unknown tempo preserves configured speed, manual rate takes priority',()=>{
 const danceTick=createDanceClock();
 const rhythm={bpm:105,confidence:1,energy:.8,lastBeatMs:100};
 assert.equal(danceTick(0,.01,2200,1.25,{rhythm}),.0125);
 assert.equal(danceTick(0,.01,100,1,{rhythm,bpm:60}),.005);
 assert.equal(danceTick(0,.01,100,1,{rhythm:{...rhythm,confidence:.1}}),.01);
 assert.equal(danceStyle({rhythm}),'lively');
 assert.equal(danceStyle({rhythm:{...rhythm,energy:.2}}),'calm');
 assert.equal(danceStyle({style:'calm',rhythm}),'calm');
 const pose=style=>samplePose({motion:'dance',seconds:.3,strength:.5,beat:0,style});
 assert.notDeepEqual(pose('calm').joints.leftUpperLeg,pose('lively').joints.leftUpperLeg);
 assert.notDeepEqual(pose('calm').joints.rightUpperArm,pose('lively').joints.rightUpperArm);
});
test('small tempo fluctuations do not halve and double the step',()=>{
 const tick=createDanceClock();
 const step=bpm=>tick(0,.01,100,1,{rhythm:{bpm,confidence:1,energy:.5,lastBeatMs:90}});
 assert.ok(step(145)<.008);
 assert.ok(step(139)<.008);
 assert.ok(step(137)>.009);
 assert.ok(step(141)>.009);
});
