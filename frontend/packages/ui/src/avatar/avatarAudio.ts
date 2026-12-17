import {createDanceRhythm,danceLevels,type DanceRhythm} from './danceRhythm.ts';
import {useEffect,useState} from 'react';
import type {AvatarMood} from './AvatarStage';
import {avatarSpeech,quiet} from './avatarFeedback.ts';
// Mood is an explicit visual hint; heuristic fallback is not a psychological diagnosis.
export function inferVisualMood(text:string):AvatarMood {
 const lower=text.toLocaleLowerCase('ru');
 if(/ура|рад|отличн|поздрав|прекрасн|happy|great/.test(lower))return 'happy';
 if(/жаль|груст|сожале|печаль|sorry|sad/.test(lower))return 'sad';
 if(/сердит|злит|раздраж|angry/.test(lower))return 'angry';
 if(/невероят|удив|сюрприз|wow/.test(lower))return 'surprised';
 return 'neutral';
}
export function useAvatarVoice(){
 const [frame,publish]=useState(quiet);
 const [voice]=useState(()=>avatarSpeech(publish));
 useEffect(()=>()=>voice.stop(),[voice]);
 return {...frame,...voice};
}
type MusicFrame={beat:number;rhythm?:DanceRhythm};

// Capture starts only on a user action. A late permission result belongs to
// its original request, never to a replacement or to an unmounted component.
export function createMusicInput(publish:(frame:MusicFrame)=>void){
 let generation=0,release:(()=>void)|undefined;
 function stop(){
  generation++;
  const clean=release;
  release=undefined;
  clean?.();
  publish({beat:0});
 }
 async function start(sourceType:'mic'|'shared'='mic'){
  stop();
  const ticket=generation;
  const current=()=>ticket===generation;
  let stream:MediaStream;
  try{
   const devices=navigator.mediaDevices;
   if(!(sourceType==='shared'?devices?.getDisplayMedia:devices?.getUserMedia))throw Error('Аудиовход недоступен');
   stream=sourceType==='shared'?await devices.getDisplayMedia({audio:true,video:true}):await devices.getUserMedia({audio:true});
  }catch(error){if(!current())return false;throw error}
  const tracks=stream.getTracks();
  if(!current()){tracks.forEach(track=>track.stop());return false}
  let context:AudioContext|undefined,source:MediaStreamAudioSourceNode|undefined,frame=0;
  const ended=()=>{if(current())stop()};
  release=()=>{
   cancelAnimationFrame(frame);
   for(const track of tracks){
    track.removeEventListener('ended',ended);
    track.stop();
   }
   source?.disconnect();
   if(context)void context.close().catch(()=>{});
  };
  try{
   if(!stream.getAudioTracks().some(track=>track.readyState==='live'))
    throw Error('В источнике нет активного звука. Выберите вкладку и включите передачу аудио.');
   for(const track of tracks){
    // Display capture requires video. Never consume it, but keep the share's
    // ended signal so a browser Stop sharing action also closes the audio.
    if(track.kind==='video')track.enabled=false;
    track.addEventListener('ended',ended);
   }
   if(tracks.some(track=>track.readyState==='ended')){stop();return false}
   context=new AudioContext();
   source=context.createMediaStreamSource(stream);
   const analyser=context.createAnalyser();
   analyser.fftSize=1024;
   analyser.smoothingTimeConstant=.12;
   source.connect(analyser);
   const data=new Float32Array(analyser.frequencyBinCount),sampleRate=context.sampleRate;
   const update=createDanceRhythm();
   let lastRender=-Infinity;
   function render(){
    if(!current())return;
    try{
     const now=performance.now();
     if(now-lastRender>=15){
      lastRender=now;
      analyser.getFloatFrequencyData(data);
      const {accent,level}=danceLevels(data,sampleRate);
      publish(update(now,accent,level));
     }
     if(current())frame=requestAnimationFrame(render);
    }catch{ended()}
   }
   if(context.state==='suspended')await context.resume();
   if(!current())return false;
   frame=requestAnimationFrame(render);
   return true;
  }catch(error){
   if(!current())return false;
   stop();
   throw error;
  }
 }
 return {start,stop};
}

export function useMusicBeat(){
 const [sample,publish]=useState<MusicFrame>({beat:0});
 const [input]=useState(()=>createMusicInput(publish));
 useEffect(()=>()=>input.stop(),[input]);
 return {...sample,...input};
}
