import type {VRMHumanBoneName} from '@pixiv/three-vrm';
import type {Angles,BodyPose,LegLengths} from './avatarPose';

export const gestureDurations={crawl:4800,point:2600,press:1450,think:3200,celebrate:2500,shrug:1900,stretch:3500};
export type Gesture=keyof typeof gestureDurations;
export const contactTime=.74;
export const crawlPeriod=1.36;
export type Facing=-1|1;
export type Proportions={
 hipHeight:number;pelvisOffset:number;spineOffset:number;torso:number;
 upperArm:number;forearm:number;shoulderHeight:number;shoulderWidth?:number;reach:number;
};
const defaults:Proportions={hipHeight:.82,pelvisOffset:.04,spineOffset:.08,torso:.32,upperArm:.24,forearm:.23,shoulderHeight:1.26,reach:.59};
const halfPi=Math.PI/2;
const clip=(x:number,lo:number,hi:number)=>Math.max(lo,Math.min(x,hi));
const smooth=(x:number)=>{const a=clip(x,0,1);return a*a*(3-2*a)};
const acos=(n:number)=>Math.acos(clip(n,-1,1));
const sides=['left','right'] as const;
const signOf=(side:typeof sides[number])=>side==='left'?1:-1;
const fingers=['Middle','Ring','Little'] as const;
export type Details=Partial<Record<VRMHumanBoneName,Angles>>;
export const detailBones:VRMHumanBoneName[]=['hips','neck'];
for(const side of sides){
 detailBones.push(side+'Shoulder' as VRMHumanBoneName,side+'Hand' as VRMHumanBoneName);
 for(const finger of fingers)for(const link of ['Proximal','Intermediate','Distal'])
  detailBones.push(side+finger+link as VRMHumanBoneName);
}

// One leading hand and the diagonally opposite knee advance together. The stance
// knee determines pelvis height, while the other knee lifts by abducting the thigh.
function crawl(pose:BodyPose,t:number,power:number,leg:LegLengths,rig:Proportions,facing:Facing){
 const {root,joints:j}=pose;
 const detail:Details={};pose.detail=detail;
 const phase=t*2*Math.PI/crawlPeriod,span=.31*leg.thigh*clip(power,.72,1.05);
 const stride=span*Math.cos(phase),sweep=Math.sin(phase);
 const down=Math.sqrt(leg.thigh**2-stride**2);
 const pelvis=.61;
 const hipY=down+.056;
 const upper=rig.upperArm,lower=rig.forearm;
 const shoulderTarget=.055+(upper+lower)*.89;
 const spineY=hipY+(rig.pelvisOffset+rig.spineOffset)*Math.cos(pelvis);
 const torso=clip(acos((shoulderTarget-spineY)/rig.torso),1.12,1.98);
 const shoulderY=spineY+rig.torso*Math.cos(torso);
 root.y=hipY-rig.hipHeight-rig.pelvisOffset*(1-Math.cos(pelvis));
 root.x=-facing*.065;root.z=0;root.yaw=facing*1.28;root.roll=0;
 detail.hips=[pelvis,0,0];
 j.spine=[torso-pelvis,0,0];
 detail.neck=[-.41,0,0];
 j.head=[-.67+.035*Math.sin(phase*2),-.17*facing,0];
 for(const side of sides){
  const sign=signOf(side),swing=Math.max(0,-sign*sweep)**2;
  const roll=sign*.39*swing;
  const thigh=-Math.asin(sign*stride/(leg.thigh*Math.cos(roll)));
  j[side==='left'?'leftUpperLeg':'rightUpperLeg']=[thigh-pelvis,0,roll];
  j[side==='left'?'leftLowerLeg':'rightLowerLeg']=[halfPi+.07-thigh,0,0];
  j[side==='left'?'leftFoot':'rightFoot']=[.91,0,0];

  // Solve the shoulder and elbow in the sagittal plane, then flatten the hand.
  const forward=-sign*stride+.03;
  const vertical=shoulderY-.055-.071*Math.max(0,sign*sweep)**2;
  const distance=clip(Math.hypot(vertical,forward),Math.abs(upper-lower)+.0001,upper+lower);
  const pitch=-Math.atan2(forward,vertical)+acos((upper**2+distance**2-lower**2)/(2*upper*distance));
  const bend=acos((distance**2-upper**2-lower**2)/(2*upper*lower));
  j[side==='left'?'leftUpperArm':'rightUpperArm']=[pitch-torso,0,-sign*halfPi];
  j[side==='left'?'leftLowerArm':'rightLowerArm']=[0,-sign*bend,0];
  detail[side==='left'?'leftHand':'rightHand']=[0,-sign*clip(halfPi+pitch-bend,.5,1.5),0];
 }
}

export function reachWeight(press:boolean,t:number){
 const rise=smooth((t-.05)/.55);
 return press?rise*(1-smooth((t-.84)/.45)):rise;
}

