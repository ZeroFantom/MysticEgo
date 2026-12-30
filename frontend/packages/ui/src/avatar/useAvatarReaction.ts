import {useCallback,useLayoutEffect,useRef,useState} from 'react';
import {inferVisualMood,useAvatarVoice} from './avatarAudio';
import {avatarCue,type AvatarCue} from './avatarFeedback.ts';

export function useAvatarReaction(owner:string){
 const voice=useAvatarVoice();
 const [cue,setCue]=useState<AvatarCue>();
 const [play,setPlay]=useState(0);
 const timer=useRef<number|undefined>(undefined),taps=useRef(0);
 const stop=useCallback(()=>{
  window.clearTimeout(timer.current);
  setCue(undefined);
  voice.stop();
 },[voice.stop]);
 useLayoutEffect(()=>{
  taps.current=0;
  stop();
  return stop;
 },[owner,stop]);
 const show=useCallback((next:AvatarCue)=>{
  window.clearTimeout(timer.current);
  setCue(next);
  setPlay(value=>value+1);
  timer.current=window.setTimeout(()=>setCue(undefined),next.duration);
 },[]);
 const react=useCallback((avatar:unknown)=>{
  const next=avatarCue(avatar);
  if(next)show(next);
 },[show]);
 const reply=useCallback((text:string,avatar:unknown,audible=false)=>{
  show(avatarCue(avatar)??{mood:inferVisualMood(text),duration:3000});
  voice.say(text,audible);
 },[show,voice.say]);
 const tap=useCallback(()=>{
  const cycle=['wave','nod','celebrate','shrug','stretch'];
  const motion=cycle[taps.current++%cycle.length];
  react({motion,mood:motion==='nod'||motion==='shrug'?'surprised':'happy'});
 },[react]);
 return {...voice,stop,reply,react,tap,play,motion:cue?.motion,mood:cue?.mood};
}
export type AvatarReaction=ReturnType<typeof useAvatarReaction>;
