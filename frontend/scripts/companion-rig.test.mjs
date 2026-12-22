import test from 'node:test';
import assert from 'node:assert/strict';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {VRMLoaderPlugin,VRMUtils} from '@pixiv/three-vrm';
import {VRMAnimationLoaderPlugin,createVRMAnimationClip} from '@pixiv/three-vrm-animation';
import {createStarterVrm} from '../packages/ui/src/avatar/createStarterVrm.ts';
import {createMotionVrma} from '../packages/ui/src/avatar/createWaveVrma.ts';
import {checkCompanionRig,checkCompanionClip} from '../packages/ui/src/avatar/companionRig.ts';
import {readAvatarGlbJson,projectAvatarLicense} from '../packages/ui/src/avatar/avatarLicense.ts';

// The GLTF exporter uses the FileReader event API. Node provides Blob.arrayBuffer().
globalThis.FileReader ??= class {
 async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend?.()}
};

test('both Scout variants export independent joints and bind all generated VRMA clips',async()=>{
 const modelLoader=new GLTFLoader().register(parser=>new VRMLoaderPlugin(parser));
 const loader=new GLTFLoader().register(parser=>new VRMAnimationLoaderPlugin(parser));
 const templateHeights=[];
 for(const shape of ['scout','mini']){
  const file=await createStarterVrm('violet',shape);
  const json=await readAvatarGlbJson(file);
  assert.equal(checkCompanionRig(json),15);
  const rights=projectAvatarLicense(json);
  assert.equal(rights.format,'VRM 1.0');
  assert.equal(rights.commercialUsage,'personalNonProfit');
  assert.equal(rights.credit,'required');
  assert.deepEqual(rights.authors,['DarkLie:Zero']);
  const parsed=await modelLoader.parseAsync(await file.arrayBuffer(),'');
  const model=parsed.userData.vrm;
  templateHeights.push(model.humanoid.getNormalizedBoneNode('hips').position.y);
  const names=new Set(Object.values(model.humanoid.normalizedHumanBones).map(b=>b.node.name));
  for(const name of ['wave','dance','walk','bump','perch','sit','idle','listen','nod','talk','lean']){
   const motion=await loader.parseAsync(await createMotionVrma(name,1.25).arrayBuffer(),'');
   const clip=createVRMAnimationClip(motion.userData.vrmAnimations[0],model);
   assert.ok(clip.duration>0&&clip.tracks.length>0);
   for(const track of clip.tracks)assert.ok(names.has(track.name.split('.')[0]),track.name);
  }
  VRMUtils.deepDispose(parsed.scene);
 }
 assert.ok(templateHeights[1]<templateHeights[0]);
});

test('rejects a mesh without humanoid links, missing joints, duplicates and detached bones',async()=>{
 const doc=await readAvatarGlbJson(await createStarterVrm());
 const bones=doc.extensions.VRMC_vrm.humanoid.humanBones;
 assert.throws(()=>checkCompanionRig({nodes:doc.nodes}));
 const hand=bones.leftHand;
 delete bones.leftHand;
 assert.throws(()=>checkCompanionRig(doc));
 bones.leftHand=bones.rightHand;
 assert.throws(()=>checkCompanionRig(doc));
 bones.leftHand=hand;
 const arm=doc.nodes[bones.leftLowerArm.node];
 arm.children=arm.children.filter(node=>node!==hand.node);
 assert.throws(()=>checkCompanionRig(doc));
});

test('VRM 0 array mappings use the same joint hierarchy and reject cycles',async()=>{
 const doc=await readAvatarGlbJson(await createStarterVrm());
 const bones=doc.extensions.VRMC_vrm.humanoid.humanBones;
 const humanBones=Object.entries(bones).map(([bone,{node}])=>({bone,node}));
 doc.extensions={VRM:{humanoid:{humanBones}}};
 assert.equal(checkCompanionRig(doc),15);
 doc.nodes[bones.head.node].children.push(bones.hips.node);
 assert.throws(()=>checkCompanionRig(doc),/Cyclic rig/);
});

test('local VRMA requires a humanoid channel and embedded resources',async()=>{
 const clip=await readAvatarGlbJson(createMotionVrma('dance'));
 assert.doesNotThrow(()=>checkCompanionClip(clip));
 const model=await readAvatarGlbJson(await createStarterVrm());
 assert.throws(()=>checkCompanionClip(model));
 for(const uri of ['https://example.invalid/track.bin','../track.bin','blob:foreign']){
   clip.buffers[0].uri=uri;
   assert.throws(()=>checkCompanionClip(clip),/Linked resource/);
   model.images=[{uri}];
   assert.throws(()=>checkCompanionRig(model),/Linked resource/);
 }
 delete clip.buffers[0].uri;
 clip.animations[0].channels=[];
 assert.throws(()=>checkCompanionClip(clip),/Missing VRMA bone track/);
});
