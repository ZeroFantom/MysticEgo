import {useEffect,useState} from 'react';
import {createDanceRhythm,danceLevels,type DanceRhythm} from './danceRhythm.ts';

type Runtime=Pick<typeof globalThis,'navigator'|'AudioContext'|'requestAnimationFrame'|'cancelAnimationFrame'>;
type MusicFrame={beat:number;rhythm?:DanceRhythm};

// Capture starts only on a user action. A late permission result cannot
// replace a newer request or resume after this component was unmounted.
export function createMusicInput(publish:(value:MusicFrame)=>void,runtime:Runtime=globalThis) {
  let generation=0;
  let release:(()=>void)|undefined;
  function stop() {
    generation++;
    const cleanup=release;
    release=undefined;
    cleanup?.();
    publish({beat:0});
  }
  async function start(kind:'mic'|'shared'='mic') {
    stop();
    const id=generation;
    const devices=runtime.navigator?.mediaDevices;
    if (!(kind==='shared'?devices?.getDisplayMedia:devices?.getUserMedia)) throw Error('Аудиовход недоступен');
    let stream:MediaStream;
    try {
      stream=kind==='shared'?await devices.getDisplayMedia({audio:true,video:true}):await devices.getUserMedia({audio:true});
    } catch (error) {
      if (id===generation) throw error;
      return false;
    }
    const tracks=stream.getTracks();
    if (id!==generation) {
      tracks.forEach(track=>track.stop());
      return false;
    }
    const ended=()=>{if(id===generation)stop()};
    let context:AudioContext|undefined, source:MediaStreamAudioSourceNode|undefined, frame:number|undefined;
    release=()=>{
      if (frame!==undefined) runtime.cancelAnimationFrame(frame);
      for (const track of tracks) {
        track.removeEventListener('ended',ended);
        track.stop();
      }
      source?.disconnect();
      void context?.close().catch(()=>{});
    };
    try {
      if (!stream.getAudioTracks().length) throw Error('В источнике нет общего звука. Выберите вкладку и включите передачу аудио.');
      for (const track of tracks) {
        // Keep the browser's stop-sharing event, never use video frames.
        if (track.kind==='video') track.enabled=false;
        track.addEventListener('ended',ended);
      }
      if (tracks.some(track=>track.readyState==='ended')) {stop();return false}
      if (!stream.getAudioTracks().some(track=>track.readyState==='live')) throw Error('В источнике нет активного звука.');
      context=new runtime.AudioContext();
      source=context.createMediaStreamSource(stream);
      const analyser=context.createAnalyser();
      analyser.fftSize=1024;
      analyser.smoothingTimeConstant=.12;
      source.connect(analyser);
      const data=new Float32Array(analyser.frequencyBinCount),sampleRate=context.sampleRate;
      const bytes=typeof analyser.getFloatFrequencyData==='function'?null:new Uint8Array(analyser.frequencyBinCount);
      const update=createDanceRhythm();
      let lastRender=-Infinity;
      function render() {
        const now=performance.now();
        if (bytes) {
          // Older WebViews expose only byte frequency data.
          analyser.getByteFrequencyData(bytes);
          let bass=0;
          for (let i=1;i<=24;i++) bass+=bytes[i];
          publish({beat:Math.min(1,bass/24/255*2.2)});
        } else if (now-lastRender>=15) {
          lastRender=now;
          analyser.getFloatFrequencyData(data);
          const {accent,level}=danceLevels(data,sampleRate);
          publish(update(now,accent,level));
        }
        if (id===generation) frame=runtime.requestAnimationFrame(nextFrame);
      }
      function nextFrame() {
        if (id!==generation) return;
        try { render(); } catch { ended(); }
      }
      if (context.state==='suspended') await context.resume();
      if (id!==generation) return false;
      render();
      return id===generation;
    } catch (error) {
      if (id!==generation) return false;
      stop();
      throw error;
    }
  }
  return {start,stop};
}

export function createMusicBeat(publish:(value:number)=>void,runtime:Runtime=globalThis) {
  return createMusicInput(frame=>publish(frame.beat),runtime);
}

export function useMusicBeat() {
  const [sample,publish]=useState<MusicFrame>({beat:0});
  const [controls]=useState(()=>createMusicInput(publish));
  useEffect(()=>controls.stop,[controls]);
  return {...sample,...controls};
}
