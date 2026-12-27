import {useEffect,useState} from 'react';

type Runtime=Pick<typeof globalThis,'navigator'|'AudioContext'|'requestAnimationFrame'|'cancelAnimationFrame'>;

export function createMusicBeat(publish:(value:number)=>void,runtime:Runtime=globalThis) {
  let generation=0;
  let release:(()=>void)|undefined;
  function stop() {
    generation++;
    const cleanup=release;
    release=undefined;
    cleanup?.();
    publish(0);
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
      return;
    }
    const tracks=stream.getTracks();
    // A permission prompt can outlive the component or a subsequent request.
    if (id!==generation) {
      tracks.forEach(track=>track.stop());
      return;
    }
    let context:AudioContext|undefined, source:MediaStreamAudioSourceNode|undefined, frame:number|undefined;
    release=()=>{
      if (frame!==undefined) runtime.cancelAnimationFrame(frame);
      for (const track of tracks) {
        track.removeEventListener('ended',stop);
        track.stop();
      }
      source?.disconnect();
      void context?.close().catch(()=>{});
    };
    try {
      if (!stream.getAudioTracks().length) throw Error('В источнике нет общего звука. Выберите вкладку и включите передачу аудио.');
      if (tracks.some(track=>track.readyState==='ended')) return stop();
      for (const track of tracks) track.addEventListener('ended',stop);
      context=new runtime.AudioContext();
      source=context.createMediaStreamSource(stream);
      const analyser=context.createAnalyser();
      analyser.fftSize=512;
      source.connect(analyser);
      const data=new Uint8Array(analyser.frequencyBinCount);
      function render() {
        analyser.getByteFrequencyData(data);
        let bass=0;
        for (let i=1;i<=24;i++) bass+=data[i];
        publish(Math.min(1,bass/24/255*2.2));
        frame=runtime.requestAnimationFrame(nextFrame);
      }
      function nextFrame() {
        if (id!==generation) return;
        try { render(); } catch { stop(); }
      }
      render();
    } catch (error) {
      stop();
      throw error;
    }
  }
  return {start,stop};
}

export function useMusicBeat() {
  const [beat,setBeat]=useState(0);
  const [controls]=useState(()=>createMusicBeat(setBeat));
  useEffect(()=>controls.stop,[controls]);
  return {beat,...controls};
}
