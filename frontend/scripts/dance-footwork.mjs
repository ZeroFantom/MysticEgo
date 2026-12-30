// Forward kinematics on a symmetric straight rest rig. Use the same XYZ
// convention as AvatarStage, independently of the procedural leg solver.
import {Euler,Quaternion,Vector3} from 'three';
import {pathToFileURL} from 'node:url';
import {samplePose} from '../packages/ui/src/avatar/avatarPose.ts';

export const symmetricLeg={thigh:.355,shin:.355,hipWidth:.23};
const rotation=([x,y,z],axis)=>new Quaternion().setFromEuler(new Euler(x*axis,y,z*axis));
export function ankle({root,joints},leg,side,axis=1){
  const sign=side==='left'?1:-1;
  const length=leg.thigh+leg.shin;
  const pelvis=rotation([0,root.yaw,0],1);
  // A VRM 0.x rig is turned by pi before the local X/Z rotations are flipped.
  const facing=rotation([0,axis===1?0:Math.PI,0],1);
  const position=new Vector3(sign*(leg.hipWidth??.32*length)/2,0,0).applyQuaternion(pelvis);
  position.add(new Vector3(root.x,length+root.y,root.z));
  const q=pelvis.multiply(facing);
  for(const [joint,size] of [['UpperLeg',leg.thigh],['LowerLeg',leg.shin]]){
    q.multiply(rotation(joints[side+joint],axis));
    position.add(new Vector3(0,-size,0).applyQuaternion(q));
  }
  q.multiply(rotation(joints[side+'Foot'],axis));
  return {position,soleAngle:q.angleTo(facing)};
}

// BPM is a synthetic external clock. The faster input uses half time.
export function measure(pose,bpm,strength=.5,leg=symmetricLeg,axis=1){
  const rate=(bpm>140?bpm/2:bpm)/120;
  const length=leg.thigh+leg.shin;
  const peaks=Array.from({length:6},()=>[0,0]);
  const support=[null,null];
  let maxDrift=0,maxFloorError=0,minSeparation=Infinity,maxTilt=0,maxPhaseError=0;
  const swings=new Map();
  let minTransfer=Infinity,maxOpening=0;
  for(let frame=0;frame<24*120/rate;frame++){
    const seconds=frame/120*rate;
    const phrase=Math.floor(seconds/4);
    const p=pose({motion:'dance',seconds,strength,beat:0,leg});
    const feet=['left','right'].map(side=>ankle(p,leg,side,axis));
    const separation=feet[0].position.x-feet[1].position.x;
    minSeparation=Math.min(minSeparation,separation);
    maxOpening=Math.max(maxOpening,separation-leg.hipWidth);
    maxFloorError=Math.max(maxFloorError,Math.abs(Math.min(...feet.map(f=>f.position.y))));
    const stride=[.5,1,1,.5,1,1][phrase];
    const swing=(seconds%4)/stride;
    const lifted=Math.floor(swing)%2===0?1:0;
    for(const [i,{position,soleAngle}] of feet.entries()){
      peaks[phrase][i]=Math.max(peaks[phrase][i],position.y/length);
      if(i===lifted){
        support[i]=null;
        const id=phrase*8+Math.floor(swing);
        if(!swings.has(id)||position.y>swings.get(id).height){
          const error=Math.abs(swing%1-.5)*stride/rate;
          swings.set(id,{height:position.y,error});
        }
        if(Math.abs(swing%1-.5)*stride/rate<=1/240+1e-8){
          minTransfer=Math.min(minTransfer,(i===1?1:-1)*p.root.x/length);
        }
      }else{
        support[i]??=position;
        maxDrift=Math.max(maxDrift,position.distanceTo(support[i]));
        maxTilt=Math.max(maxTilt,soleAngle);
      }
    }
  }
  for(const {error} of swings.values())maxPhaseError=Math.max(maxPhaseError,error);
  return {bpm,peaks,maxDrift,maxFloorError,minSeparation,maxOpening,maxTilt,minTransfer,maxPhaseError};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const pose=process.argv[2]?(await import(pathToFileURL(process.argv[2]))).samplePose:samplePose;
  for(const bpm of [70,105,145]){
    const m=measure(pose,bpm);
    const tenth=value=>Number(value.toFixed(1));
    console.log(JSON.stringify({bpm,peakPercentLeftRight:m.peaks.map(pair=>pair.map(v=>tenth(v*100))),
      supportDriftMm:tenth(m.maxDrift*1000),floorErrorMm:tenth(m.maxFloorError*1000),
      openingMm:tenth(m.maxOpening*1000),peakPhaseErrorMs:tenth(m.maxPhaseError*1000)}));
  }
}
