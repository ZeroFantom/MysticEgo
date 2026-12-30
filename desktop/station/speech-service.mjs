// Main process only. The renderer cannot supply an upstream address, credentials,
// model, destination or text. Only a fresh assistant response can be redeemed.
function packageOrigin(session){
  try{
    const url=new URL(session?.central);
    if(url.protocol==='https:'&&!url.username&&!url.password&&url.pathname==='/'&&!url.search&&!url.hash)
      return url.origin;
  }catch{}
  return null;
}
const invalid=()=>new Error('Синтез речи недоступен. Проверьте настройки.');
const label=/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,119}$/;

function provider(env,kind){
  const prefix='MYSTICEGO_AUDIT_TTS_'+kind.toUpperCase()+'_';
  const address=env[prefix+'URL'];
  const key=env[prefix+'KEY']??'';
  const model=env[prefix+'MODEL']||'tts-1',voice=env[prefix+'VOICE']||'alloy';
  if(!address||address.length>512||!label.test(model)||!label.test(voice)||
      key.length>1024||/[^!-~]/.test(key))return null;
  let url;
  try{url=new URL(address)}catch{return null}
  if(url.pathname!=='/v1/audio/speech'||url.username||url.password||url.search||url.hash)return null;
  const loopback=['127.0.0.1','[::1]'].includes(url.hostname);
  if(kind==='local'){
    if(!loopback||!['http:','https:'].includes(url.protocol))return null;
  }else if(!key||url.protocol!=='https:'||loopback||!url.hostname.includes('.')||
      !/^[a-z0-9.-]+\.[a-z]+$/i.test(url.hostname)||/\.(?:localhost|local)$/i.test(url.hostname))return null;
  return {url:url.href,origin:url.origin,model,voice,key};
}

async function renderAudio(settings,message,signal,request){
  const media=settings.package?['audio/mpeg']:['audio/mpeg','audio/wav','audio/x-wav'];
  const maxBytes=(settings.package?5:8)*1024*1024;
  const headers={'Content-Type':'application/json','Accept':media.join(', ')};
  if(settings.key)headers.Authorization='Bearer '+settings.key;
  const result=await request(settings.url,{method:'POST',headers,signal,redirect:'error',
    cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',
    body:JSON.stringify(settings.package?{messageId:message.id}:{input:message.text,model:settings.model,voice:settings.voice,response_format:'mp3'})});
  const mime=result.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if(result.status!==200||result.redirected||!result.body||!media.includes(mime)||
    Number(result.headers.get('content-length'))>maxBytes){
    await result.body?.cancel();
    if(settings.package&&!result.redirected){
      if(result.status===402)return {error:'package-empty'};
      if(result.status===404||result.status===503)return {error:'package-disabled'};
    }
    throw invalid();
  }
  const chunks=[];
  let size=0;
  for await(const chunk of result.body){
    signal.throwIfAborted();
    size+=chunk.byteLength;
    if(size>maxBytes)throw invalid();
    chunks.push(chunk);
  }
  const bytes=Buffer.concat(chunks,size);
  const supported=mime==='audio/mpeg'
    ? bytes.length>=4&&(bytes.subarray(0,3).toString()==='ID3'||bytes[0]===0xff&&(bytes[1]&0xe0)===0xe0)
    : bytes.length>=44&&bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WAVE';
  if(!supported)throw invalid();
  // Copy exactly the audio bytes, never the main-process Buffer allocation pool.
  return {mime:mime==='audio/mpeg'?mime:'audio/wav',bytes:Uint8Array.from(bytes)};
}

export function createSpeechService({env,account,session=()=>null,confirmCloud,request=fetch,offline,onReset}){
  const providers={local:provider(env,'local'),cloud:provider(env,'cloud')};
  let active,reply,inflight,version=0;
  function reset(){
    onReset?.();
    version++;
    active=reply=null;
    inflight?.abort();inflight=null;
  }
  function assertAccount(generation){
    if(!Number.isSafeInteger(generation)||account()!==generation)throw invalid();
  }
  function options(generation){
    assertAccount(generation);
    return {espeak:!!offline?.available(),orchestra:packageOrigin(session()),local:!!providers.local,cloud:providers.cloud?.origin??null};
  }
  async function enable(kind,generation,language){
    assertAccount(generation);
    reset();
    if(kind==='system'){
      active={generation,settings:{system:true}};
      return true;
    }
    if(kind==='espeak'){
      if(typeof language!=='string'||!offline?.available(language))return false;
      active={generation,settings:{offlineLanguage:language}};
      return true;
    }
    if(!['local','cloud','orchestra'].includes(kind))return false;
    const ticket=version,settings=kind==='orchestra'?{package:true,origin:packageOrigin(session())}:providers[kind];
    if(!settings?.origin)return false;
    if(kind!=='local'&&!(await confirmCloud(settings.origin,kind)))return false;
    if(ticket!==version||account()!==generation)return false;
    active={generation,settings};
    return true;
  }
  async function send(sendChat,text,generation){
    const permission=active;
    reply=null;
    const messages=await sendChat(text,generation);
    if(permission&&permission===active&&permission.generation===generation&&account()===generation&&
      messages?.[1]?.role==='assistant'&&typeof messages[1].text==='string'){
      const input=messages[1].text.trim();
      if(input&&permission.settings.system)reply={length:input.length};
      else if(input&&permission.settings.package){
        // Keep only the chat-issued identifier and length. Orchestra resolves
        // the current owner's latest reply and deduplicates charges by ID.
        const id=messages[1].id;
        if(typeof id==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(id))reply={id,length:input.length};
      }else if(input)reply={text:input,length:input.length};
    }
    return messages;
  }
  async function speak(generation){
    assertAccount(generation);
    if(!reply||active?.generation!==generation)throw invalid();
    const message=reply,permission=active;
    reply=null;
    inflight?.abort();
    const controller=new AbortController();
    inflight=controller;
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(25000)]);
    try{
      let settings=permission.settings;
      if(message.length>(settings.package?2000:4096))return {error:'too-long'};
      if(settings.system)return {system:true};
      if(settings.package){
        const auth=session();
        if(packageOrigin(auth)!==settings.origin||!auth?.token||!(auth.expiration>Date.now()))throw invalid();
        settings={...settings,key:auth.token,url:settings.origin+'/api/v1/audit/cloud/speech'};
      }
      const data=settings.offlineLanguage
        ?await offline.speak(message.text,settings.offlineLanguage,signal)
        :await renderAudio(settings,message,signal,request);
      if(permission!==active||signal.aborted||account()!==generation)throw invalid();
      return data;
    }catch{throw invalid()}
    finally{if(inflight===controller)inflight=null}
  }
  function disable(generation){
    if(account()===generation)reset();
  }
  return {options,enable,send,speak,disable,reset};
}
