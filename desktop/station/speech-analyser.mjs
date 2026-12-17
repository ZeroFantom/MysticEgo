// Approximate mouth aperture from RMS. Coarse spectral bands vary the shape
// between vowels. No phoneme recognition, microphone or audio export.
export function speechFrame(wave,spectrum,sampleRate){
  let energy=0;
  for(const sample of wave)energy+=sample*sample;
  const level=Math.min(15,Math.round(52*Math.sqrt(energy/wave.length)));
  if(!level)return [0,0];
  const power=[0,0,0,0];
  for(let i=1;i<spectrum.length;i++){
    const hz=i*sampleRate/(2*spectrum.length);
    if(hz>4000)break;
    if(hz>=120)power[hz<450?0:hz<950?1:hz<1750?2:3]+=spectrum[i]**2;
  }
  const [low,mid,upper,high]=power;
  // Indices of aa, ih, ou, ee, oh. Only two bounded integers leave the renderer.
  const shape=high>mid+upper?(low>mid?3:1):low>mid*1.6?2:upper>mid?4:0;
  return [level,shape];
}

export function followSpeech(audio,deliver,Context=globalThis.AudioContext){
  let stopped=false,context,source,analyser,timer;
  const emit=(level,shape)=>{try{Promise.resolve(deliver(level,shape)).catch(()=>{})}catch{}};
  async function start(){
    if(!Context)return;
    try{
      context=new Context();
      if(context.state!=='running')await context.resume();
      if(stopped||context.state!=='running')return;
      analyser=context.createAnalyser();
      analyser.fftSize=2048;
      analyser.smoothingTimeConstant=.35;
      const wave=new Float32Array(analyser.fftSize),spectrum=new Uint8Array(analyser.frequencyBinCount);
      source=context.createMediaElementSource(audio);
      source.connect(context.destination);
      source.connect(analyser);
      timer=setInterval(()=>{
        if(stopped||audio.paused||audio.ended)return;
        analyser.getFloatTimeDomainData(wave);
        analyser.getByteFrequencyData(spectrum);
        emit(...speechFrame(wave,spectrum,context.sampleRate));
      },100);
    }catch{/* Playback is independent of animation support. */}
  }
  void start();
  return ()=>{
    if(stopped)return;
    stopped=true;
    clearInterval(timer);
    emit(-1,0);
    source?.disconnect();analyser?.disconnect();
    void context?.close().catch(()=>{});
  };
}

// SpeechSynthesisUtterance exposes timing, not PCM. Estimate vowel shapes
// locally and re-align at each real word boundary reported by the OS voice.
// Engines without boundaries follow the same approximate sequence from start.
export function followUtterance(utterance,deliver){
  let timer,started=false,stopped=false,paused=false,index=0,close=false;
  const text=utterance.text.slice(0,4096).toLowerCase();
  const vowels=['aая','iиы','uую','eеэ','oоё'];
  const emit=(level,shape)=>{try{Promise.resolve(deliver(level,shape)).catch(()=>{})}catch{}};
  function next(){
    if(!started||stopped||paused)return;
    if(close){close=false;emit(2,0);return}
    if(index>=text.length){clearInterval(timer);emit(0,0);return}
    for(let n=0;n<6&&index<text.length;n++){
      const ch=text[index++];
      if(/[.!?,:;…]/.test(ch)){emit(0,0);return}
      const shape=vowels.findIndex(group=>group.includes(ch));
      if(shape>=0){close=true;emit([13,7,9,10,12][shape],shape);return}
    }
    emit(4,0);
  }
  function align(position){
    if(stopped||!Number.isSafeInteger(position)||position<0||position>=text.length)return;
    index=position;
    close=false;
    clearInterval(timer);
    timer=setInterval(next,105);
  }
  utterance.onstart=()=>{
    if(stopped||started)return;
    started=true;align(0);next();
  };
  utterance.onboundary=event=>{
    if(started&&!stopped&&event.charIndex>0)align(event.charIndex);
  };
  utterance.onpause=()=>{if(started&&!stopped){paused=true;emit(0,0)}};
  utterance.onresume=()=>{paused=false};
  return ()=>{
    if(stopped)return;
    stopped=true;
    clearInterval(timer);
    utterance.onstart=utterance.onboundary=utterance.onpause=utterance.onresume=null;
    emit(-1,0);
  };
}
