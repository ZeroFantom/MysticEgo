import test from 'node:test';
import {ankle,measure,symmetricLeg} from './dance-footwork.mjs';
import assert from 'node:assert/strict';
import {defaultLeg, samplePose, seatOffset, transitionWeight} from '../packages/ui/src/avatar/avatarPose.ts';

const sample = (motion, seconds, options={}) => samplePose({motion,seconds,strength:1,beat:0,...options});
const near = (a,b) => assert.ok(Math.abs(a-b)<.00001,`${a} vs ${b}`);

test('walk plants one foot and lifts the other for both short and long shins',()=>{
 for (const leg of [defaultLeg,{thigh:.41,shin:.27},{thigh:.28,shin:.39}]) {
  const {thigh,shin}=leg;
  for (let frame=0;frame<100;frame++) {
   const {joints,root}=sample('walk',1.08*frame/100,{leg});
   for (const side of ['left','right']) {
    const hip=joints[side+'UpperLeg'][0],knee=joints[side+'LowerLeg'][0];
    const clearance=thigh+shin+root.y-thigh*Math.cos(hip)-shin*Math.cos(hip+knee);
    assert.ok(knee>=0 && knee<1.6);
    assert.ok(clearance>-.00001);
    if ((side==='left')===(frame<50)) near(clearance,0);
    else if (frame%50===25) assert.ok(clearance>.09);
   }
  }
 }
 const a=sample('walk',0).joints,b=sample('walk',.54).joints;
 near(a.leftUpperLeg[0],b.rightUpperLeg[0]);
 assert.ok(a.leftUpperArm[0]>a.rightUpperArm[0] && a.leftUpperLeg[0]<a.rightUpperLeg[0]);
});

test('dance responds to the same beat at fixed phase, alternates sides and bounds audio input',()=>{
 const loud=sample('dance',.25,{beat:1}),quiet=sample('dance',.25);
 assert.ok(loud.root.y<quiet.root.y);
 assert.ok(loud.joints.leftLowerLeg[0]>quiet.joints.leftLowerLeg[0]);
 assert.ok(loud.joints.leftUpperArm[2]>quiet.joints.leftUpperArm[2]);
 near(loud.root.x,-sample('dance',.75).root.x);
 assert.deepEqual(loud,sample('dance',.25,{beat:9}));
 assert.deepEqual(quiet,sample('dance',.25,{beat:NaN}));
});

test('a bump recoils once with bent knees, catches balance and settles',()=>{
 const hit=sample('bump',.22);
 assert.ok(hit.root.z<-.06 && hit.joints.spine[0]<-.13);
 assert.ok(hit.joints.leftLowerLeg[0]>.25);
 assert.ok(sample('bump',.46).joints.spine[0]>0);
 assert.deepEqual(sample('bump',.8),sample('idle',.8));
});

test('perch uses the fitted hip height, feet swing independently and sitting is steady',()=>{
 for(const hip of [.67,.84,.96]){
  const pose=sample('perch',.4,{seat:seatOffset(hip)});
  near(pose.root.y+hip,.62);
  assert.ok(pose.joints.leftUpperLeg[0]<-1.3);
  near(pose.joints.leftLowerLeg[0]+pose.joints.rightLowerLeg[0],2.96);
  assert.ok(pose.joints.leftLowerLeg[0]-pose.joints.rightLowerLeg[0]>.4);
 }
 near(sample('sit',0).joints.leftLowerLeg[0],sample('sit',.5).joints.leftLowerLeg[0]);
});

test('reduced motion is static with lowered arms, including when a gesture is requested',()=>{
 for(const motion of ['idle','walk','dance','perch','sit','bump','lean','listen','wave','nod','talk']){
  const a=sample(motion,0,{strength:0}),b=sample(motion,.23,{strength:0,beat:1});
  assert.deepEqual(a,b);
  assert.ok(a.joints.leftUpperArm[2]<-1 && a.joints.rightUpperArm[2]>1);
 }
});

test('transitions have smooth endpoints and collisions respond faster than sitting',()=>{
 for(const motion of ['perch','walk','bump']){
  near(transitionWeight(0,motion),0);
  near(transitionWeight(.00001,motion),0);
  near(transitionWeight(.5,motion),1);
 }
 assert.ok(transitionWeight(.08,'bump')>.9);
 assert.ok(transitionWeight(.08,'perch')<.15);
});

test('six choreographies change arms, legs and torso at identical tempo and audio input',()=>{
 const snapshots=Array.from({length:6},(_,i)=>sample('dance',4*i+.25,{beat:.5}));
 const unique=key=>new Set(snapshots.map(p=>JSON.stringify(p.joints[key].map(v=>Math.round(v*100))))).size;
 assert.equal(unique('leftUpperArm'),6);
 assert.ok(unique('leftLowerLeg')>=3);
 assert.ok(unique('spine')>=3);
 assert.ok(snapshots[3].joints.rightLowerLeg[0] > 1.25);
 assert.notDeepEqual(snapshots[0],sample('dance',24.25,{beat:.5}));
});

test('dance phrases blend without snaps and never fold the legs through the floor',()=>{
 for(const strength of [.5,1,1.3]){
  let last;
  for(let i=0;i<72*60;i++){
   const {root,joints}=sample('dance',i/60,{strength});
   if(last)for(const name of Object.keys(joints)){
    for(let n=0;n<3;n++)assert.ok(Math.abs(last[name][n]-joints[name][n])<.26,name+' at '+i);
   }
   for(const side of ['left','right']){
    const knee=joints[side+'LowerLeg'][0];
    const clearance=ankle({joints,root},defaultLeg,side).position.y;
    assert.ok(knee>=0 && knee<1.85);
    assert.ok(clearance>-.002 && clearance<.24);
   }
   last=joints;
  }
 }
});

