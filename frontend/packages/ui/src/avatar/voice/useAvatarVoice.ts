import {useCallback,useEffect,useRef,useState} from 'react';
import {followRecording,idle,speakText} from './playback.ts';
import type {MouthCue} from './lipSync';

export function useAvatarVoice() {
  const [frame,setFrame]=useState(idle);
  const current=useRef<{dispose:()=>void;audio?:HTMLAudioElement} | null>(null);
  const stop=useCallback(()=>{
    const active=current.current;
    current.current=null;
    active?.dispose();
    setFrame(idle);
  },[]);
  useEffect(()=>()=>{current.current?.dispose();current.current=null},[]);
  const say=useCallback((input:string,audible=true)=>{
    stop();
    const text=input.slice(0,3000);
    if (!text) return false;
    current.current={dispose:speakText(text,audible,setFrame)};
    return true;
  },[stop]);
  const follow=useCallback((audio:HTMLAudioElement,cues:readonly MouthCue[])=>{
    if (audio.paused || current.current?.audio===audio) return;
    stop();
    current.current={audio,dispose:followRecording(audio,cues,setFrame)};
  },[stop]);
  const release=useCallback((audio:HTMLAudioElement)=>{
    if (current.current?.audio===audio) stop();
  },[stop]);
  return {...frame,say,stop,follow,release};
}
