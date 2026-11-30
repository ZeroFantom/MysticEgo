import {useEffect,useRef,useState} from 'react';
import {Room,RoomEvent,type RemoteTrack} from 'livekit-client';

type Admission={serverUrl:string;participantToken:string;expiresAt:string};
type Props={admit:(camera:boolean,screen:boolean)=>Promise<Admission>};
export function DimensionMediaPanel({admit}:Props){
 const host=useRef<HTMLDivElement>(null),current=useRef<Room|null>(null),generation=useRef(0),busyRef=useRef(false);
 const [status,setStatus]=useState<'idle'|'connecting'|'connected'>('idle');
 const [camera,setCamera]=useState(false),[screen,setScreen]=useState(false),[micOn,setMicOn]=useState(false),[camOn,setCamOn]=useState(false),[screenOn,setScreenOn]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const elements=useRef(new Map<RemoteTrack,HTMLMediaElement>());
 function clearTracks(){for(const [track,element] of elements.current){track.detach(element);element.remove()}elements.current.clear()}
 function stop(){
  generation.current++;const old=current.current;current.current=null;busyRef.current=false;
  clearTracks();if(old){old.removeAllListeners();void old.disconnect(true).catch(()=>{})}
  setStatus('idle');setBusy(false);setMicOn(false);setCamOn(false);setScreenOn(false);
 }
 useEffect(()=>()=>{generation.current++;const old=current.current;current.current=null;clearTracks();if(old){old.removeAllListeners();void old.disconnect(true).catch(()=>{})}},[]);
 async function join(){
  if(current.current||busyRef.current)return;
  const ticket=++generation.current;
  const room=new Room({adaptiveStream:true,dynacast:true});
  current.current=room;setStatus('connecting');setError('');
  const valid=()=>generation.current===ticket&&current.current===room;
  room.on(RoomEvent.TrackSubscribed,track=>{
   if(!valid()||!host.current)return;
   const element=track.attach();element.autoplay=true;element.controls=true;element.setAttribute('playsinline','');
   elements.current.set(track,element);host.current.appendChild(element);
  });
  room.on(RoomEvent.TrackUnsubscribed,track=>{const element=elements.current.get(track);if(element){track.detach(element);element.remove();elements.current.delete(track)}});
  room.on(RoomEvent.Disconnected,()=>{if(valid()){stop();setError('Медиасессия завершена. Для входа подтвердите подключение снова.')}});
  room.on(RoomEvent.Reconnecting,()=>{if(valid()){stop();setError('Связь потеряна. Подключитесь повторно.')}});
  try{
   const admission=await admit(camera,screen);
   if(!valid())return;
   const url=new URL(admission.serverUrl);
   if(url.protocol!=='wss:'||url.username||url.password||!admission.participantToken||!(Date.parse(admission.expiresAt)>Date.now()))throw Error('invalid admission');
   await room.connect(admission.serverUrl,admission.participantToken,{autoSubscribe:true});
   if(!valid()){await room.disconnect(true);return}
   setStatus('connected');
  }catch{if(valid()){stop();setError('Не удалось подключиться к медиасерверу. Проверьте доступность и повторите попытку.')}}
 }
 async function toggle(kind:'mic'|'camera'|'screen'){
  const room=current.current;if(!room||status!=='connected'||busyRef.current)return;
  const ticket=generation.current;busyRef.current=true;setBusy(true);setError('');
  try{
   if(kind==='mic')await room.localParticipant.setMicrophoneEnabled(!micOn);
   else if(kind==='camera')await room.localParticipant.setCameraEnabled(!camOn);
   else await room.localParticipant.setScreenShareEnabled(!screenOn,{audio:false});
   if(generation.current===ticket){
    setMicOn(room.localParticipant.isMicrophoneEnabled);setCamOn(room.localParticipant.isCameraEnabled);setScreenOn(room.localParticipant.isScreenShareEnabled);
   }else{await room.disconnect(true)}
  }catch{if(generation.current===ticket)setError('Не удалось изменить состояние устройства. Проверьте разрешения.')}
  finally{if(generation.current===ticket){busyRef.current=false;setBusy(false)}}
 }
 useEffect(()=>{
  const room=current.current;if(!room||status!=='connected')return;
  const sync=()=>{setMicOn(room.localParticipant.isMicrophoneEnabled);setCamOn(room.localParticipant.isCameraEnabled);setScreenOn(room.localParticipant.isScreenShareEnabled)};
  room.on(RoomEvent.LocalTrackPublished,sync);room.on(RoomEvent.LocalTrackUnpublished,sync);
  return()=>{room.off(RoomEvent.LocalTrackPublished,sync);room.off(RoomEvent.LocalTrackUnpublished,sync)};
 },[status]);
 return <section className="stack">
  <h3>Групповая медиасессия</h3>
  {status==='idle'?<>
   <p>Подключение открывает аудио и видео участников через медиасервер. Ваши устройства выключены до отдельного действия. Сквозное шифрование не заявлено.</p>
   <label><input type="checkbox" checked={camera} onChange={e=>setCamera(e.target.checked)}/> Разрешить публикацию камеры в этой сессии</label>
   <label><input type="checkbox" checked={screen} onChange={e=>setScreen(e.target.checked)}/> Разрешить демонстрацию экрана в этой сессии</label>
   <button className="btn" onClick={()=>void join()}>Согласен · Подключиться</button>
  </>:<div className="row-actions">
   <button className="btn secondary" onClick={stop}>Отключиться</button>
   {status==='connected'&&<>
    <button className="btn secondary" disabled={busy} onClick={()=>void toggle('mic')}>{micOn?'Выключить микрофон':'Включить микрофон'}</button>
    {camera&&<button className="btn secondary" disabled={busy} onClick={()=>void toggle('camera')}>{camOn?'Выключить камеру':'Включить камеру'}</button>}
    {screen&&<button className="btn secondary" disabled={busy} onClick={()=>void toggle('screen')}>{screenOn?'Остановить демонстрацию':'Показать экран'}</button>}
    <button className="btn secondary" onClick={()=>{void current.current?.startAudio().catch(()=>setError('Браузер заблокировал воспроизведение звука.'))}}>Включить звук участников</button>
   </>}
   {status==='connecting'&&<span>Подключение…</span>}
  </div>}
  {error&&<p role="alert">{error}</p>}
  <div ref={host} className="stack"/>
 </section>;
}
