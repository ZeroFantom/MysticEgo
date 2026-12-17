// Capture is explicit and session-only. The main process validates the live
// account and limits audio delivery to the local speech service.
export function mountHearing(api,t,owner,submit,chatMode){
  const el=id=>document.getElementById('hearing-'+id);
  const start=el('start'),stop=el('stop'),questions=el('questions'),state=el('state');
  const background=el('background');
  let session=null,speaking=false;
  const show=text=>{state.textContent=text?t(text):''};
  const release=stream=>stream?.getTracks().forEach(track=>track.stop());
  const live=s=>session===s&&owner()===s.owner&&chatMode()===s.mode;
  function discard(s){
    clearInterval(s.timer);
    if(s.recorder?.state==='recording')s.recorder.stop();
    s.recorder=null;
  }
  function finish(reason='',notify=true){
    const s=session;
    session=null;
    if(s){
      discard(s);
      release(s.stream);
      void s.context?.close().catch(()=>{});
      if(notify)void api['hearing-stop']().catch(()=>{});
    }
    start.disabled=background.disabled=questions.disabled=false;
    stop.hidden=true;
    document.body.removeAttribute('data-hearing');
    show(reason);
  }
  function collect(s){
    if(!live(s)||speaking||s.processing||!s.stream||s.recorder)return;
    const track=s.stream.getAudioTracks()[0];
    track.enabled=true;
    let recorder;
    try{
      recorder=new MediaRecorder(s.stream,{mimeType:'audio/webm;codecs=opus',audioBitsPerSecond:32000});
      recorder.start();
    }catch{finish('Микрофон недоступен.');return}
    s.recorder=recorder;
    let elapsed=0,voiced=0,silence=0,process=false;
    recorder.onerror=()=>{if(live(s)&&s.recorder===recorder)finish('Микрофон недоступен.')};
    recorder.ondataavailable=async({data})=>{
      if(!live(s)||s.recorder!==recorder)return;
      s.recorder=null;
      if(!process||!data.size){collect(s);return}
      s.processing=true;
      track.enabled=false;
      const version=s.version;
      try{
        const bytes=new Uint8Array(await data.arrayBuffer());
        if(!live(s)||version!==s.version)return;
        const text=await api['hearing-segment'](s.owner,bytes,s.mode);
        if(!live(s)||version!==s.version)return;
        if(text===null){finish('Распознавание остановлено. Проверьте локальный Whisper и вход в Audit.');return}
        if(text)await submit(text);
      }catch{if(live(s))finish('Распознавание остановлено. Проверьте локальный Whisper и вход в Audit.')}
      finally{
        s.processing=false;
        if(live(s))collect(s);
      }
    };
    // Finish one utterance on a pause. Discard silence and long continuous
    // conversations rather than sending overlapping chunks to the recognizer.
    s.timer=setInterval(()=>{
      s.meter.getFloatTimeDomainData(s.samples);
      let energy=0;
      for(const value of s.samples)energy+=value*value;
      elapsed++;
      if(energy/s.samples.length>0.00015){voiced++;silence=0}else silence++;
      if((voiced&&silence>=9)||(!voiced&&elapsed>=30)||elapsed>=150){
        process=voiced>=3&&silence>=9;
        clearInterval(s.timer);
        if(recorder.state==='recording')recorder.stop();
      }
    },100);
  }
  start.onclick=async event=>{
    const mode=chatMode();
    if(!event.isTrusted||session||owner()===null||document.hidden||!mode)return;
    const s=session={owner:owner(),mode,version:0};
    start.disabled=background.disabled=questions.disabled=true;
    show('Проверка локального распознавания…');
    try{
      const answer=await api['hearing-start'](s.owner,questions.checked,background.checked,s.mode);
      if(!live(s))return;
      s.background=answer==='background';
      if(!s.background&&answer!=='ready'){
        finish(answer==='cancelled'?'':answer==='denied'?'Войдите в Audit через HTTPS.':
          'Запустите локальный Whisper на 127.0.0.1:1237.',false);
        return;
      }
      if(!s.background&&document.hidden){finish();return}
      stop.hidden=false;
      document.body.dataset.hearing='on';
      const stream=await navigator.mediaDevices.getUserMedia({video:false,audio:{echoCancellation:true,noiseSuppression:true}});
      if(!live(s)){release(stream);return}
      s.stream=stream;
      const track=stream.getAudioTracks()[0];
      track.onended=track.onmute=()=>{if(live(s))finish('Микрофон недоступен.')};
      s.context=new AudioContext();
      s.meter=s.context.createAnalyser();
      s.meter.fftSize=2048;
      s.samples=new Float32Array(s.meter.fftSize);
      s.context.createMediaStreamSource(stream).connect(s.meter);
      await s.context.resume();
      if(!live(s))return;
      track.enabled=!speaking;
      show(background.checked&&!s.background?'Фон недоступен. Сворачивание выключит микрофон.':
        'Микрофон включён. Для остановки нажмите кнопку в заголовке.');
      collect(s);
    }catch{if(live(s))finish('Микрофон недоступен.')}
  };
  stop.onclick=()=>finish();
  window.onHearingEnd?.(()=>finish('',false));
  window.addEventListener('pagehide',()=>finish());
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&session&&!session.background)finish()});
  window.addEventListener('audit-speaking',event=>{
    speaking=event.detail===true;
    const s=session;
    if(!s?.stream)return;
    if(speaking){
      s.version++;
      discard(s);
      s.stream.getAudioTracks()[0].enabled=false;
    }else setTimeout(()=>collect(s),500);
  });
  return {reset(){finish();questions.checked=background.checked=false;el('panel').open=false}};
}
