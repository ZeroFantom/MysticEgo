import {Raycaster,Vector2,type Camera,type Object3D,type Mesh} from 'three';
import type {VRMExpressionManager} from '@pixiv/three-vrm';
import type {AvatarMood,Viseme} from './AvatarStage';

const hits=new WeakSet<Event>();
export function hitAvatar(event:Event){return hits.has(event)}

// Keep the desktop window's native drag and the mobile background placement intact.
// Use screen coordinates because dragging a frameless window moves its client origin.
export function avatarPointer(canvas:HTMLCanvasElement,camera:Camera,
 subject:()=>Object3D|undefined,callback:()=>(()=>void)|undefined){
 let press:{id:number;x:number;y:number}|undefined;
 const ray=new Raycaster(),point=new Vector2();
 function down(event:PointerEvent){
  press=undefined;
  const model=subject();
  if(!model||!callback()||!event.isPrimary||event.button!==0)return;
  const rect=canvas.getBoundingClientRect();
  if(!rect.width||!rect.height)return;
  point.set(2*(event.clientX-rect.left)/rect.width-1,1-2*(event.clientY-rect.top)/rect.height);
  ray.setFromCamera(point,camera);
  const hit=ray.intersectObject(model,true).some(({object})=>{
   const mesh=object as Mesh;
   if(!mesh.isMesh||!camera.layers.test(mesh.layers))return false;
   for(let p:Object3D|null=mesh;p;p=p.parent)if(!p.visible)return false;
   const materials=Array.isArray(mesh.material)?mesh.material:[mesh.material];
   return materials.some(m=>m.visible&&m.opacity>0);
  });
  if(!hit)return;
  hits.add(event);
  press={id:event.pointerId,x:event.screenX,y:event.screenY};
 }
 function move(event:PointerEvent){
  if(press&&press.id===event.pointerId&&Math.hypot(event.screenX-press.x,event.screenY-press.y)>5)press=undefined;
 }
 function up(event:PointerEvent){
  move(event);
  if(!press||event.pointerId!==press.id)return;
  press=undefined;
  callback()?.();
 }
 function reset(){press=undefined}
 canvas.addEventListener('pointerdown',down);
 window.addEventListener('pointermove',move,true);
 window.addEventListener('pointerup',up,true);
 window.addEventListener('pointercancel',reset,true);
 window.addEventListener('blur',reset);
 return ()=>{
  canvas.removeEventListener('pointerdown',down);
  window.removeEventListener('pointermove',move,true);
  window.removeEventListener('pointerup',up,true);
  window.removeEventListener('pointercancel',reset,true);
  window.removeEventListener('blur',reset);
 };
}

const vowels=['aa','ih','ou','ee','oh'] as const;
export function avatarFace(manager:VRMExpressionManager){
 const weights={aa:0,ih:0,ou:0,ee:0,oh:0};
 return (mood:AvatarMood,viseme:Viseme,speech:number,blink:boolean,reduced:boolean,dt:number)=>{
  for(const name of ['happy','sad','angry','surprised'])manager.setValue(name,name===mood?.75:0);
  const amount=!reduced&&Number.isFinite(speech)?Math.max(0,Math.min(1,speech)):0;
  const active=manager.getExpression(viseme)?viseme:'aa';
  for(const vowel of vowels){
   const target=vowel===active?amount:0;
   const response=1-Math.exp(-dt*(target>weights[vowel]?23:15));
   weights[vowel]=amount===0?0:weights[vowel]+(target-weights[vowel])*response;
   manager.setValue(vowel,weights[vowel]);
  }
  manager.setValue('blink',!reduced&&blink?1:0);
 };
}
