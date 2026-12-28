import {useEffect,useRef,useState} from 'react';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {OBJLoader} from 'three/addons/loaders/OBJLoader.js';
import {VRMLoaderPlugin, VRMUtils, type VRM,type VRMHumanBoneName} from '@pixiv/three-vrm';
import {contactTime,detailBones,gestureDurations,reachWeight,type Facing,type Gesture,type Proportions} from './avatarGestures';
import {avatarFace,avatarPointer} from './avatarInteraction';
import type {FaceMotion} from './faceTracking';
import {avatarClip,type ClipAsset} from './AvatarClips';
import type {AvatarAppearance} from './PersonalAvatar';
import {avatarResourceUrl} from './avatarResourceUrl';
import {danceStyle,createDanceClock,createVisibleDanceTimer,type DancePace,type DanceStyle} from './danceClock';
import {defaultLeg,samplePose,seatOffset,transitionWeight,type PoseBone} from './avatarPose';

export type AvatarMood='neutral'|'happy'|'sad'|'angry'|'surprised';
export type AvatarMotion='idle'|'wave'|'nod'|'dance'|'talk'|'sit'|'walk'|'lean'|'perch'|'bump'|'listen'|Gesture;
export type Viseme='aa'|'ih'|'ou'|'ee'|'oh';
export function AvatarStage({url,mime,motion='idle',mood='neutral',speech=0,viseme='aa',beat=0,pace,visibleDanceTime=false,gaze,animations,intensity=1,appearance,play=0,paused=false,initialPhase=0,onPlayback,onReady,onRigBound,onInteract,facing=1,onFingertip}:
  {url?:string;mime?:string;motion?:AvatarMotion;mood?:AvatarMood;speech?:number;viseme?:Viseme;beat?:number;pace?:DancePace;visibleDanceTime?:boolean;gaze?:FaceMotion;
    facing?:Facing;onFingertip?:(x:number,y:number,contact:boolean)=>void;
    animations?:Partial<Record<AvatarMotion,ClipAsset>>;intensity?:number;appearance?:AvatarAppearance;play?:number;paused?:boolean;initialPhase?:number;onPlayback?:(motion:AvatarMotion,seconds:number)=>void;onReady?:()=>void;onRigBound?:(tracks:number)=>void;onInteract?:()=>void}){
 const mount=useRef<HTMLDivElement>(null);
 const [notice,setNotice]=useState('');
 const [phase,setPhase]=useState('waiting');
 const [imported,setImported]=useState(false);
 const state=useRef({motion,mood,speech,viseme,beat,pace,gaze,intensity,appearance,play,paused,initialPhase,onPlayback,onReady,onRigBound,onInteract,facing,onFingertip});
 useEffect(()=>{state.current={motion,mood,speech,viseme,beat,pace,gaze,intensity,appearance,play,paused,initialPhase,onPlayback,onReady,onRigBound,onInteract,facing,onFingertip}},[motion,mood,speech,viseme,beat,pace,gaze,intensity,appearance,play,paused,initialPhase,onPlayback,onReady,onRigBound,onInteract,facing,onFingertip]);
 useEffect(()=>{
  const host=mount.current;if(!host)return;
  setNotice('');
  setPhase(url?'loading':'waiting');
  setImported(false);
  if(!url)return;
  const scene=new THREE.Scene();scene.background=null;
  const camera=new THREE.PerspectiveCamera(35,1,.01,100);
  let renderer:THREE.WebGLRenderer;
  try{renderer=new THREE.WebGLRenderer({alpha:true,antialias:true,powerPreference:'low-power'})}
  catch{state.current.onRigBound?.(0);setPhase('error');setNotice('В этом окне недоступен WebGL.');return}
  renderer.setPixelRatio(Math.min(2,window.devicePixelRatio||1));renderer.outputColorSpace=THREE.SRGBColorSpace;
  host.append(renderer.domElement);
  const light=new THREE.HemisphereLight(0xffffff,0x6677ab,2.2);scene.add(light);
  const directional=new THREE.DirectionalLight(0xffffff,2);directional.position.set(2,4,4);scene.add(directional);
  let subject:THREE.Object3D|undefined,vrm:VRM|undefined,dead=false;
  const pivot=new THREE.Group();scene.add(pivot);
  let mixer:THREE.AnimationMixer|undefined,currentClip:THREE.AnimationAction|undefined;
  const clips=new Map<AvatarMotion,THREE.AnimationAction>();
  const trackedBones=new WeakMap<THREE.AnimationAction,Set<string>>();
  const reducedMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
  const bones=new Map<VRMHumanBoneName,{node:THREE.Object3D,rest:THREE.Quaternion,from:THREE.Quaternion}>();
  const movement=new THREE.Quaternion(),pose=new THREE.Euler();
  const previousPosition=new THREE.Vector3(),previousRotation=new THREE.Quaternion();
  let axis=1,leg=defaultLeg,seat=-.2,elapsed=0,beatLevel=0;
  let lastReduced=reducedMotion.matches;
  let rig:Proportions|undefined,contacted=false,startedAt=0;
  const tip=new THREE.Vector3(),base=new THREE.Vector3(),target=new THREE.Vector3();
  function fingertip(model:VRM,side:Facing){
   const bone=(part:'IndexDistal'|'IndexIntermediate'|'Hand'|'LowerArm')=>
    model.humanoid.getNormalizedBoneNode(((side===1?'left':'right')+part) as VRMHumanBoneName);
   const distal=bone('IndexDistal'),middle=bone('IndexIntermediate');
   const complete=distal&&middle;
   const end=complete?distal:bone('Hand'),start=complete?middle:bone('LowerArm');
   if(!end||!start)return false;
   end.getWorldPosition(tip);start.getWorldPosition(base);
   tip.addScaledVector(base.subVectors(tip,base),complete?.85:.22);
   return tip.toArray().every(Number.isFinite);
  }
  let face:ReturnType<typeof avatarFace>|undefined;
  const releasePointer=avatarPointer(renderer.domElement,camera,()=>subject,()=>state.current.onInteract);
  function loadBones(model:VRM){
   if(model.expressionManager)face=avatarFace(model.expressionManager);
   // rotateVRM0 turns the scene around Y. Its local X and Z axes are reversed.
   axis=model.meta.metaVersion==='0'?-1:1;
   const sample=samplePose({motion:'idle',seconds:0,beat:0,strength:0});
   for(const name of [...Object.keys(sample.joints) as PoseBone[],...detailBones]){
    const node=model.humanoid.getNormalizedBoneNode(name);
    if(node)bones.set(name,{node,rest:node.quaternion.clone(),from:node.quaternion.clone()});
   }
   const point=(name:VRMHumanBoneName)=>model.humanoid.getNormalizedBoneNode(name)?.getWorldPosition(new THREE.Vector3());
   const hips=point('hips'),hip=point('leftUpperLeg'),knee=point('leftLowerLeg'),ankle=point('leftFoot');
   if(hips)seat=seatOffset(hips.y);
   const spine=point('spine'),shoulder=point('leftUpperArm'),elbow=point('leftLowerArm'),wrist=point('leftHand');
   if(hips&&hip&&spine&&shoulder&&elbow&&wrist){
    const upperArm=shoulder.distanceTo(elbow),forearm=elbow.distanceTo(wrist);
    const torso=shoulder.y-spine.y;
    const opposite=point('rightUpperArm');
    const shoulderWidth=opposite?shoulder.distanceTo(opposite):undefined;
    const handLength=fingertip(model,1)?Math.min(forearm,tip.distanceTo(wrist)):forearm*.52;
    if(upperArm>.04&&forearm>.04&&torso>.04)rig={
     hipHeight:hip.y,pelvisOffset:hips.y-hip.y,spineOffset:spine.y-hips.y,torso,
     upperArm,forearm,shoulderWidth,shoulderHeight:shoulder.y,reach:upperArm+forearm+handLength
    };
   }
   if(hip&&knee&&ankle){
    const thigh=hip.distanceTo(knee),shin=knee.distanceTo(ankle);
    const rightHip=point('rightUpperLeg');
    const hipWidth=rightHip?hip.distanceTo(rightHip):undefined;
    if(thigh>.04&&shin>.04&&thigh+shin<1.6)leg={thigh,shin,hipWidth};
   }
  }
  const resize=()=>{if(!host.isConnected)return;const w=Math.max(1,host.clientWidth),h=Math.max(1,host.clientHeight);camera.aspect=w/h;camera.updateProjectionMatrix();renderer.setSize(w,h,false)};
  const ro=new ResizeObserver(resize);ro.observe(host);resize();
  const failed=()=>{if(!dead){state.current.onRigBound?.(0);setPhase('error');setNotice('Не удалось открыть 3D-модель. Проверьте формат и содержимое файла.')}};
  const failedClip=()=>{
   if(dead)return;
   state.current.onRigBound?.(0);
   setNotice('Для одного из клипов используется встроенное движение. Проверьте кости и формат анимации.');
  };
  const loaded=(object:THREE.Object3D)=>{
   if(dead){VRMUtils.deepDispose(object);return}
   subject=object;pivot.add(object);fit(object);if(vrm)loadBones(vrm);setPhase('ready');
  };
  const manager=new THREE.LoadingManager();
  manager.setURLModifier(requested=>avatarResourceUrl(url,requested));
  if((mime||'').includes('obj')||url.toLowerCase().split('?')[0].endsWith('.obj'))new OBJLoader(manager).load(url,loaded,undefined,failed);
   else {
    const loader=new GLTFLoader(manager);loader.register(parser=>new VRMLoaderPlugin(parser));
    loader.load(url,gltf=>{
     if(dead){VRMUtils.deepDispose(gltf.scene);return}
     vrm=gltf.userData.vrm as VRM|undefined;
     if(mime==='.vrm'&&!vrm){VRMUtils.deepDispose(gltf.scene);failed();return}
     if(vrm){
      VRMUtils.rotateVRM0(vrm);
      mixer=new THREE.AnimationMixer(vrm.scene);
      const model=vrm;
      for(const [name,clip] of Object.entries(animations??{})){
       if(!clip)continue;
       void avatarClip(clip,model).then(animation=>{
        if(dead||!mixer)return;
        if(animation){
         const action=mixer.clipAction(animation);clips.set(name as AvatarMotion,action);
         const names=new Set(animation.tracks.map(track=>THREE.PropertyBinding.parseTrackName(track.name).nodeName));
         trackedBones.set(action,names);
         if(state.current.onRigBound){
          const matched=Object.values(model.humanoid.normalizedHumanBones).filter(bone=>names.has(bone.node.name));
          state.current.onRigBound(matched.length);
         }
        }
        else failedClip();
       }).catch(failedClip);
      }
     }else if(Object.keys(animations??{}).length){
      setNotice('Назначенные движения требуют модели VRM с гуманоидным скелетом.');
     }
     loaded(vrm?.scene??gltf.scene);
    },undefined,failed);
   }
  function fit(root:THREE.Object3D){
   const bounds=new THREE.Box3().setFromObject(root);
   const size=bounds.getSize(new THREE.Vector3());const center=bounds.getCenter(new THREE.Vector3());
   if(size.lengthSq()>0){const scale=1.6/Math.max(size.y,size.x*.68,.01);root.scale.multiplyScalar(scale);root.position.set(-center.x*scale,-bounds.min.y*scale,-center.z*scale)}
  }
  let frame=0,t=0,previous=performance.now(),lastPlay=-1,lastMotion:AvatarMotion|undefined;
  // Pause the choreography during speech, collisions and playback pauses.
  // Restarts should not repeatedly replay the opening step.
  const danceTick=createDanceClock();
  const danceTimer=visibleDanceTime?createVisibleDanceTimer(document):undefined;
  let danceTime=0, phrase=-1;
  let style:DanceStyle='balanced';
  let readyReported=false;
  const tick=(now=performance.now())=>{if(dead)return;const s=state.current;
   const gap=(now-previous)/1000,dt=s.paused?0:Math.max(0,Math.min(gap,.05));previous=now;
   // A transferred pose can be paused on its first frame. Keep rendering the
   // chosen phase (including after a resize), without advancing the mixer.
   if(s.paused)startedAt+=Math.max(0,gap)*1000;
   if(!subject){frame=requestAnimationFrame(tick);return;}
   // A new play ID can transfer the same motion onto an already mounted VRM.
   // Ordinary motion changes (speech, a collision) only pause the ongoing dance.
   const incoming=lastMotion===undefined||s.play!==lastPlay;
   const aiming=s.motion==='point'||s.motion==='press';
   const aligned=aiming||s.motion==='crawl';
   const procedural=Object.hasOwn(gestureDurations,s.motion);
   if(incoming||s.motion!==lastMotion){
    startedAt=now;contacted=false;
   }
   if(incoming){
    t=Number.isFinite(s.initialPhase)?THREE.MathUtils.clamp(s.initialPhase,0,3600):0;
    if(s.motion==='dance'){danceTime=t;phrase=-1}
   }else if(s.motion!==lastMotion)t=0;
   t+=dt*(s.appearance?.speed??1);
   const wallTime=Math.max(0,(now-startedAt)/1000);
   // These gestures expire on wall-clock timers, even on a slow GPU.
   if(procedural)t=wallTime*(aiming?1:s.appearance?.speed??1);
   const center=.84+(aligned?0:s.appearance?.vertical??0);
   camera.position.set(0,center,3.45*Math.max(1,.72/camera.aspect)/(aligned?1:s.appearance?.zoom??1));camera.lookAt(0,center,0);
   light.intensity=2.2*(s.appearance?.light??1);directional.intensity=2*(s.appearance?.light??1);
   const reduced=reducedMotion.matches;
   const desired=reduced||procedural?undefined:clips.get(s.motion);
   if(desired!==currentClip||s.play!==lastPlay||s.motion!==lastMotion||lastReduced!==reduced){
    elapsed=lastMotion===undefined||reduced||s.paused?Infinity:0;
    previousPosition.copy(pivot.position);
    previousRotation.copy(pivot.quaternion);
    for(const bone of bones.values())bone.from.copy(bone.node.quaternion);
    currentClip?.stop();
    lastPlay=s.play;lastMotion=s.motion;lastReduced=reduced;
    currentClip=desired;
    setImported(Boolean(currentClip));
    if(currentClip){
     currentClip.reset();
     if(s.motion==='wave'||s.motion==='bump'){currentClip.setLoop(THREE.LoopOnce,1);currentClip.clampWhenFinished=true}
     else currentClip.setLoop(THREE.LoopRepeat,Infinity);
     // Keep the last visible pose as the mixer's baseline on a clip switch.
     if(elapsed===0){
      for(const bone of bones.values())bone.node.quaternion.copy(bone.from);
      currentClip.fadeIn(s.motion==='bump'?.09:.18);
     }
     currentClip.play();
     const duration=currentClip.getClip().duration;
     if(duration>0)currentClip.time=s.motion==='wave'||s.motion==='bump'?Math.min(t,duration):t%duration;
    }
   }
   const blend=!s.paused&&Number.isFinite(elapsed)?transitionWeight(procedural?wallTime:elapsed,s.motion):1;
   elapsed+=dt;
   const bass=Number.isFinite(s.beat)?THREE.MathUtils.clamp(s.beat,0,1):0;
   beatLevel+=(bass-beatLevel)*(1-Math.exp(-dt*(bass>beatLevel?30:8)));
   // Mini transfers the real dance phase at its configured BPM, even with
   // reduced motion. Keep the visual strength at zero in that mode.
   const dancing=s.motion==='dance'&&!currentClip&&(!reduced||!!danceTimer);
   const danceDelta=danceTimer?.delta(now,dancing&&!s.paused,incoming)??dt;
   if(dancing){
    danceTime=danceTick(danceTime,danceDelta,now,s.appearance?.speed??1,s.pace);
    const next=Math.floor(danceTime/4);
    if(next!==phrase){phrase=next;style=danceStyle(s.pace)}
   }
   if(aiming&&(reduced||document.hidden||s.intensity<=0))contacted=true;
   const touch=aiming&&!contacted&&t>=contactTime&&t<(s.motion==='point'?gestureDurations.point:gestureDurations.press)/1000;
   const poseTime=touch?contactTime:dancing?danceTime:t;
   const {root,joints,detail}=samplePose({motion:s.motion,seconds:poseTime,strength:reduced?0:s.intensity,
    beat:beatLevel,style,leg,seat,rig,facing:s.facing,gaze:s.gaze?.facePresent?s.gaze:undefined});
   pivot.position.set(root.x,root.y,root.z).lerp(previousPosition,1-blend);
   pose.set(0,THREE.MathUtils.degToRad(aligned?0:s.appearance?.yaw??0)+root.yaw,root.roll);
   pivot.quaternion.setFromEuler(pose).slerp(previousRotation,1-blend);
   if(vrm){
    if(currentClip)mixer?.update(dt*(s.appearance?.speed??1));
    const controlled=currentClip&&trackedBones.get(currentClip);
    for(const [name,bone] of bones){
     if(controlled?.has(bone.node.name))continue;
     const [x,y,z]=joints[name as PoseBone]??detail?.[name]??[0,0,0];
     pose.set(x*axis,y,z*axis);
     movement.setFromEuler(pose);
     bone.node.quaternion.copy(bone.rest).multiply(movement).slerp(bone.from,1-blend);
    }
    face?.(s.mood,s.viseme,s.speech,Math.sin(t*1.7)>.985,reduced,dt);
    vrm.update(dt);
    // A long gap is a pose discontinuity. Never feed an old hair/cloth velocity
    // into the new pose after tab suspension or a stalled renderer.
    if(gap>.13)vrm.springBoneManager?.reset();
   }
   // Align the actual hand projection for the current skeleton, camera and viewport.
   // The renderer only reports a contact. It cannot issue clicks or authorize an action.
   const tracking=aiming&&!reduced&&s.intensity>0&&vrm&&fingertip(vrm,s.facing);
   if(tracking){
    camera.updateMatrixWorld();
    target.copy(tip).project(camera);
    target.set(.64*s.facing,.14,target.z).unproject(camera).sub(tip);
    const progress=reachWeight(s.motion==='press',poseTime);
    const push=s.motion==='press'?THREE.MathUtils.smoothstep(poseTime,.54,contactTime)*
      (1-THREE.MathUtils.smoothstep(poseTime,.82,1.04)):1;
    target.x-=s.facing*.095*(1-push);
    pivot.position.addScaledVector(target,progress);
    tip.addScaledVector(target,progress).project(camera);
   }
   renderer.render(scene,camera);
   if(tracking){
    if(touch)contacted=true;
    s.onFingertip?.((1+tip.x)*host.clientWidth/2,(1-tip.y)*host.clientHeight/2,touch);
   }
   if(subject){s.onPlayback?.(s.motion,poseTime);if(!readyReported){readyReported=true;s.onReady?.()}}
   frame=requestAnimationFrame(tick);
  };tick();
  return ()=>{dead=true;danceTimer?.dispose();releasePointer();vrm?.expressionManager?.resetValues();cancelAnimationFrame(frame);ro.disconnect();mixer?.stopAllAction();VRMUtils.deepDispose(pivot);renderer.dispose();renderer.domElement.remove();};
 },[url,mime,animations,visibleDanceTime]);
 return <div className="mystic-avatar-stage" data-phase={phase} data-motion-source={imported?'import':'built-in'} data-motion={motion} data-mood={mood} data-viseme={speech>0?viseme:''}
  role={onInteract?'button':undefined} tabIndex={onInteract?0:undefined}
  aria-label={onInteract?'Поприветствовать персонажа':'Трёхмерный ассистент'}
  onKeyDown={event=>{
   if(onInteract&&phase==='ready'&&!event.repeat&&(event.key==='Enter'||event.key===' ')){
    event.preventDefault();onInteract();
   }
  }}>
   <div ref={mount} className="avatar-canvas-host"/>
   {(notice||phase!=='ready')&&<span className="avatar-stage-notice" role="status">{notice||(phase==='loading'?'Загружаем 3D-модель…':'Готовим сцену…')}</span>}
  </div>;
}
