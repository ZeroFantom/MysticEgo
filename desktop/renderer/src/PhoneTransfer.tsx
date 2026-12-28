import React,{useEffect,useRef,useState} from 'react';
import {encodePose,moods,parsePose,poses,type PhonePose,type TransferBridge,type TransferSession} from './transferProtocol';

type Props={
 bridge:TransferBridge;
 model:string;
 movable:boolean;
 snapshot:()=>Omit<PhonePose,'x'|'y'|'model'|'time'>;
 apply:(pose:PhonePose)=>void;
};

export function PhoneTransfer({bridge,model,movable,snapshot,apply}:Props){
 const [owner,setOwner]=useState<TransferSession|null>(null);
 const [mode,setMode]=useState<'in'|'out'>();
 const [code,setCode]=useState('');
 const [preview,setPreview]=useState<PhonePose>();
 const [accept,setAccept]=useState(false);
 const [message,setMessage]=useState('');
 const [waiting,setWaiting]=useState(false);
 const field=useRef<HTMLTextAreaElement>(null);
 const live=useRef(false);
 useEffect(()=>{
  let closed=false,timer:number|undefined;
  live.current=true;
  const expire=(session:TransferSession)=>{
   if(closed)return;
   const left=session.expires-Date.now();
   if(left<=0){setOwner(null);setCode('');setPreview(undefined);return}
   timer=window.setTimeout(()=>expire(session),Math.min(left,2147483647));
  };
  void bridge.transferSnapshot().then(session=>{
   if(closed||!session)return;
   setOwner(session);
   expire(session);
  }).catch(()=>{});
  return ()=>{closed=true;live.current=false;window.clearTimeout(timer)};
 },[bridge]);

 if(!owner)return null;
 const mismatch=preview&&preview.model!==model;
 const failure='Код уже применён, устарел или сеанс изменился. Проверьте вход и создайте новый код.';
 function edit(value:string){
  setCode(value);setPreview(undefined);setAccept(false);setMessage('');
 }
 async function create(){
  if(waiting)return;
  setWaiting(true);edit('');setMode('out');
  try{
   const position=await bridge.transferSnapshot();
   if(!live.current||!position||position.session!==owner?.session)throw Error();
   const {x,y}=position;
   setCode(encodePose({...snapshot(),time:Date.now(),x,y,model}));
  }catch{setMessage('Не получилось подготовить код. Проверьте вход владельца.')}
  finally{setWaiting(false)}
 }
 async function copy(){
  try{parsePose(code)}catch{setMessage('Код устарел. Нажмите «На телефон» ещё раз.');return}
  field.current?.select();
  try{
   await navigator.clipboard.writeText(code);
   setMessage('Код скопирован. Вставьте его на телефоне в течение двух минут.');
  }catch{setMessage('Код выделен. Скопируйте его с помощью Ctrl+C.')}
 }
 function check(){
  try{setPreview(parsePose(code));setMessage('')}
  catch(error){setMessage((error as Error).message)}
 }
 async function receive(){
  if(waiting||!owner||!preview||(mismatch&&!accept))return;
  setWaiting(true);
  try{
   const pose=parsePose(code);
   if(!await bridge.transferApply(owner.session,pose.time,pose.x,pose.y,movable)||!live.current)throw Error();
   apply(pose);
   edit('');setMode(undefined);
   setMessage('Поза применена на ПК. Проверьте её перед остановкой на телефоне.');
  }catch{setPreview(undefined);setAccept(false);setMessage(failure)}
  finally{setWaiting(false)}
 }

 return <details className="phone-transfer">
  <summary>Перенос между ПК и телефоном</summary>
  <p>Код действует 2 минуты. Персонаж на исходном устройстве останется активным. После проверки его можно остановить вручную.</p>
  <div className="phone-actions">
   <button type="button" disabled={waiting} onClick={()=>void create()}>На телефон</button>
   <button type="button" disabled={waiting} onClick={()=>{edit('');setMode('in')}}>Принять с телефона</button>
  </div>
  {mode&&<label>{mode==='in'?'Вставьте код с телефона':'Состояние персонажа'}
   <textarea ref={field} rows={3} value={code} readOnly={mode==='out'||waiting} spellCheck={false}
    autoComplete="off" autoCapitalize="off" onChange={event=>edit(event.currentTarget.value)}
    onFocus={event=>{if(mode==='out')event.currentTarget.select()}}/>
  </label>}
  {mode==='out'&&code&&<button type="button" onClick={()=>void copy()}>Копировать код</button>}
  {mode==='in'&&!preview&&<button type="button" disabled={!code||waiting} onClick={check}>Проверить код</button>}
  {preview&&<>
   <p>{poses[preview.motion]} · {moods[preview.mood]} · {preview.playing?'движение':'пауза'} · {preview.bpm} уд/мин</p>
   <p>{movable?'Положение на экране ПК '+preview.x/10+'% × '+preview.y/10+'%.':'Положение окна не изменится.'} Масштаб {preview.scale/10}% сохранится для телефона.</p>
   {mismatch&&<label className="phone-consent">
    <input type="checkbox" checked={accept} disabled={waiting} onChange={event=>setAccept(event.currentTarget.checked)}/>
    Модели различаются. Согласен использовать открытую на ПК модель.
   </label>}
   <button type="button" disabled={waiting||Boolean(mismatch&&!accept)}
    onClick={event=>{if(event.isTrusted)void receive()}}>Применить на ПК</button>
  </>}
  {message&&<p role="status">{message}</p>}
 </details>;
}
