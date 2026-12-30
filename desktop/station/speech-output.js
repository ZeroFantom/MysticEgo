import {followSpeech,followUtterance} from './speech-analyser.mjs';
// Only the live personal conversation emits audit-reply. History, login and
// opening the controls never start synthesis or select a remote provider.
export function mountSpeechOutput(api,t){
  const element=name=>document.getElementById('voice-'+name);
  const panel=element('output'),mode=element('mode'),toggle=element('toggle');
  const status=element('status'),info=element('info');
  const synth=window.speechSynthesis;
  let owner=null,visible=false,config={},enabled=false,pending=false,epoch=0;
  let playback=null,chatMode='online';
  const ready=()=>visible&&owner!==null&&panel.open&&!document.hidden;
  const languageCode=()=>(document.documentElement.lang||navigator.language).split('-')[0].toLowerCase();
  function localVoice(){
    const language=languageCode();
    const voices=synth?.getVoices().filter(v=>v.localService===true)??[];
    return voices.find(v=>v.lang.split('-')[0]===language)??voices.find(v=>v.default)??voices[0];
  }
  function controls(){
    for(const option of mode.options)option.disabled=option.value!=='system'&&!config[option.value];
    const voice=ready()&&localVoice();
    const hints={
      system:voice?t('Голос на этом ПК')+' · '+voice.name+' ('+voice.lang+')':t('Локальный голос не найден. Установите голос в настройках системы или выберите другой источник.'),
      espeak:'eSpeak NG · '+t('Голос на этом ПК')+' · '+languageCode().toUpperCase(),
      local:t('Только локальный сервер на этом ПК.'),
      orchestra:t('Один ответ расходует одну единицу пакета.')+' '+(config.orchestra||''),
      cloud:t('Текст новых ответов будет передан провайдеру. Возможна плата.')+' '+(config.cloud||'')
    };
    info.textContent=hints[mode.value];
    mode.disabled=pending||enabled;
    toggle.textContent=t(enabled?'Отключить':'Включить');
    toggle.disabled=pending||!ready()||(!enabled&&!(mode.value==='system'?voice:config[mode.value]));
  }
  const speaking=detail=>window.dispatchEvent(new CustomEvent('audit-speaking',{detail}));
  function stop(){
    const current=playback;
    if(!current)return;
    playback=null;
    clearTimeout(current.timer);
    if(current.utterance)synth.cancel();
    if(current.audio)current.audio.pause();
    current.stopMotion?.();
    if(current.url)URL.revokeObjectURL(current.url);
    speaking(false);
  }
  function disable(message=''){
    epoch++;
    if(pending||enabled)void api['tts-disable'](owner).catch(()=>{});
    enabled=pending=false;
    stop();
    status.textContent=t(message);
    controls();
  }
  function reset(){
    disable();
    panel.open=false;
    mode.value='system';
    config={};
    info.textContent='';
  }
  panel.ontoggle=async()=>{
    if(!ready()){reset();return}
    const ticket=++epoch;
    controls();
    try{
      const data=await api['tts-options'](owner);
      if(ticket!==epoch||!ready())return;
      config=data||{};
      if(!localVoice()){
        if(config.espeak)mode.value='espeak';
        else if(config.local)mode.value='local';
      }
      controls();
    }catch{if(ticket===epoch)status.textContent=t('Параметры серверов недоступны.')}
  };
  mode.onchange=()=>disable();
  synth?.addEventListener('voiceschanged',()=>{
    if(!ready())return;
    if(mode.value==='system'&&enabled&&!localVoice())disable('Локальный голос недоступен.');
    else controls();
  });
  toggle.onclick=async()=>{
    if(!ready()||pending)return;
    if(enabled){disable();return}
    const ticket=++epoch;
    pending=true;
    controls();
    try{
      const allowed=mode.value==='system'?!!localVoice()&&await api['tts-enable']('system',owner):mode.value==='espeak'
        ?await api['tts-enable']('espeak',owner,languageCode())
        :await api['tts-enable'](mode.value,owner);
      if(ticket!==epoch||!ready())return;
      pending=false;
      enabled=allowed===true;
      status.textContent=t(enabled?'Включено для новых ответов до выхода из диалога.':'Озвучивание отключено.');
      controls();
    }catch{if(ticket===epoch)disable('Не удалось включить озвучивание.')}
  };
  window.addEventListener('audit-reply',async({detail})=>{
    if(!ready()||!enabled||detail?.generation!==owner||!detail.text?.trim())return;
    stop();
    const current=playback={};
    const done=()=>{
      if(playback!==current)return;
      stop();
      status.textContent=t('Включено для новых ответов до выхода из диалога.');
    };
    const failed=()=>{
      if(playback===current)disable('Не удалось озвучить ответ. Озвучивание отключено.');
    };
    current.timer=setTimeout(failed,240000);
    speaking(true);
    status.textContent=t('Озвучиваю ответ…');
    try{
      // Main chooses the fresh response. No text, key or URL crosses this IPC request.
      const data=await api['tts-speak'](owner);
      if(playback!==current)return;
      if(data.error==='package-empty'){disable('Нет единиц озвучивания. Пакеты доступны в разделе «Учётная запись».');return}
      if(data.error==='package-disabled'){disable('Озвучивание Orchestra недоступно.');return}
      if(data.error==='too-long'){disable('Ответ слишком длинный для озвучивания.');return}
      if(mode.value==='system'){
        if(data.system!==true){failed();return}
        const voice=localVoice();
        if(!voice){failed();return}
        if(detail.text.length>4096){disable('Ответ слишком длинный для озвучивания.');return}
        const utterance=current.utterance=new SpeechSynthesisUtterance(detail.text);
        utterance.voice=voice;
        utterance.lang=voice.lang;
        if(Number.isSafeInteger(data.playbackTicket)){
          const generation=owner,ticket=data.playbackTicket;
          current.stopMotion=followUtterance(utterance,(level,shape)=>api['tts-frame'](generation,ticket,level,shape));
        }
        utterance.onend=done;
        utterance.onerror=failed;
        synth.speak(utterance);
        return;
      }
      current.url=URL.createObjectURL(new Blob([data.bytes],{type:data.mime}));
      const audio=current.audio=new Audio(current.url);
      audio.onended=done;
      audio.onerror=failed;
      await audio.play();
      if(playback===current&&Number.isSafeInteger(data.playbackTicket)){
        const generation=owner,ticket=data.playbackTicket;
        current.stopMotion=followSpeech(audio,(level,shape)=>api['tts-frame'](generation,ticket,level,shape));
      }
    }catch{failed()}
  });
  document.addEventListener('visibilitychange',()=>{if(document.hidden)reset()});
  window.addEventListener('pagehide',reset);
  window.addEventListener('audit-speech-stop',()=>disable());
  return {
    visible(value){visible=value;if(!visible)reset()},
    bind(generation,mode='online'){
      if(generation===owner&&mode===chatMode)return;
      chatMode=mode;
      reset();
      owner=generation;
      panel.hidden=owner===null;
    }
  };
}
