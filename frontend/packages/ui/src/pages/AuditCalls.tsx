import {useEffect,useRef,useState} from 'react';
import {useApp,useRemote} from '../app/context';
import {Header,Panel,ErrorBanner} from '../components/primitives';
import {localDescription,mediaError,MissingRoute,phaseText,timeouts,validTransport,type IceSettings,type Phase} from './auditCallMedia';
import {IncomingAuditCall,type CallContact as Contact} from '../app/IncomingAuditCall';
type Call={id:string;peer:string;incoming:boolean;kind:'audio'|'video';phase:string;expires:string;remoteSdp?:string};
type Status={enabled:boolean;call?:Call|null};
const root='/collective/calls';
type MediaSession={pc:RTCPeerConnection;stream:MediaStream;remote:MediaStream;capture?:MediaStream;shareBusy?:boolean;exchanging:boolean};
const networkError='Не удалось установить связь. Проверьте сеть и перезвоните.';
function stop(stream?:MediaStream){stream?.getTracks().forEach(track=>track.stop())}
function contactName(person?:Contact['person']){
 return [person?.displayName,person?.nickname].find(name=>name?.trim()&&!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(name.trim()))||'Контакт';
}
export function AuditCalls(){
 const {api,preferenceScope}=useApp();
 const status=useRemote(()=>api.request<Status>(root),[api,preferenceScope],2000,true);
 const contacts=useRemote(()=>api.request<Contact[]>('/collective/contacts',{cache:'no-store',redirect:'error'}),[api,preferenceScope],15000,true);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[connection,setConnection]=useState<Phase>('idle'),[muted,setMuted]=useState(false),[cameraOff,setCameraOff]=useState(false);
 const [sharing,setSharing]=useState(false),[shareBusy,setShareBusy]=useState(false);
 const localEl=useRef<HTMLVideoElement>(null),remoteEl=useRef<HTMLMediaElement|null>(null);
 const [needsPlay,setNeedsPlay]=useState(false);
 const active=useRef<MediaSession|null>(null),attempt=useRef<AbortController|null>(null),commandId=useRef(0);
 const call=status.value?.call??null;
 const ready=!!status.value?.enabled&&!status.error;
 function cleanup(){
  attempt.current?.abort();attempt.current=null;
  const m=active.current;active.current=null;
  if(m){
   m.pc.ontrack=null;m.pc.onconnectionstatechange=null;
   stop(m.capture);m.pc.close();stop(m.stream);stop(m.remote);
  }
  if(localEl.current)localEl.current.srcObject=null;
  if(remoteEl.current)remoteEl.current.srcObject=null;
 }
 function reset(){
  cleanup();setNeedsPlay(false);setConnection('idle');setMuted(false);setCameraOff(false);setSharing(false);setShareBusy(false);
 }
 useEffect(()=>{
  setBusy(false);setError('');
  return ()=>{commandId.current++};
 },[api,preferenceScope]);
 useEffect(()=>{
  reset();
  if(call?.id)setError('');
  return cleanup;
 },[api,preferenceScope,call?.id,ready]);
 function fail(message:string){
  if(!call||!attempt.current)return;
  reset();setError(message);
  // A second offer would be rejected. Release the single-use call on both sides.
  void command('/'+call.id+'/end',undefined,true);
 }
 useEffect(()=>{
  const timeout=timeouts[connection],session=attempt.current;
  if(!timeout||!session)return;
  const timer=window.setTimeout(()=>{
   if(session.signal.aborted)return;
   fail(connection==='permission'?'Время ожидания разрешения истекло. Перезвоните и подтвердите доступ.':
    connection==='waiting'?'Собеседник не подключился за минуту. Попробуйте перезвонить.':networkError);
  },timeout);
  return ()=>clearTimeout(timer);
 },[connection,call?.id]);
 async function stopShare(m:MediaSession){
  if(active.current!==m||m.shareBusy||!m.capture)return;
  const capture=m.capture;m.shareBusy=true;setShareBusy(true);
  capture.getTracks().forEach(t=>t.stop()); // Stop immediately, even if renegotiation fails.
  try{
   const sender=m.pc.getSenders().find(x=>x.track===capture.getVideoTracks()[0]);
   const camera=m.stream.getVideoTracks()[0];
   if(!sender||!camera||camera.readyState!=='live')throw Error('Камера недоступна.');
   camera.enabled=false;
   await sender.replaceTrack(camera);
   if(active.current===m&&localEl.current)localEl.current.srcObject=m.stream;
  }catch{
   if(active.current===m)fail('Не удалось восстановить видеозвонок. Перезвоните.')
  }finally{
   m.capture=undefined;m.shareBusy=false;
   if(active.current===m){setSharing(false);setShareBusy(false);setCameraOff(true)}
   else if(!active.current){setSharing(false);setShareBusy(false)}
  }
 }
 async function startShare(){
  const m=active.current;
  if(!ready||call?.kind!=='video'||!m||m.capture||m.shareBusy||m.pc.connectionState!=='connected'||!navigator.mediaDevices?.getDisplayMedia)return;
  const camera=m.stream.getVideoTracks()[0],sender=m.pc.getSenders().find(x=>x.track===camera);
  if(!camera||!sender)return;
  m.shareBusy=true;setShareBusy(true);setError('');
  let capture:MediaStream|undefined;
  try{
   capture=await navigator.mediaDevices.getDisplayMedia({video:{frameRate:{ideal:15,max:30}},audio:false});
   if(active.current!==m){capture.getTracks().forEach(t=>t.stop());return}
   const track=capture.getVideoTracks()[0];
   if(!track||track.readyState!=='live')throw Error('Источник демонстрации недоступен.');
   // Keep the camera disabled after sharing; resumption always requires user action.
   camera.enabled=false;setCameraOff(true);m.capture=capture;
   await sender.replaceTrack(track);
   if(active.current!==m){capture.getTracks().forEach(t=>t.stop());return}
   if(localEl.current)localEl.current.srcObject=capture;
   setSharing(true);
   track.addEventListener('ended',()=>void stopShare(m),{once:true});
  }catch{
   capture?.getTracks().forEach(t=>t.stop());
   if(active.current===m){m.capture=undefined;setError('Не удалось начать демонстрацию. Проверьте разрешение на показ экрана.')}
  }finally{
   m.shareBusy=false;
   if(active.current===m){
    setShareBusy(false);
    if(m.capture?.getVideoTracks()[0]?.readyState==='ended')void stopShare(m);
   }
  }
 }
 async function command(path:string,body?:unknown,quiet=false){
  if(busy)return;
  const id=++commandId.current;
  setBusy(true);if(!quiet)setError('');
  try{
   await api.request(root+path,{method:'POST',...(body===undefined?{}:{body:JSON.stringify(body)})});
  }catch{
   if(commandId.current===id&&!quiet)setError(path.endsWith('/end')?'Связь отключена на этом устройстве. Проверьте, завершился ли звонок.':'Звонок недоступен. Возможно, собеседник занят.');
  }finally{
   if(commandId.current===id){setBusy(false);status.reload()}
  }
 }
 async function send(pc:RTCPeerConnection,id:string,incoming:boolean,signal:AbortSignal){
  const description=await localDescription(pc,incoming,signal);
  await api.request(root+'/'+id+'/signal',{method:'POST',signal,body:JSON.stringify(description)});
  if(!signal.aborted)status.reload();
 }
 async function startPlayback(m:MediaSession){
  const element=remoteEl.current;
  if(!element||active.current!==m)return;
  // Attaching an empty MediaStream can leave audio-only calls at HAVE_NOTHING.
  if(element.srcObject!==m.remote)element.srcObject=m.remote;
  try{
   await element.play();
   if(active.current===m)setNeedsPlay(false);
  }catch{
   if(active.current===m&&element.paused)setNeedsPlay(true);
  }
 }
 async function join(){
  if(busy||!ready||!call||call.phase!=='accepted'||attempt.current)return;
  const controller=new AbortController(),{signal}=controller;
  attempt.current=controller;setError('');setConnection('preparing');
  let stream:MediaStream|undefined;
  try{
   if(!navigator.mediaDevices?.getUserMedia||!window.RTCPeerConnection){
    fail('На этом устройстве нет доступа к звонкам. Проверьте настройки приложения.');return;
   }
   const ice=await api.request<IceSettings>(root+'/'+call.id+'/ice',{method:'POST',signal});
   if(signal.aborted)return;
   if(!validTransport(ice)){fail('Сервер звонков недоступен. Попробуйте позже.');return}
   setConnection('permission');
   // Browsers cannot dismiss their permission prompt programmatically.
   try{stream=await navigator.mediaDevices.getUserMedia({audio:true,video:call.kind==='video'})}
   catch(e){if(!signal.aborted)fail(mediaError(e));return}
   if(signal.aborted){stop(stream);return}
   const pc=new RTCPeerConnection({iceServers:ice.iceServers,iceTransportPolicy:ice.iceTransportPolicy});
   const remote=new MediaStream(),m={pc,stream,remote,exchanging:false};
   active.current=m;
   if(localEl.current&&call.kind==='video')localEl.current.srcObject=stream;
   pc.ontrack=event=>{
    if(active.current!==m||remote.getTracks().some(track=>track.id===event.track.id))return;
    remote.addTrack(event.track);
    if(remote.getTracks().length===1)void startPlayback(m);
   };
   pc.onconnectionstatechange=()=>{
    if(active.current!==m)return;
    const state=pc.connectionState;
    if(state==='failed'||state==='closed')fail(networkError);
    else if(state!=='new')setConnection(state);
   };
   for(const track of stream.getTracks())pc.addTrack(track,stream);
   // Either party may explicitly allow media first. Only the caller makes an offer.
   if(call.incoming){setConnection('waiting');return}
   setConnection('connecting');
   await send(pc,call.id,false,signal);
   if(active.current===m&&!m.exchanging)setConnection('waiting');
  }catch(e){
   if(!signal.aborted){if(!active.current)stop(stream);fail(e instanceof MissingRoute?e.message:networkError)}
  }
 }
 useEffect(()=>{
  const m=active.current,signal=attempt.current?.signal;
  if(!ready||!m||!signal||m.exchanging||!call?.remoteSdp)return;
  m.exchanging=true;setConnection('connecting');
  const {id,incoming,remoteSdp}=call;
  void (async()=>{
   try{
    await m.pc.setRemoteDescription({type:incoming?'offer':'answer',sdp:remoteSdp});
    if(incoming&&!signal.aborted)await send(m.pc,id,true,signal);
   }catch(e){if(!signal.aborted)fail(e instanceof MissingRoute?e.message:networkError)}
  })();
 },[call?.id,call?.remoteSdp,ready,connection]);
 const name=contactName(contacts.value?.find(x=>x.person.id===call?.peer)?.person);
 const issue=error||(status.error?'Не удалось проверить состояние звонка.':contacts.error?'Не удалось обновить контакты.':'');
 const devices=call?.kind==='video'?'камеру и микрофон':'микрофон';
 return <>
  <Header title="Звонки Audit" description="Личные аудио- и видеозвонки с подтверждёнными контактами."/>
  <ErrorBanner text={issue}/>
  {ready&&call?.incoming&&call.phase==='ringing'&&<IncomingAuditCall call={call} contacts={contacts.error?null:contacts.value} busy={busy}
   accept={()=>void command('/'+call.id+'/accept')} decline={()=>{reset();void command('/'+call.id+'/end')}}/>}
  <Panel title="Соединение">
   <p className="footnote">Микрофон и камера включаются только с вашего разрешения. При прямом соединении собеседнику может быть виден ваш сетевой адрес. Не закрывайте страницу во время звонка.</p>
   {!ready?<p>{status.loading?'Проверка доступности…':'Звонки отключены или сервер недоступен.'}</p>:call?.incoming&&call.phase==='ringing'?null:call?<div className="stack">
    <h3>{call.incoming?'Входящий':'Исходящий'} {call.kind==='video'?'видеозвонок':'аудиозвонок'} · {name}</h3>
    <p role="status">{call.phase==='ringing'?'Ожидаем ответа…':phaseText[connection]}</p>
    {call.phase==='accepted'&&<>
     {connection==='idle'&&<button className="btn" disabled={busy} onClick={()=>void join()}>Подключить {devices}</button>}
     <div className={call.kind==='video'?'two-col':'stack'} hidden={!active.current}>
      {call.kind==='video'?<>
       <video aria-label="Ваше видео" ref={localEl} autoPlay playsInline muted style={{width:'100%',maxHeight:220}}/>
       <video aria-label="Собеседник" ref={el=>{remoteEl.current=el}} autoPlay playsInline controls style={{width:'100%',maxHeight:220}}/>
      </>:<audio aria-label="Собеседник" ref={el=>{remoteEl.current=el}} autoPlay controls style={{width:'100%'}}/>}
     </div>
     {needsPlay&&active.current&&<button className="btn" onClick={()=>{if(active.current)void startPlayback(active.current)}}>Включить звук собеседника</button>}
     {active.current&&<><button className="btn secondary" onClick={()=>{const next=!muted;active.current?.stream.getAudioTracks().forEach(t=>t.enabled=!next);setMuted(next)}}>{muted?'Включить микрофон':'Выключить микрофон'}</button>
     {call.kind==='video'&&<><button className="btn secondary" disabled={sharing||shareBusy} onClick={()=>{const next=!cameraOff;active.current?.stream.getVideoTracks().forEach(t=>t.enabled=!next);setCameraOff(next)}}>{cameraOff?'Включить камеру':'Выключить камеру'}</button>
     {sharing?<div role="status" className="stack"><strong>Демонстрация экрана активна</strong><button className="btn" disabled={shareBusy} onClick={()=>{const m=active.current;if(m)void stopShare(m)}}>Остановить демонстрацию</button></div>:<><button className="btn secondary" disabled={shareBusy||connection!=='connected'||!navigator.mediaDevices?.getDisplayMedia} onClick={()=>void startShare()}>Поделиться экраном</button><p className="footnote">Выберите окно или экран в системном диалоге. Звук экрана не передаётся, камера после завершения остаётся выключенной. Если браузер не поддерживает захват, кнопка недоступна.</p></>}</>}</>}
    </>}
    <button className="btn secondary" onClick={()=>{reset();void command('/'+call.id+'/end')}} disabled={busy}>Завершить</button>
   </div>:<p>Нет активных звонков.</p>}
  </Panel>
  <Panel title="Позвонить контакту">
   {(contacts.value??[]).filter(x=>x.status==='accepted').map(x=><div className="row-actions" key={x.person.id}><span>{contactName(x.person)}</span>
    <button className="btn secondary" disabled={!ready||!!call||busy} onClick={()=>void command('',{peer:x.person.id,kind:'audio'})}>Позвонить</button>
    <button className="btn secondary" disabled={!ready||!!call||busy} onClick={()=>void command('',{peer:x.person.id,kind:'video'})}>Видео</button></div>)}
  </Panel>
 </>;
}
