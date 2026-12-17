// The personal chat has its own in-memory context. Never borrow the Orchestra
// token or history, and never retry a local prompt through a network provider.
import {request as httpRequest} from 'node:http';

const unavailable='Запустите сервер LM Studio на этом ПК (порт 1234).';
const unloaded='Загрузите языковую модель в LM Studio.';
const invalid='LM Studio не вернула ответ. Проверьте модель.';
const deadline='LM Studio не ответила вовремя.';
const system='Ты персональный ассистент MysticEgo. Отвечай на языке пользователя. У тебя нет доступа к приложениям или командам ОС. '+
  'Последней отдельной строкой добавь метку [[avatar:жест:эмоция]], например [[avatar:wave:happy]]. '+
  'Жест: wave, nod, sit, dance, listen, idle, think, celebrate, shrug, stretch, crawl, point, press. '+
  'Эмоция: happy, neutral, surprised, sad. Это только анимация. /no_think';
const cue=/^\[\[avatar:(wave|nod|sit|dance|listen|idle|think|celebrate|shrug|stretch|crawl|point|press):(happy|neutral|surprised|sad)\]\]$/;

// Fixed IP and port. No environment proxy, redirection or renderer-selected endpoint.
async function exchange(request, path, signal, data) {
  const response=await new Promise((resolve,reject)=>{
    const req=request({
      host:'127.0.0.1',port:1234,agent:false,method:data?'POST':'GET',path,signal,
      headers:data?{'Content-Type':'application/json'}:{}
    },resolve);
    req.once('error',reject);
    req.end(data&&JSON.stringify(data));
  });
  const limit=512*1024;
  if(response.statusCode!==200||Number(response.headers['content-length'])>limit||
    !/^application\/json(?:\s*;|$)/i.test(response.headers['content-type']??'')){
    response.destroy();
    if(!data&&[404,405,501].includes(response.statusCode))return null;
    throw Error(invalid);
  }
  const chunks=[];
  let size=0;
  for await(const chunk of response){
    if((size+=chunk.length)>limit)throw Error(invalid);
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

// Same loaded-model semantics as shared/LocalModels.cs. Listing a downloaded
// model on /v1/models alone does not mean that it is ready for inference.
async function activeModel(request, signal) {
  const native=await exchange(request,'/api/v1/models',signal);
  let entries;
  if(Array.isArray(native?.models)){
    entries=native.models.filter(m=>m?.type==='llm'&&Array.isArray(m.loaded_instances))
      .flatMap(m=>m.loaded_instances.map(i=>({id:i?.id,key:m.key})));
  }else{
    const previous=await exchange(request,'/api/v0/models',signal);
    if(Array.isArray(previous?.data)&&(!previous.data.length||previous.data.some(m=>m?.type))){
      entries=previous.data.filter(m=>['llm','vlm'].includes(m?.type)&&m.state==='loaded').map(m=>({id:m.id,key:m.id}));
    }else{
      const compat=await exchange(request,'/v1/models',signal);
      entries=Array.isArray(compat?.data)?compat.data.filter(m=>m?.id==='local-model'):[];
    }
  }
  entries=entries.filter(m=>typeof m.id==='string'&&m.id.trim()&&m.id.length<=256&&!/[\x00-\x1f\x7f]/.test(m.id));
  const choice=entries.find(m=>/(?:^|\/)qwen3-1\.7b(?:-gguf)?(?:\/|$)/i.test(m.key))??
    entries.find(m=>m.id==='local-model')??entries[0];
  return choice?.id;
}

function messages(history,text) {
  // Keep the same whole-turn history budget as AssistantConversations.Context.
  let start=history.length,budget=3800;
  while(start>=2&&history.length-start<10){
    budget-=history[start-2].text.length+history[start-1].text.length;
    if(budget<0)break;
    start-=2;
  }
  return [{role:'system',content:system},
    ...history.slice(start).map(m=>({role:m.role,content:m.text})),{role:'user',content:text}];
}

function parse(content) {
  if(typeof content!=='string')throw Error(invalid);
  const raw=content.replace(/^\s*<think>[\s\S]*?<\/think>\s*/i,'');
  const index=raw.search(/\[\[avatar/i);
  const text=(index<0?raw:raw.slice(0,index)).trim().slice(0,4096);
  if(!text||/^<think>/i.test(text))throw Error(invalid);
  const match=index>0&&raw[index-1]==='\n'&&raw.length-index<=48&&cue.exec(raw.slice(index).trimEnd());
  return {text,avatar:match?{motion:match[1],mood:match[2]}:{motion:'idle',mood:'neutral'}};
}

export async function localReply({history,text,signal,check},request=httpRequest) {
  let model;
  const scan=AbortSignal.any([signal,AbortSignal.timeout(5000)]);
  try{model=await activeModel(request,scan)}
  catch(error){
    if(scan.aborted)throw Error(deadline);
    throw Error(error?.code==='ECONNREFUSED'?unavailable:invalid);
  }
  check(); // Revocation or switching back to the shared chat must also prevent POST.
  if(!model)throw Error(unloaded);
  try{
    const response=await exchange(request,'/v1/chat/completions',signal,
      {model,messages:messages(history,text),stream:false,max_tokens:1024});
    const message=response?.choices?.[0]?.message;
    if(message?.role!=='assistant'||message.function_call||
      (message.tool_calls!=null&&(!Array.isArray(message.tool_calls)||message.tool_calls.length)))throw Error(invalid);
    return parse(message.content);
  }catch{throw Error(signal.aborted?deadline:invalid)}
}
