import test from 'node:test';
import assert from 'node:assert/strict';
import {BoxGeometry,Mesh,MeshBasicMaterial,PerspectiveCamera} from 'three';
import {VRMExpression,VRMExpressionManager,VRMExpressionMorphTargetBind} from '@pixiv/three-vrm';
import {avatarCue,avatarSpeech,mouthFrame,speechCursor,speechLanguage} from '../packages/ui/src/avatar/avatarFeedback.ts';
import {avatarFace,avatarPointer,hitAvatar} from '../packages/ui/src/avatar/avatarInteraction.ts';
import {createStarterVrm} from '../packages/ui/src/avatar/createStarterVrm.ts';

test('chat animation contract accepts bounded local gestures and ignores other properties',()=>{
 for(const motion of ['wave','nod','sit','dance','listen','idle','crawl','point','press','think','celebrate','shrug','stretch'])for(const mood of ['happy','neutral','surprised','sad']){
  const cue=avatarCue({motion,mood,url:'https://test.invalid/',mic:true});
  assert.deepEqual(Object.keys(cue),['motion','mood','duration']);
  assert.equal(cue.motion,motion);assert.equal(cue.mood,mood);
  assert(cue.duration>0&&cue.duration<6000);
 }
 for(const value of [false,null,{},'dance',{motion:'constructor',mood:'sad'},
  {motion:'dance',mood:'angry'},{motion:'walk',mood:'neutral'},{motion:['wave'],mood:'sad'}])
  assert.equal(avatarCue(value),undefined);
});

test('Russian and English vowel shapes follow valid word boundaries with a timed fallback',()=>{
 assert.equal(speechLanguage('Привет, Audit'),'ru-RU');
 assert.equal(speechLanguage('Hello there'),'en-US');
 assert.deepEqual([...'аыуюёэ'].map(c=>mouthFrame(c,0).viseme),['aa','ih','ou','ou','oh','ee']);
 assert.deepEqual([...'aiuoe'].map(c=>mouthFrame(c,0).viseme),['aa','ih','ou','oh','ee']);
 assert.equal(mouthFrame('м',0).speech,0);
 const index=speechCursor('Аня open ещё');
 assert.equal(index.next().viseme,'aa');
 index.boundary(4,'word');assert.equal(index.next().viseme,'oh');
 index.boundary(0,'word');index.boundary(9,'sentence');index.boundary(99,'word');
 assert.equal(index.next().speech,0);
 index.boundary(9,'word');assert.equal(index.next().viseme,'ee');
});

test('voice ownership, cancellation, pause, abort and WebView fallback',t=>{
 const spoken=[],frames=[];
 let interval,timeout,cancels=0;
 globalThis.window={
  speechSynthesis:{speak:u=>spoken.push(u),cancel:()=>cancels++},
  SpeechSynthesisUtterance:class{constructor(text){this.text=text}},
  setInterval:fn=>{interval=fn;return 1},clearInterval:()=>{interval=undefined},
  setTimeout:fn=>{timeout=fn;return 2},clearTimeout:()=>{timeout=undefined}
 };
 t.after(()=>delete globalThis.window);
 const voice=avatarSpeech(frame=>frames.push(frame)),other=avatarSpeech(()=>{});
 voice.say('Apple orange',true);
 const first=spoken[0];
 assert.equal(first.lang,'en-US');
 first.onstart();first.onboundary({charIndex:6,name:'word'});interval();
 assert.equal(frames.at(-1).viseme,'oh');
 first.onpause();assert.equal(frames.at(-1).speech,0);
 first.onresume();other.stop();assert.equal(cancels,0);
 voice.say('Ура',true);assert.equal(cancels,1);
 first.onstart();first.onend();assert.equal(interval,undefined);
 spoken[1].onstart();assert.equal(frames.at(-1).viseme,'ou');
 spoken[1].onerror({error:'canceled'});assert.equal(frames.at(-1).speaking,false);
 voice.say('О',true);timeout();assert.equal(frames.at(-1).viseme,'oh');
 interval();assert.equal(frames.at(-1).speaking,false);
 voice.say('У',false);assert.equal(spoken.length,3);voice.stop();
 assert.deepEqual(frames.at(-1),{speech:0,viseme:'aa',speaking:false});
 assert.equal(interval,undefined);
});

test('VRMExpressionManager drives real morph weights and resets vowels without disabling a static mood',()=>{
 const manager=new VRMExpressionManager(),mesh=new Mesh();
 mesh.morphTargetInfluences=[0,0,0];
 for(const [index,name] of ['happy','oh','blink'].entries()){
  const entry=new VRMExpression(name);
  entry.addBind(new VRMExpressionMorphTargetBind({primitives:[mesh],index,weight:1}));
  manager.registerExpression(entry);
 }
 const face=avatarFace(manager);
 face('happy','oh',.9,true,false,.05);manager.update();
 assert(mesh.morphTargetInfluences[1]>.5);
 assert.equal(mesh.morphTargetInfluences[0],.75);
 face('happy','oh',.9,true,true,.05);manager.update();
 assert.deepEqual(mesh.morphTargetInfluences,[.75,0,0]);
 face('neutral','aa',0,false,false,.05);manager.update();
 assert.deepEqual(mesh.morphTargetInfluences,[0,0,0]);
});

test('a real mesh tap reacts, blank space, concealed meshes, cancels and screen drags do not',t=>{
 globalThis.window=new EventTarget();
 t.after(()=>delete globalThis.window);
 const canvas=new EventTarget(),camera=new PerspectiveCamera(40,1,.1,10);
 camera.position.z=3;camera.updateMatrixWorld();
 canvas.getBoundingClientRect=()=>({left:0,top:0,width:100,height:100});
 const mesh=new Mesh(new BoxGeometry(),new MeshBasicMaterial());
 let taps=0;
 const stop=avatarPointer(canvas,camera,()=>mesh,()=>()=>taps++);
 function send(type,x=50,screenX=x){
  const event=Object.assign(new Event(type),{isPrimary:true,button:0,pointerId:1,clientX:x,clientY:x,screenX,screenY:50});
  (type==='pointerdown'?canvas:window).dispatchEvent(event);
  return hitAvatar(event);
 }
 assert.equal(send('pointerdown'),true);send('pointerup');assert.equal(taps,1);
 assert.equal(send('pointerdown',2),false);send('pointerup');
 send('pointerdown');send('pointermove',50,65);send('pointerup');
 send('pointerdown');send('pointercancel');send('pointerup');
 mesh.visible=false;send('pointerdown');send('pointerup');
 stop();mesh.visible=true;send('pointerdown');send('pointerup');
 assert.equal(taps,1);
});

test('Android starter VRM publishes usable emotion, mouth and blink bindings',async t=>{
 globalThis.FileReader=class{async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend()}};
 t.after(()=>delete globalThis.FileReader);
 const data=await (await createStarterVrm('violet')).arrayBuffer();
 const meta=JSON.parse(new TextDecoder().decode(new Uint8Array(data,20,new DataView(data).getUint32(12,true))));
 const preset=meta.extensions.VRMC_vrm.expressions.preset;
 for(const name of ['aa','ih','ou','ee','oh','happy','sad','surprised','blink']){
  const binds=preset[name].morphTargetBinds;
  assert.equal(binds.length,name==='blink'?2:1);
  for(const {node,index} of binds)assert(meta.meshes[meta.nodes[node].mesh].primitives[0].targets[index]);
 }
});
