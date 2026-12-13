import React from 'react';
import {createRoot} from 'react-dom/client';
import * as THREE from 'three';
import {localAvatarPicker, type LocalAvatarHitTest} from '../../packages/ui/src/avatar/localAvatarHitTest';
import {AvatarStage} from '../../packages/ui/src/avatar/AvatarStage';
import {createStarterVrm} from '../../packages/ui/src/avatar/createStarterVrm';

function check(value: unknown, message: string) {if (!value) throw Error(message);}

async function run() {
  const scene = new THREE.Scene();
  const model = new THREE.Group();
  scene.add(model);
  const camera = new THREE.PerspectiveCamera(45, 1, .1, 20);
  camera.position.z = 3;
  const renderer = new THREE.WebGLRenderer({alpha:true});
  renderer.setPixelRatio(2);
  renderer.setSize(240, 240);
  document.body.append(renderer.domElement);
  const texels = new Uint8Array([255,255,255,255, 255,255,255,0]);
  const map = new THREE.DataTexture(texels,2,1);
  map.needsUpdate = true;
  const face = new THREE.Mesh(new THREE.PlaneGeometry(2, 1),new THREE.MeshBasicMaterial({map,alphaTest:.5}));
  model.add(face);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(4,4),new THREE.MeshBasicMaterial());
  floor.position.z = -.1;
  scene.add(floor);
  model.add(new THREE.Bone());
  renderer.render(scene, camera);
  const picker = localAvatarPicker({renderer, scene, model, camera});
  function hit(x:number, y:number) {
    const point = new THREE.Vector3(x,y,0).project(camera);
    const rect = renderer.domElement.getBoundingClientRect();
    return picker.test(rect.left+rect.width*(point.x+1)/2,rect.top+rect.height*(1-point.y)/2);
  }
  check(hit(-.5,0), 'opaque model mesh');
  check(!hit(.5,0), 'transparent texel above visible scene geometry');
  check(!hit(0,.8), 'surrounding stage plane');
  face.visible = false;
  check(!hit(-.5,0), 'hidden mesh');
  face.visible = true;
  face.position.x = .5;
  check(!hit(-.8,0) && hit(.1,0), 'changed pose');
  // A posed skinned part has moved completely outside its rest bounds.
  const geometry = new THREE.BoxGeometry(.18,.18,.1);
  const count = geometry.getAttribute('position').count;
  const weights = new Float32Array(count*4);
  for(let i=0;i<count;i++) weights[i*4]=1;
  geometry.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(new Uint16Array(count*4),4));
  geometry.setAttribute('skinWeight',new THREE.Float32BufferAttribute(weights,4));
  const skin = new THREE.SkinnedMesh(geometry,new THREE.MeshBasicMaterial());
  const bone = new THREE.Bone();
  skin.add(bone);
  skin.bind(new THREE.Skeleton([bone]));
  skin.computeBoundingSphere();
  model.add(skin);
  bone.position.set(.7,.65,0);
  picker.dispose();
  const posed = localAvatarPicker({renderer,scene,model,camera});
  renderer.render(scene,camera);
  const limb = new THREE.Vector3(.7,.65,0).project(camera);
  const box = renderer.domElement.getBoundingClientRect();
  check(posed.test(box.left+box.width*(limb.x+1)/2,box.top+box.height*(1-limb.y)/2),'deformed skinned limb');
  posed.dispose();
  check(!hit(.1,0), 'disposed picker');
  renderer.dispose();
  renderer.domElement.remove();

  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const url = URL.createObjectURL(await createStarterVrm());
  let test: LocalAvatarHitTest|null = null;
  const bind = (fn: LocalAvatarHitTest|null) => {test=fn;};
  const render = (enable:boolean) => root.render(<AvatarStage url={url} mime=".vrm" onLocalHitTester={enable?bind:undefined}/>);
  render(true);
  for (let i=0;i<200&&!test;i++) await new Promise(r=>setTimeout(r,25));
  const read = test as LocalAvatarHitTest|null;
  check(read, 'AvatarStage loaded actual VRM and installed hit tester');
  await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
  const rect = host.querySelector('canvas')!.getBoundingClientRect();
  check(read!(rect.left+rect.width/2,rect.top+rect.height/2), 'starter VRM torso');
  check(!read!(rect.left+3,rect.top+3), 'transparent VRM corner');
  render(false);
  await new Promise(r=>setTimeout(r,75));
  check(test===null && !read!(rect.left+rect.width/2,rect.top+rect.height/2),'mode off revokes installed picker');
  root.unmount();
  URL.revokeObjectURL(url);
}

run().then(()=>{document.body.dataset.result='ok';}).catch(error=>{document.body.dataset.result=String(error);});
