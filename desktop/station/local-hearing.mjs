// The listener knows only the fixed, local speech recognizer. Account tokens
// and the Orchestra URL never reach the transcription endpoint.
const origin='http://127.0.0.1:1237';
const wake=/^(?:мистик(?:[ -]?эго)?|mystic(?:[ -]?ego)?|小秘|미스틱)(?:[\s\p{P}]+|$)/iu;
const question=/^(?:что|когда|где|како[йяе]|как|зачем|кто|почему|сколько|откуда|куда|который|what|when|where|why|which|who|how)(?:\s|$)|^(?:怎么|哪里|什么|为什么|如何|어떻게|언제|왜|무엇)/iu;
const sensitive=/парол|пин[ -]?код|код (?:из|для|подтверж)|номер карт|секрет|токен|password|passcode|secret|token|one.time code|credit card|验证码|密码|비밀번호|인증번호|https?:|@|(?:\d[ -]?){4}/iu;

// Discard the whole utterance if it contains other sentences, rather than
// forwarding a conversation or trying to infer where it should be cropped.
export function addressedPrompt(raw,questions=false){
  if(typeof raw!=='string'||raw.length>320||/[\r\n\p{Cf}]/u.test(raw)||sensitive.test(raw))return '';
  const line=raw.trim();
  const named=wake.test(line);
  if(!named&&!(questions===true&&line.length<=120&&question.test(line)&&/[?？]$/.test(line)))return '';
  const text=line.replace(wake,'').trim();
  return text.length>=2&&/[\p{L}]/u.test(text)&&!/[?!.。？！].*?[\p{L}\p{N}]/u.test(text)?text:'';
}

async function readJson(response,limit){
  if(!response.ok||!response.headers.get('content-type')?.startsWith('application/json')||!response.body)throw Error();
  const chunks=[];
  let size=0;
  for await(const part of response.body){
    size+=part.byteLength;
    if(size>limit)throw Error();
    chunks.push(part);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export function createHearing({allowed,authorize,confirm,indicator,request=fetch,now=Date.now,mode=()=>'online'}){
  let current=null;
  function stop(){
    const previous=current;
    current=null;
    previous?.controller.abort();
    previous?.indicator?.close();
  }
  function permitted(session){
    return !!session&&session===current&&session.mode===mode()&&!session.controller.signal.aborted&&allowed(session.generation);
  }
  async function connect(session,route,body){
    const signal=AbortSignal.any([AbortSignal.timeout(body?15000:2400),session.controller.signal]);
    const response=await request(origin+route,{method:body?'POST':'GET',body,signal,
      credentials:'omit',cache:'no-store',redirect:'error'});
    return readJson(response,body?32768:1024);
  }
  return {
    stop,
    get engaged(){return current!==null},
    get active(){return permitted(current)&&current.ready},
    get inBackground(){return this.active&&current.indicator?.active()===true},
    async start(generation,questions,background=false,expected='online'){
      if(current||expected!==mode()||!Number.isSafeInteger(generation)||!allowed(generation))return 'denied';
      const session=current={generation,mode:expected,controller:new AbortController(),ready:false,busy:false,
        next:0,questions:questions===true};
      try{
        if(!await authorize(generation)||!permitted(session))return 'denied';
        const health=await connect(session,'/health');
        if(health?.status!=='ready')return 'unavailable';
        if(!permitted(session)||!await confirm(session.questions,background===true,session.mode)||!permitted(session))return 'cancelled';
        if(background===true)session.indicator=indicator?.();
        session.ready=true;
        return session.indicator?.active()?'background':'ready';
      }catch{return 'unavailable'}
      finally{if(current===session&&!session.ready)stop()}
    },
    async hear(generation,bytes,expected='online'){
      const session=current;
      if(!permitted(session)||expected!==session.mode||!session.ready||session.generation!==generation||
         !(bytes instanceof Uint8Array)||bytes.length<4||bytes.length>512*1024||
         ![0x1a,0x45,0xdf,0xa3].every((v,i)=>bytes[i]===v))return null;
      if(session.busy||now()<session.next)return '';
      session.busy=true;
      try{
        const data=new FormData();
        data.append('file',new Blob([bytes],{type:'audio/webm'}),'utterance.webm');
        const result=await connect(session,'/v1/audio/transcriptions',data);
        if(!permitted(session))return null;
        const text=addressedPrompt(result?.text,session.questions);
        if(!text)return '';
        if(!await authorize(generation)||!permitted(session))return null;
        session.next=now()+(session.questions?30000:8000);
        return text;
      }catch{return null}
      finally{session.busy=false}
    }
  };
}