test('calm dance visibly lifts both ankles and transfers weight on a synthetic beat grid',()=>{
 for(const bpm of [70,105,145])for(const axis of [1,-1]){
  const m=measure(samplePose,bpm,.5,symmetricLeg,axis);
  for(const pair of m.peaks)for(const lift of pair)assert.ok(lift>.065 && lift<.15);
  assert.ok(m.minTransfer>.06,'pelvis shifts toward the supporting leg');
  assert.ok(m.maxPhaseError<=1/240+1e-8,'peak within half a sample of mid-swing');
  assert.ok(m.maxOpening>.09 && m.minSeparation>=symmetricLeg.hipWidth-1e-6);
  assert.ok(m.maxDrift<1e-6 && m.maxTilt<1e-6 && m.maxFloorError<1e-6);
 }
});

test('support remains planted at high intensity on short and long symmetric rigs',()=>{
 for(const leg of [{thigh:.35*.65,shin:.34*.65,hipWidth:.23},{thigh:.41,shin:.27,hipWidth:.19}]){
  const m=measure(samplePose,105,1.3,leg);
  assert.ok(m.maxDrift<1e-6 && m.maxTilt<1e-6 && m.maxFloorError<1e-6);
  assert.ok(m.minSeparation>=leg.hipWidth-1e-6);
  assert.ok(m.peaks.every(pair=>pair.every(lift=>lift>.15 && lift<.32)));
 }
});

test('crawl plants a knee and the opposite hand using fitted limb lengths and a sideways body',()=>{
 for(const rig of [
  {hipHeight:.82,pelvisOffset:.04,spineOffset:.08,torso:.32,upperArm:.24,forearm:.23,shoulderHeight:1.26,reach:.59},
  {hipHeight:.75,pelvisOffset:.05,spineOffset:.12,torso:.30,upperArm:.22,forearm:.21,shoulderHeight:1.22,reach:.55}
 ]){
  for(let i=0;i<60;i++){
   const seconds=1.36*i/60;
   const {root,joints:j,detail}=sample('crawl',seconds,{rig});
   const pelvis=detail.hips[0],torso=pelvis+j.spine[0];
   assert.ok(root.yaw>1.1&&root.y<-.31);
   assert.ok(torso>1&&torso<2);
   const hipY=rig.hipHeight+root.y+rig.pelvisOffset*(1-Math.cos(pelvis));
   const shoulderY=hipY+(rig.pelvisOffset+rig.spineOffset)*Math.cos(pelvis)+rig.torso*Math.cos(torso);
   for(const side of ['left','right']){
    const sign=side==='left'?1:-1;
    const thigh=j[side+'UpperLeg'];
    const kneeY=hipY-defaultLeg.thigh*Math.cos(pelvis+thigh[0])*Math.cos(thigh[2]);
    const pitch=torso+j[side+'UpperArm'][0];
    const wristY=shoulderY-rig.upperArm*Math.cos(pitch)-rig.forearm*Math.cos(pitch+sign*j[side+'LowerArm'][1]);
    assert.ok(kneeY>=.056-1e-6&&wristY>=.055-1e-6);
    if((i<=30)===(sign===1))near(kneeY,.056);
    else near(wristY,.055);
    if(i===15&&sign===1)assert.ok(wristY>.12);
    if(i===45&&sign===1)assert.ok(kneeY>.08);
   }
   const reverse=sample('crawl',seconds,{rig,facing:-1});
   near(root.yaw,-reverse.root.yaw);near(root.x,-reverse.root.x);
  }
 }
});

test('press reaches once and withdraws, point holds, each side curls only its remaining fingers',()=>{
 for(const facing of [-1,1]){
  const side=facing===1?'left':'right';
  const contact=sample('press',.74,{facing}),aim=sample('point',.74,{facing});
  assert.deepEqual(contact,aim);
  assert.ok(Math.abs(contact.detail[side+'MiddleProximal'][2])>1);
  assert.equal(contact.detail[side+'IndexProximal'],undefined);
  near(sample('press',1.45,{facing}).root.x,0);
  near(sample('press',3,{facing}).root.x,0);
  near(sample('point',2,{facing}).root.x,aim.root.x);
 }
});

test('gesture poses stay finite, distinguishable and static when animation is disabled',()=>{
 const gestures=['crawl','point','press','think','celebrate','shrug','stretch'];
 const arms=new Set();
 for(const motion of gestures){
  const pose=sample(motion,.4);
  arms.add(JSON.stringify([pose.joints.leftUpperArm,pose.joints.rightUpperArm]));
  assert.ok(Object.values(pose.joints).flat().every(Number.isFinite));
  assert.deepEqual(sample(motion,0,{strength:0}),sample('idle',0,{strength:0}));
  assert.deepEqual(sample(motion,1,{strength:0}),sample('idle',0,{strength:0}));
 }
 assert.equal(arms.size,gestures.length);
});

test('stretch keeps the fingers on their own side even with long arms and narrow shoulders',()=>{
 for(const shoulderWidth of [.15,.26,.4])for(const forearm of [.17,.23,.34]){
  const rig={upperArm:.24,forearm,reach:.24+forearm*1.6,shoulderWidth};
  const {joints,detail}=sample('stretch',.75,{rig});
  for(const side of ['left','right']){
   const arm=joints[side+'UpperArm'][2],elbow=arm+joints[side+'LowerArm'][2];
   const palm=elbow+detail[side+'Hand'][2];
   const fingerX=shoulderWidth/2+rig.upperArm*Math.cos(arm)+forearm*Math.cos(elbow)+forearm*.6*Math.cos(palm);
   assert.ok(fingerX>.05);
  }
 }
});
