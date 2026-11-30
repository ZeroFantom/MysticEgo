import {useEffect,useRef,useState} from 'react';
import {useApp,useRemote} from '../app/context';
import {Header,Panel,ErrorBanner} from '../components/primitives';
type Contact={status:string;person:{id:string;displayName:string;nickname:string}};
type Call={id:string;peer:string;incoming:boolean;kind:'audio'|'video';phase:string;expires:string;remoteSdp?:string};
type Status={enabled:boolean;call?:Call|null};
type IceSettings={iceTransportPolicy:'all'|'relay';iceServers:RTCIceServer[];expiresAt?:string|null};
const root='/collective/calls';
async function gather(pc:RTCPeerConnection){
 if(pc.iceGatheringState==='complete')return;
 await new Promise<void>((resolve,reject)=>{
  const done=()=>{clearTimeout(timer);pc.removeEventListener('icegatheringstatechange',changed)};
  const changed=()=>{if(pc.iceGatheringState==='complete'){done();resolve()}};
  const timer=window.setTimeout(()=>{done();reject(new Error('Сбор ICE-кандидатов не завершён.'))},10000);
  pc.addEventListener('icegatheringstatechange',changed);changed();
 });
}
type MediaSession={id:string;pc:RTCPeerConnection;stream:MediaStream;remote:MediaStream;answered:boolean;busy:boolean;capture?:MediaStream;shareBusy?:boolean};
export function AuditCalls(){
 const {api,preferenceScope}=useApp();
 const status=useRemote(()=>api.request<Status>(root),[api,preferenceScope],2000,true);
 const contacts=useRemote(()=>api.request<Contact[]>('/collective/contacts'),[api,preferenceScope],15000,true);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[connection,setConnection]=useState(''),[muted,setMuted]=useState(false),[cameraOff,setCameraOff]=useState(false);
 const [sharing,setSharing]=useState(false),[shareBusy,setShareBusy]=useState(false);
 const localEl=useRef<HTMLVideoElement>(null),remoteEl=useRef<HTMLVideoElement>(null);
 const active=useRef<MediaSession|null>(null),generation=useRef(0),latest=useRef<Call|null>(null);
 const call=status.value?.call??null;latest.current=call;
 const ready=!!status.value?.enabled&&!status.error;
 function cleanup(){
  generation.current++;const m=active.current;active.current=null;
  if(m){m.capture?.getTracks().forEach(t=>t.stop());m.pc.close();m.stream.getTracks().forEach(t=>t.stop());m.remote.getTracks().forEach(t=>t.stop())}
  if(localEl.current)localEl.current.srcObject=null;if(remoteEl.current)remoteEl.current.srcObject=null;
 }
 useEffect(()=>()=>cleanup(),[preferenceScope,api]);
 useEffect(()=>{if(!ready||!call||active.current&&active.current.id!==call.id){cleanup();setConnection('');setMuted(false);setCameraOff(false);setSharing(false);setShareBusy(false)}},[call?.id,ready]);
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
   if(active.current===m){cleanup();setConnection('');setError('Не удалось восстановить видеоканал. Подключитесь заново.');void api.request(root+'/'+m.id+'/end',{method:'POST'}).catch(()=>{});status.reload()}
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
  }catch(e){
   capture?.getTracks().forEach(t=>t.stop());
   if(active.current===m){m.capture=undefined;setError('Демонстрация не запущена: '+String(e))}
  }finally{
   m.shareBusy=false;
   if(active.current===m){
    setShareBusy(false);
    if(m.capture?.getVideoTracks()[0]?.readyState==='ended')void stopShare(m);
   }
  }
 }
 async function command(path:string,body?:unknown){
  if(busy)return;setBusy(true);setError('');
  try{await api.request(root+path,{method:'POST',...(body===undefined?{}:{body:JSON.stringify(body)})});status.reload()}
  catch(e){setError(String(e))}finally{setBusy(false)}
 }
 async function join(){
  if(busy||!ready||!call||call.phase!=='accepted'||active.current)return;
  if(call.incoming&&!call.remoteSdp){setError('Ожидаем подключения вызывающего пользователя.');return}
  const id=call.id,epoch=++generation.current;setBusy(true);setError('');setConnection('Запрашиваем разрешение на медиа…');
  let media:MediaStream|undefined;let pc:RTCPeerConnection|undefined;
  try{
   if(!navigator.mediaDevices?.getUserMedia||!window.RTCPeerConnection)throw Error('WebRTC или разрешение на медиа недоступно.');
   const ice=await api.request<IceSettings>(root+'/'+id+'/ice',{method:'POST'});
   if(generation.current!==epoch||latest.current?.id!==id)return;
   if(!ice||!Array.isArray(ice.iceServers)||!['all','relay'].includes(ice.iceTransportPolicy)||
      (ice.iceTransportPolicy==='relay'&&(!ice.iceServers.length||!ice.expiresAt||Date.parse(ice.expiresAt)<=Date.now()))||
      (ice.iceTransportPolicy==='all'&&ice.iceServers.length!==0))throw Error('Некорректная конфигурация медиасоединения.');
   media=await navigator.mediaDevices.getUserMedia({audio:true,video:call.kind==='video'});
   if(generation.current!==epoch||latest.current?.id!==id){media.getTracks().forEach(t=>t.stop());return}
   pc=new RTCPeerConnection({iceServers:ice.iceServers,iceTransportPolicy:ice.iceTransportPolicy});const remote=new MediaStream();
   const m:MediaSession={id,pc,stream:media,remote,answered:call.incoming,busy:false};active.current=m;
   if(localEl.current)localEl.current.srcObject=media;
   if(remoteEl.current)remoteEl.current.srcObject=remote;
   pc.ontrack=e=>{if(active.current!==m)return;if(!remote.getTracks().some(t=>t.id===e.track.id))remote.addTrack(e.track)};
   pc.onconnectionstatechange=()=>{if(active.current===m)setConnection(pc!.connectionState)};
   media.getTracks().forEach(t=>pc!.addTrack(t,media!));
   if(call.incoming)await pc.setRemoteDescription({type:'offer',sdp:call.remoteSdp!});
   await pc.setLocalDescription(call.incoming?await pc.createAnswer():await pc.createOffer());await gather(pc);
   if(active.current!==m||generation.current!==epoch)return;
   await api.request(root+'/'+id+'/signal',{method:'POST',body:JSON.stringify({type:call.incoming?'answer':'offer',sdp:pc.localDescription?.sdp})});
   if(active.current===m)setConnection(pc.connectionState==='connected'?'connected':'Ожидаем медиасоединение');status.reload();
  }catch(e){if(generation.current===epoch){cleanup();setConnection('');setError(String(e));void api.request(root+'/'+id+'/end',{method:'POST'}).catch(()=>{});status.reload()}else{pc?.close();media?.getTracks().forEach(t=>t.stop())}}
  finally{setBusy(false)}
 }
 useEffect(()=>{
  const m=active.current;if(!ready||!m||!call||m.id!==call.id||call.incoming||!call.remoteSdp||m.answered||m.busy)return;
  m.busy=true;
  void m.pc.setRemoteDescription({type:'answer',sdp:call.remoteSdp}).then(()=>{m.answered=true}).catch(e=>{if(active.current===m){cleanup();setError(String(e))}}).finally(()=>{m.busy=false});
 },[call?.id,call?.remoteSdp,ready]);
 const peer=contacts.value?.find(x=>x.person.id===call?.peer)?.person;
 const name=peer?.displayName||peer?.nickname||'Контакт';
 return <>
  <Header title="Звонки Audit" description="Экспериментальные личные аудио- и видеозвонки между подтверждёнными контактами."/>
  <ErrorBanner text={error||status.error||contacts.error||''}/>
  <Panel title="Соединение">
   <p className="footnote">Пилот WebRTC: прямое соединение либо настроенный владельцем TURN-ретранслятор. Прямой режим может раскрывать IP-адреса собеседнику и не работать между сетями. Нет SFU, фонового звонка, групп или записи. Камера и микрофон включаются только после вашего действия.</p>
   {!ready?<p>{status.loading?'Проверка доступности…':'Звонки отключены или сервер недоступен.'}</p>:call?<div className="stack">
    <h3>{call.incoming?'Входящий':'Исходящий'} {call.kind==='video'?'видеозвонок':'аудиозвонок'} · {name}</h3>
    <small>ID контакта: {call.peer}</small>
    <p>{call.phase==='ringing'?'Ожидание ответа':connection||'Принят, подключите медиа'}</p>
    {call.incoming&&call.phase==='ringing'&&<button className="btn" disabled={busy} onClick={()=>void command('/'+call.id+'/accept')}>Принять</button>}
    {call.phase==='accepted'&&<><button className="btn" disabled={busy||!!active.current||call.incoming&&!call.remoteSdp} onClick={()=>void join()}>Подключить {call.kind==='video'?'камеру и микрофон':'микрофон'}</button>
     <div className="two-col"><video ref={localEl} autoPlay playsInline muted style={{width:'100%',maxHeight:220}}/><video ref={remoteEl} autoPlay playsInline controls style={{width:'100%',maxHeight:220}}/></div>
     {active.current&&<><button className="btn secondary" onClick={()=>{const next=!muted;active.current?.stream.getAudioTracks().forEach(t=>t.enabled=!next);setMuted(next)}}>{muted?'Включить микрофон':'Выключить микрофон'}</button>
     {call.kind==='video'&&<><button className="btn secondary" disabled={sharing||shareBusy} onClick={()=>{const next=!cameraOff;active.current?.stream.getVideoTracks().forEach(t=>t.enabled=!next);setCameraOff(next)}}>{cameraOff?'Включить камеру':'Выключить камеру'}</button>
     {sharing?<div role="status" className="stack"><strong>Демонстрация экрана активна</strong><button className="btn" disabled={shareBusy} onClick={()=>{const m=active.current;if(m)void stopShare(m)}}>Остановить демонстрацию</button></div>:<><button className="btn secondary" disabled={shareBusy||connection!=='connected'||!navigator.mediaDevices?.getDisplayMedia} onClick={()=>void startShare()}>Поделиться экраном</button><p className="footnote">Выберите окно или экран в системном диалоге. Звук экрана не передаётся, камера после завершения остаётся выключенной. Если браузер не поддерживает захват, кнопка недоступна.</p></>}</>}</>}
    </>}
    <button className="btn secondary" onClick={()=>{cleanup();setSharing(false);setShareBusy(false);setConnection('');void command('/'+call.id+'/end')}} disabled={busy}>{call.phase==='ringing'&&call.incoming?'Отклонить':'Завершить'}</button>
   </div>:<p>Нет активных звонков.</p>}
  </Panel>
  <Panel title="Позвонить контакту">
   {(contacts.value??[]).filter(x=>x.status==='accepted').map(x=><div className="row-actions" key={x.person.id}><span>{x.person.displayName||x.person.nickname}</span>
    <button className="btn secondary" disabled={!ready||!!call||busy} onClick={()=>void command('',{peer:x.person.id,kind:'audio'})}>Позвонить</button>
    <button className="btn secondary" disabled={!ready||!!call||busy} onClick={()=>void command('',{peer:x.person.id,kind:'video'})}>Видео</button></div>)}
  </Panel>
 </>;
}