function aim(pose:BodyPose,t:number,press:boolean,rig:Proportions,facing:Facing){
 const {root,joints:j}=pose;
 const detail:Details={};pose.detail=detail;
 const reach=reachWeight(press,t),side=facing===1?'left':'right';
 const accent=press?smooth((t-.54)/.2)*(1-smooth((t-.82)/.19)):1;
 const turn=.47*reach*facing;
 const drop=Math.asin(clip((rig.shoulderHeight-.99)/rig.reach,.08,.82));
 root.yaw=turn;root.x=facing*(.045*reach+.045*accent*reach);
 root.y=-.018*reach;root.z=0;root.roll=0;
 j.spine=[.075*reach,0,-.045*facing*reach];
 j.head=[.095*reach,.58*reach*facing,0];
 const bend=.8*(1-accent)*reach+.055;
 const raise=1.23+(drop-1.23)*reach;
 j[side==='left'?'leftUpperArm':'rightUpperArm']=[0,-turn+.44*facing*bend,-facing*raise];
 j[side==='left'?'leftLowerArm':'rightLowerArm']=[0,-facing*bend,0];
 detail[side==='left'?'leftHand':'rightHand']=[0,facing*.42*bend,-facing*(.028+.09*(1-accent))*reach];
 for(const finger of fingers){
  for(const [link,amount] of [['Proximal',1.18],['Intermediate',1.32],['Distal',.81]] as const)
   detail[side+finger+link as VRMHumanBoneName]=[0,0,-facing*reach*amount];
 }
 for(const sign of [-1,1]){
  const lead=facing===sign;
  const foot=lead?smooth(t/.41)*(1-smooth((t-.88)/.48)):0;
  const bend=(.27*reach+.32*Math.sin(Math.PI*foot));
  j[sign===1?'leftUpperLeg':'rightUpperLeg']=[-bend/2,0,sign*(lead?.1*foot:.035*reach)];
  j[sign===1?'leftLowerLeg':'rightLowerLeg']=[bend,0,0];
  j[sign===1?'leftFoot':'rightFoot']=[-bend/2,0,0];
 }
}

export function gesturePose(pose:BodyPose,kind:Gesture,t:number,power:number,leg:LegLengths,rig=defaults,facing:Facing=1){
 if(kind==='crawl')return crawl(pose,t,power,leg,rig,facing);
 if(kind==='point'||kind==='press')return aim(pose,t,kind==='press',rig,facing);
 const {root,joints:j}=pose;
 const detail:Details={};pose.detail=detail;
 const wave=Math.sin(t*3),lift=Math.sin(t*6.2),amount=clip(power,.55,1.1);
 if(kind==='think'){
  root.yaw=-.27;
  j.spine=[.085,-.075,.035];
  j.head=[.12+.05*wave,.22,-.12];
  j.rightUpperArm=[-.49,0,1.63];
  j.rightLowerArm=[0,2.59,.48];
  detail.rightHand=[0,.08,-.05];
  for(const finger of fingers){
   detail['right'+finger+'Proximal' as VRMHumanBoneName]=[0,0,.81];
   detail['right'+finger+'Intermediate' as VRMHumanBoneName]=[0,0,1.04];
  }
  j.leftUpperArm=[-.68,0,-1.54];
  j.leftLowerArm=[0,-1.74,-1.37];
 }else if(kind==='celebrate'){
  const spring=(.5-.5*Math.cos(t*7.3))*amount;
  root.y=.085*spring;
  j.head=[-.16*spring,.08*wave,-.07*wave];
  j.spine=[-.065*spring,0,.065*wave];
  j.leftUpperArm=[-.12,0,.86+.22*lift];
  j.rightUpperArm=[-.12,0,-.86+.22*lift];
  j.leftLowerArm=[0,-.22,.53-.2*lift];
  j.rightLowerArm=[0,.22,-.53-.2*lift];
 }else if(kind==='shrug'){
  const accent=.65+.35*lift;
  j.head=[-.055,.02,.22*accent];
  j.spine=[.02,0,-.06*accent];
  detail.leftShoulder=[0,0,.25*accent];
  detail.rightShoulder=[0,0,-.25*accent];
  j.leftUpperArm=[.16,0,-1.01];
  j.rightUpperArm=[.16,0,1.01];
  j.leftLowerArm=[0,-.54,1.48+.2*accent];
  j.rightLowerArm=[0,.54,-1.48-.2*accent];
  detail.leftHand=[1.05,0,-.43];detail.rightHand=[-1.05,0,.43];
 }else if(kind==='stretch'){
  const sway=.20*Math.sin(t*1.85)*amount;
  j.spine=[-.075,0,sway];
  j.head=[-.12,0,-.32*sway];
  // Aim the palms just outside the midline, accounting for long forearms and fingers.
  const elevation=1.34;
  const elbowX=(rig.shoulderWidth??.28)/2+rig.upperArm*Math.cos(elevation);
  const reach=Math.max(rig.forearm,rig.reach-rig.upperArm);
  const clearance=Math.max(.052,rig.forearm*.24);
  const bend=clip(acos((clearance-elbowX)/reach)-elevation,0,.94);
  j.leftUpperArm=[0,0,elevation];j.rightUpperArm=[0,0,-elevation];
  j.leftLowerArm=[0,-.08,bend];j.rightLowerArm=[0,.08,-bend];
  detail.leftHand=[0,-.16,-.05];detail.rightHand=[0,.16,.05];
 }
}
