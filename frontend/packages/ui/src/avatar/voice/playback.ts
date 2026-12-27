import {closed,poseAt,SpeechClock,type MouthCue,type MouthPose} from './lipSync.ts';

export type VoiceFrame=MouthPose & {speaking:boolean};
export const idle:VoiceFrame={...closed,speaking:false};
type Publish=(frame:VoiceFrame)=>void;
type VoiceEvents={
  start():void; pause():void; resume():void; end():void; error():void; boundary(index:number):void;
};
type Frames={now():number;request(task:()=>void):number;cancel(id:number):void};
type Runtime=Frames & {speak?(text:string,events:VoiceEvents):()=>void};

const browser:Runtime={
  now:()=>performance.now(),
  request:task=>window.requestAnimationFrame(task),
  cancel:id=>window.cancelAnimationFrame(id),
  speak(text,events) {
    const voice=new SpeechSynthesisUtterance(text);
    voice.lang=/[а-яё]/i.test(text)?'ru-RU':/[가-힣]/.test(text)?'ko-KR':/\p{Script=Han}/u.test(text)?'zh-CN':document.documentElement.lang||'en';
    voice.onstart=events.start;
    voice.onpause=events.pause;
    voice.onresume=events.resume;
    voice.onboundary=event=>events.boundary(event.charIndex);
    voice.onend=events.end;
    voice.onerror=events.error;
    window.speechSynthesis.speak(voice);
    return ()=>window.speechSynthesis.cancel();
  }
};

function animator(runtime:Frames,publish:Publish) {
  let frame:number|undefined;
  let previous:VoiceFrame|undefined;
  function show(next:VoiceFrame) {
    if (previous?.speaking===next.speaking && previous.speech===next.speech && previous.viseme===next.viseme) return;
    previous=next;
    publish(next);
  }
  function stop() {
    if (frame!==undefined) runtime.cancel(frame);
    frame=undefined;
  }
  function run(sample:()=>MouthPose|null) {
    stop();
    function draw() {
      frame=undefined;
      const pose=sample();
      if (!pose) return;
      show({...pose,speaking:true});
      frame=runtime.request(draw);
    }
    draw();
  }
  return {run,stop,show};
}

export function speakText(text:string,audible:boolean,publish:Publish,runtime:Runtime=browser) {
  const animation=animator(runtime,publish);
  let clock:SpeechClock|undefined;
  let cancelVoice:(()=>void)|undefined;
  let done=false, silent=!audible, paused=false;
  function finish() {
    if (done) return;
    done=true;
    animation.stop();
    animation.show(idle);
  }
  function draw() {
    if (done || !clock || paused) return null;
    const now=runtime.now();
    if (!clock.ended(now)) return clock.pose(now);
    if (silent) finish();
    else animation.show({...closed,speaking:true}); // next boundary can restart animation
    return null;
  }
  function start() {
    if (done || clock) return;
    clock=new SpeechClock(text,runtime.now());
    animation.run(draw);
  }
  function fallback() {
    if (done || silent) return;
    if (clock) { finish();return; }
    silent=true;
    start();
  }
  const events:VoiceEvents={
    start,
    boundary(index) {
      if (done || silent || !clock || paused) return;
      clock.boundary(index,runtime.now());
      animation.run(draw);
    },
    pause() {
      if (done || silent || !clock || paused) return;
      paused=true;
      clock.pause(runtime.now());
      animation.stop();
      animation.show({...closed,speaking:true});
    },
    resume() {
      if (done || silent || !clock || !paused) return;
      paused=false;
      clock.resume(runtime.now());
      animation.run(draw);
    },
    end:()=>{if (!silent) finish()},
    error:fallback
  };
  if (silent) start();
  else if (!runtime.speak) fallback();
  else {
    try { cancelVoice=runtime.speak(text,events); }
    catch { fallback(); }
  }
  return ()=>{
    if (done) return;
    done=true;
    animation.stop();
    if (!silent) cancelVoice?.();
  };
}

export function followRecording(audio:HTMLAudioElement,cues:readonly MouthCue[],publish:Publish,runtime:Frames=browser) {
  const animation=animator(runtime,publish);
  const play=()=>animation.run(()=>poseAt(cues,audio.currentTime));
  const rest=()=>{animation.stop();animation.show(idle)};
  const interruptions=['pause','ended','waiting','error','emptied'];
  for (const event of interruptions) audio.addEventListener(event,rest);
  audio.addEventListener('playing',play);
  if (!audio.paused) play();
  return ()=>{
    for (const event of interruptions) audio.removeEventListener(event,rest);
    audio.removeEventListener('playing',play);
    animation.stop();
    audio.pause();
  };
}
