import * as THREE from 'three';
export type Theme='astral'|'garden'|'lounge'|'sanctuary';
export type ObjectKind='bench'|'table'|'lantern'|'crystal'|'plant';
export type SceneObject={id:string;kind:ObjectKind;x:number;z:number;yaw:number;active?:boolean};
export type Environment={theme:Theme;revision:number;objects:SceneObject[]};
export const themeNames:Record<Theme,string>={astral:'Астральная обсерватория',garden:'Лунный сад',lounge:'Лаунж',sanctuary:'Святилище'};
export const objectNames:Record<ObjectKind,string>={bench:'Скамья',table:'Стол',lantern:'Фонарь',crystal:'Кристалл',plant:'Растение'};
export const defaultEnvironment:Environment={theme:'astral',revision:0,objects:[]};
export const themes:Record<Theme,{sky:string;floor:string;grid:number;light:number;accent:number}>={
 astral:{sky:'#171326',floor:'#322843',grid:0xa48bd2,light:0xffddff,accent:0xbea4ff},
 garden:{sky:'#132924',floor:'#27483a',grid:0x80bca1,light:0xe7ffcf,accent:0x9be3c1},
 lounge:{sky:'#211721',floor:'#493442',grid:0xbe8d99,light:0xffd9b1,accent:0xffb17e},
 sanctuary:{sky:'#131d33',floor:'#273e5a',grid:0x85b5df,light:0xd3ecff,accent:0xa4caff}
};
export function createDecor(object:SceneObject,accent:number){
 const group=new THREE.Group();
 const wood=new THREE.MeshStandardMaterial({color:0x72536d,roughness:.8});
 const metal=new THREE.MeshStandardMaterial({color:0x514764,metalness:.35,roughness:.45});
 const glow=new THREE.MeshStandardMaterial({color:object.active===false?0x4c4658:accent,emissive:accent,emissiveIntensity:object.active===false?0:.4,roughness:.35});
 const leaf=new THREE.MeshStandardMaterial({color:0x78b69c,roughness:.85});
 function mesh(geometry:THREE.BufferGeometry,material:THREE.Material,x:number,y:number,z:number){
  const m=new THREE.Mesh(geometry,material);m.position.set(x,y,z);group.add(m);return m;
 }
 function box(w:number,h:number,d:number,x:number,y:number,z:number,material=wood){return mesh(new THREE.BoxGeometry(w,h,d),material,x,y,z)}
 if(object.kind==='bench'){
  box(1.25,.12,.5,0,.47,0);box(1.25,.42,.1,0,.72,-.21);
  for(const x of [-.48,.48])box(.13,.42,.38,x,.22,0,metal);
 }else if(object.kind==='table'){
  mesh(new THREE.CylinderGeometry(.48,.48,.12,24),wood,0,.72,0);
  mesh(new THREE.CylinderGeometry(.09,.22,.67,16),metal,0,.34,0);
 }else if(object.kind==='lantern'){
  mesh(new THREE.CylinderGeometry(.12,.22,.12,16),metal,0,.06,0);
  mesh(new THREE.CylinderGeometry(.035,.04,.95,12),metal,0,.56,0);
  mesh(new THREE.SphereGeometry(.19,16,12),glow,0,1.13,0);
 }else if(object.kind==='crystal'){
  mesh(new THREE.CylinderGeometry(.27,.36,.16,6),metal,0,.08,0);
  mesh(new THREE.OctahedronGeometry(.44),glow,0,.55,0);
 }else{
  mesh(new THREE.CylinderGeometry(.23,.16,.32,16),wood,0,.16,0);
  for(let i=0;i<5;i++){
   const a=i*Math.PI*2/5;
   const m=mesh(new THREE.SphereGeometry(.2,12,8),leaf,Math.cos(a)*.14,.48+(.04*i),Math.sin(a)*.14);
   m.scale.set(.65,1.5,.65);
  }
 }
 // Unused materials are also disposed; used ones are released with the group.
 for(const m of [wood,metal,glow,leaf])if(!group.children.some(child=>(child as THREE.Mesh).material===m))m.dispose();
 group.position.set(object.x,0,object.z);group.rotation.y=object.yaw*Math.PI/180;
 return group;
}
export function disposeDecor(group:THREE.Group){
 const materials=new Set<THREE.Material>();
 group.traverse(node=>{if(node instanceof THREE.Mesh){node.geometry.dispose();for(const m of Array.isArray(node.material)?node.material:[node.material])materials.add(m)}});
 materials.forEach(m=>m.dispose());
}
