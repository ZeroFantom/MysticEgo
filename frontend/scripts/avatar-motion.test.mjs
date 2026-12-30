import test from 'node:test';
import assert from 'node:assert/strict';
import {createMotionVrma,createWaveVrma} from '../packages/ui/src/avatar/createWaveVrma.ts';

const motions=['wave','nod','walk','sit','perch','idle','dance','talk','lean','bump','listen'];
for(const motion of motions)test('VRMA binary structure: '+motion,async()=>{
 const file=createMotionVrma(motion,1.25);
 const bytes=await file.arrayBuffer(),view=new DataView(bytes);
 assert.equal(view.getUint32(0,true),0x46546c67);
 assert.equal(view.getUint32(4,true),2);
 assert.equal(view.getUint32(8,true),bytes.byteLength);
 const len=view.getUint32(12,true);
 const json=JSON.parse(new TextDecoder().decode(new Uint8Array(bytes,20,len)));
 const bin=20+len+8;
 assert.equal(view.getUint32(bin-4,true),0x004e4942);
 assert.equal(view.getUint32(bin-8,true),bytes.byteLength-bin);
 assert.equal(json.extensions.VRMC_vrm_animation.specVersion,'1.0');
 const animation=json.animations[0];
 assert.ok(animation.channels.length>0);
 const time=json.accessors[0],timeOffset=bin+json.bufferViews[time.bufferView].byteOffset;
 assert.equal(view.getFloat32(timeOffset,true),0);
 if(motion==='dance'){
  assert.equal(animation.channels.length,12);
  assert.equal(time.count,577);
  assert.ok(Math.abs(view.getFloat32(timeOffset+4*(time.count-1),true)-24/1.25)<.00001);
 }
 for(let i=1;i<time.count;i++)assert.ok(view.getFloat32(timeOffset+i*4,true)>view.getFloat32(timeOffset+(i-1)*4,true));
 for(const channel of animation.channels){
  const sampler=animation.samplers[channel.sampler],input=json.accessors[sampler.input],output=json.accessors[sampler.output];
  assert.equal(input.count,output.count);
  assert.equal(output.type,'VEC4');
  assert.ok(json.nodes[channel.target.node]);
  const offset=bin+json.bufferViews[output.bufferView].byteOffset;
  if(motion==='dance')for(let j=0;j<4;j++){
   const a=view.getFloat32(offset+4*j,true), b=view.getFloat32(offset+16*(output.count-1)+4*j,true);
   assert.ok(Math.abs(a-b)<.00001);
  }
  for(let i=0;i<output.count;i++){
   const q=Array.from({length:4},(_,j)=>view.getFloat32(offset+16*i+4*j,true));
   assert.ok(Math.abs(Math.hypot(...q)-1)<.00001);
  }
 }
});
test('reject invalid generator settings and preserve greeting API',()=>{
 assert.throws(()=>createMotionVrma('walk',0));
 assert.throws(()=>createMotionVrma('unknown'));
 assert.equal(createWaveVrma().name,'mysticego-greeting.vrma');
});
