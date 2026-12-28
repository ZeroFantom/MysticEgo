import assert from 'node:assert/strict';
import test from 'node:test';
import {createDanceClock,createVisibleDanceTimer,danceStyle} from '../packages/ui/src/avatar/danceClock.ts';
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
test('visible dance keeps manual tempo through slow frames, pause, hidden tabs and seeks',()=>{
 const page=Object.assign(new EventTarget(),{hidden:false});
 const timer=createVisibleDanceTimer(page);
 const tick=createDanceClock();
 let phase=4;
 const frame=(now,playing=true,restart=false)=>{
  phase=tick(phase,timer.delta(now,playing,restart),now,1,{bpm:160});
 };
 frame(1000);
 for(let i=1;i<=12;i++)frame(1000+i*83.5);
 // 1.002 real seconds at 160 BPM in half time, even at ~12 frames/s.
 assert.ok(Math.abs(phase-4.668)<1e-10);
 const held=phase;
 frame(2100,false);
 frame(8000);
 assert.equal(phase,held);
 page.hidden=true;page.dispatchEvent(new Event('visibilitychange'));
 frame(9000);
 page.hidden=false;page.dispatchEvent(new Event('visibilitychange'));
 frame(18000);
 assert.equal(phase,held);
 // Some views suspend rAF completely while hidden.
 page.hidden=true;page.dispatchEvent(new Event('visibilitychange'));
 page.hidden=false;page.dispatchEvent(new Event('visibilitychange'));
 frame(34000);
 assert.equal(phase,held);
 frame(34150);
 assert.ok(Math.abs(phase-held-.1)<1e-10);
 phase=6;frame(35000,true,true);
 assert.equal(phase,6);
 for(let i=1;i<=60;i++)frame(35000+i*1000/60);
 assert.ok(Math.abs(phase-6-2/3)<1e-10);
 timer.dispose();
});
