import type {AvatarMood,AvatarMotion,Viseme} from './AvatarStage';

import {gestureDurations} from './avatarGestures.ts';

const durations={...gestureDurations,wave:2200,nod:1450,sit:4700,dance:5700,listen:2300,idle:1800};
const moods=['happy','neutral','surprised','sad'] as const;
export type AvatarCue={motion?:AvatarMotion;mood?:AvatarMood;duration:number};

// Never spread chat data, accept URLs, load clips or initiate audio capture from a reply.
export function avatarCue(value:unknown):AvatarCue|undefined {
 if(!value||typeof value!=='object'||Array.isArray(value))return;
 const {motion,mood}=value as {motion:unknown;mood:unknown};
 if(typeof motion!=='string'||!Object.hasOwn(durations,motion)||!moods.some(key=>key===mood))return;
 const action=motion as keyof typeof durations;
 return {motion:action,mood:mood as AvatarMood,duration:durations[action]};
}

export function speechLanguage(text:string){
 const ru=text.match(/[а-яё]/gi)?.length??0,en=text.match(/[a-z]/gi)?.length??0;
 return en>ru?'en-US':'ru-RU';
}
export type MouthFrame={viseme:Viseme;speech:number};
const silent:MouthFrame={viseme:'aa',speech:0};
export function mouthFrame(text:string,index:number):MouthFrame {
 const char=text[index]?.toLowerCase();
 if(!char||!/[а-яёa-z]/iu.test(char))return silent;
 const pair=text.slice(index,index+2).toLowerCase();
 const viseme:Viseme=/^(oo|ou|ew)$/.test(pair)||/[уюuw]/.test(char)?'ou':
   /^(oa|ow)$/.test(pair)||/[оёo]/.test(char)?'oh':
   /^(ee|ea)$/.test(pair)||/[ыийiy]/.test(char)?'ih':
   /[еэe]/.test(char)?'ee':'aa';
 const speech=/[мбпmbp]/.test(char)?0:/[аеёиоуыэюяaeiouy]/.test(char)?.68+Math.sin(index*.98)*.13:.2;
 return {viseme,speech};
}

// Word events use UTF-16 offsets. Never jump back to an old boundary. Between words
// advance on a local clock so engines without word events still animate.
export function speechCursor(text:string){
 let offset=0,lastBoundary=-1;
 return {
  boundary(index:number,name:string){
   if((name&&name!=='word')||!Number.isInteger(index)||index<=lastBoundary||index<0||index>=text.length)return;
   lastBoundary=index;offset=index;
  },
  next(){return offset<text.length?mouthFrame(text,offset++):undefined}
 };
}

export type VoiceFrame=MouthFrame&{speaking:boolean};
export const quiet:VoiceFrame={...silent,speaking:false};
const owners=new WeakMap<SpeechSynthesis,()=>void>();
export function avatarSpeech(publish:(frame:VoiceFrame)=>void){
 let cancel:(()=>void)|undefined;
 function stop(){cancel?.()}
 function say(input:string,audible=true){
  stop();
  const text=input.trim().slice(0,3000);
  if(!text)return false;
  const cursor=speechCursor(text);
  let live=true,paused=false,started=false;
  let timer:number|undefined,watchdog:number|undefined;
  const synth=audible&&typeof window.speechSynthesis?.speak==='function'&&
   typeof window.SpeechSynthesisUtterance==='function'?window.speechSynthesis:undefined;
  let speaking=!!synth;
  function finish(interrupt=false){
   if(!live)return;
   live=false;
   window.clearInterval(timer);window.clearTimeout(watchdog);
   if(synth&&owners.get(synth)===cancel){
    owners.delete(synth);
    if(interrupt)synth.cancel();
   }
   cancel=undefined;
   publish(quiet);
  }
  cancel=()=>finish(true);
  function step(){
   if(!live||paused)return;
   const frame=cursor.next();
   if(frame)publish({...frame,speaking:true});
   else if(!speaking)finish();
   else publish({...silent,speaking:true});
  }
  function start(){
   if(!live||started)return;
   started=true;
   timer=window.setInterval(step,68);
   step();
  }
  function fallback(){
   if(!live)return;
   speaking=false;paused=false;
   if(synth&&owners.get(synth)===cancel)owners.delete(synth);
   start();
  }
  if(!synth){fallback();return true}
  owners.get(synth)?.();
  owners.set(synth,cancel);
  try{
   const utterance=new window.SpeechSynthesisUtterance(text);
   utterance.lang=speechLanguage(text);
   function beginVoice(){
    if(!live||started)return;
    window.clearTimeout(watchdog);
    watchdog=window.setTimeout(()=>finish(true),Math.max(12000,text.length*220));
    start();
   }
   utterance.onstart=beginVoice;
   utterance.onboundary=event=>{
    if(!live||!speaking||paused)return;
    cursor.boundary(event.charIndex,event.name);
    if(!started)beginVoice();
   };
   utterance.onpause=()=>{if(live){paused=true;publish({...silent,speaking:true})}};
   utterance.onresume=()=>{if(live)paused=false};
   utterance.onend=()=>finish();
   utterance.onerror=event=>{
    if(event.error==='canceled'||event.error==='interrupted')finish();
    else fallback();
   };
   // Some WebViews expose SpeechSynthesis but send no events. Bound the wait and
   // cancel their pending utterance before falling back to visual playback.
   watchdog=window.setTimeout(()=>{
    if(!live||!speaking)return;
    utterance.onstart=utterance.onboundary=utterance.onend=utterance.onerror=null;
    utterance.onpause=utterance.onresume=null;
    if(owners.get(synth)===cancel)synth.cancel();
    fallback();
   },1800);
   synth.speak(utterance);
  }catch{fallback()}
  return true;
 }
 return {say,stop};
}
