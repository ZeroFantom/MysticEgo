import {useEffect,useRef,useState} from 'react';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {VRMLoaderPlugin,VRMUtils,type VRM} from '@pixiv/three-vrm';
import {createStarterVrm} from './createStarterVrm';
import {createDecor,disposeDecor,defaultEnvironment,themes,type Environment} from './dimensionEnvironment';
export type ScenePeer={id:string;name:string;x:number;z:number;yaw:number;palette:'scout'|'violet'|'amber';seatId?:string|null};
/** Shared scene, one renderer. Only locally generated licensed Scout VRMs; never fetch peer URLs. */
export function DimensionScene({peers,environment=defaultEnvironment}:{peers:ScenePeer[];environment?:Environment}){
 const host=useRef<HTMLDivElement>(null),latest=useRef(peers);latest.current=peers;
 const [error,setError]=useState('');
 const layout=useRef(environment);layout.current=environment;
 useEffect(()=>{
  const element=host.current;if(!element)return;
  let renderer:THREE.WebGLRenderer;
  try{renderer=new THREE.WebGLRenderer({antialias:true,powerPreference:'low-power'})}catch{setError('WebGL недоступен');return}
  renderer.setPixelRatio(Math.min(1.5,window.devicePixelRatio));renderer.outputColorSpace=THREE.SRGBColorSpace;element.append(renderer.domElement);
  const scene=new THREE.Scene();scene.background=new THREE.Color('#171326');
  const camera=new THREE.PerspectiveCamera(42,1,.1,80);camera.position.set(10,12,15);camera.lookAt(0,0,0);
  scene.add(new THREE.HemisphereLight(0xffeeff,0x594c79,2.4));
  const light=new THREE.DirectionalLight(0xffddff,2);light.position.set(4,8,4);scene.add(light);
  const floor=new THREE.Mesh(new THREE.PlaneGeometry(12,12),new THREE.MeshStandardMaterial({color:'#322843',roughness:1}));floor.rotation.x=-Math.PI/2;scene.add(floor);
  const grid=new THREE.GridHelper(12,12,0xa48bd2,0x55486c);grid.position.y=.012;scene.add(grid);
  const decor=new THREE.Group();scene.add(decor);let layoutKey='';
  const loader=new GLTFLoader();loader.register(parser=>new VRMLoaderPlugin(parser));
  const actors=new Map<string,{model:VRM;palette:string}>();
  const loading=new Map<string,string>();const blobs=new Map<string,Promise<ArrayBuffer>>();
  let closed=false,frame=0,last=performance.now();
  const reduce=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function dispose(id:string){const a=actors.get(id);if(a){scene.remove(a.model.scene);VRMUtils.deepDispose(a.model.scene);actors.delete(id)}}
  async function load(p:ScenePeer){
   loading.set(p.id,p.palette);
   try{
    let blob=blobs.get(p.palette);if(!blob){blob=createStarterVrm(p.palette).then(f=>f.arrayBuffer());blobs.set(p.palette,blob)}
    const gltf=await loader.parseAsync(await blob,'');const vrm=gltf.userData.vrm as VRM|undefined;
    if(!vrm)throw Error('VRM unavailable');
    if(closed||!latest.current.some(x=>x.id===p.id&&x.palette===p.palette)){VRMUtils.deepDispose(vrm.scene);return}
    dispose(p.id);vrm.scene.position.set(p.x,0,p.z);scene.add(vrm.scene);actors.set(p.id,{model:vrm,palette:p.palette});
   }catch{if(!closed)setError('Не удалось загрузить модель сцены.')}
   finally{loading.delete(p.id)}
  }
  const resize=()=>{const w=Math.max(1,element.clientWidth),h=Math.max(1,element.clientHeight);camera.aspect=w/h;camera.updateProjectionMatrix();renderer.setSize(w,h,false)};
  const observer=new ResizeObserver(resize);observer.observe(element);resize();
  function draw(now:number){
   if(closed)return;frame=requestAnimationFrame(draw);
   const dt=Math.min(.05,Math.max(0,(now-last)/1000));last=now;
   const env=layout.current;
   const key=JSON.stringify(env);
   if(key!==layoutKey){
    layoutKey=key;
    const theme=themes[env.theme]??themes.astral;
    (scene.background as THREE.Color).set(theme.sky);floor.material.color.set(theme.floor);
    light.color.set(theme.light);
    grid.visible=env.theme==='astral'||env.theme==='sanctuary';
    const gm=grid.material as THREE.LineBasicMaterial;gm.color.set(theme.grid);
    disposeDecor(decor);decor.clear();
    for(const object of env.objects.slice(0,12))decor.add(createDecor(object,theme.accent));
   }
   const current=latest.current.slice(0,8);
   for(const id of actors.keys())if(!current.some(p=>p.id===id))dispose(id);
   for(const p of current){
    const a=actors.get(p.id);
    if(!a||a.palette!==p.palette){if(!loading.has(p.id))void load(p);continue}
    const target=new THREE.Vector3(p.x,p.seatId?-.4:0,p.z);
    const moving=a.model.scene.position.distanceTo(target)>.08;
    a.model.scene.position.lerp(target,reduce?1:1-Math.exp(-8*dt));
    a.model.scene.rotation.y=p.yaw*Math.PI/180;
    const l=a.model.humanoid.getNormalizedBoneNode('leftUpperLeg'),r=a.model.humanoid.getNormalizedBoneNode('rightUpperLeg');
    if(l&&r){const swing=moving&&!reduce?Math.sin(now*.012)*.35:0;l.rotation.x=p.seatId?-Math.PI/2:swing;r.rotation.x=p.seatId?-Math.PI/2:-swing}
    const lk=a.model.humanoid.getNormalizedBoneNode('leftLowerLeg'),rk=a.model.humanoid.getNormalizedBoneNode('rightLowerLeg');
    if(lk&&rk){lk.rotation.x=p.seatId?Math.PI/2:0;rk.rotation.x=p.seatId?Math.PI/2:0}
    a.model.update(dt);
   }
   renderer.render(scene,camera);
  }
  frame=requestAnimationFrame(draw);
  return()=>{closed=true;cancelAnimationFrame(frame);observer.disconnect();for(const id of actors.keys())dispose(id);disposeDecor(decor);floor.geometry.dispose();floor.material.dispose();grid.geometry.dispose();(grid.material as THREE.Material).dispose();renderer.dispose();renderer.domElement.remove()};
 },[]);
 return <div><div ref={host} style={{height:'min(55vh,400px)',minHeight:220,borderRadius:18,overflow:'hidden'}} aria-label="Общая трёхмерная сцена"/>{error&&<p role="status">{error}</p>}<small>Модели Scout · DarkLie:Zero. Личные VRM пока не передаются.</small></div>;
}
