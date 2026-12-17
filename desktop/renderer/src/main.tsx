import React,{useEffect,useMemo,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {AvatarStage,type AvatarMotion,type AvatarMood} from '../../../frontend/packages/ui/src/avatar/AvatarStage';
import type {ClipAsset} from '../../../frontend/packages/ui/src/avatar/AvatarClips';
import type {AvatarAppearance} from '../../../frontend/packages/ui/src/avatar/PersonalAvatar';
import {useFaceTracking} from '../../../frontend/packages/ui/src/avatar/faceTracking';
import {inferVisualMood,useMusicBeat} from '../../../frontend/packages/ui/src/avatar/avatarAudio';
import {useAvatarReaction} from '../../../frontend/packages/ui/src/avatar/useAvatarReaction';
import type {VoiceFrame} from '../../../frontend/packages/ui/src/avatar/avatarFeedback';
import {stationPlayback,type StationFrame} from './stationPlayback';
import {startVoiceInput} from '../../../frontend/packages/ui/src/avatar/avatarSpeechInput';
import {useRoamingDrag} from './useRoamingDrag';
import {useLocalSessionVrm} from './LocalSessionVrm';
import {PhoneTransfer} from './PhoneTransfer';
import {poses,poseSeconds,wirePhase,type PhonePose,type TransferBridge} from './transferProtocol';
import './overlay.css';

type Service='audit'|'agent';
type MonitorAction='left'|'right'|'next'|'return'|number;
function monitorCommand(text:string):MonitorAction|undefined{
 const match=/^(?:перейди|переместись|вернись) на (?:другой |предыдущий )?монитор(?: (слева|справа|[1-9]\d?))?[.!]?$/i.exec(text.trim());
 if(!match)return;
 if(/предыдущий|вернись/i.test(match[0]))return 'return';
 const target=match[1]?.toLowerCase();
 return target==='слева'?'left':target==='справа'?'right':target?Number(target):'next';
}
type SystemWindow={title:string;x:number;y:number;width:number;height:number};
type Proposal={id:string;type:string;argument:string};
type Metadata={assetId?:string;motions?:Record<string,string>;motionStyle?:string;appearance?:AvatarAppearance};
type Asset={id:string;extension:string};
type PlayerState='off'|'paused'|'playing'|'unavailable';
type Persona={voice?:boolean;moveDesktop?:boolean;music?:'auto'|'dance'|'listen';mood?:string};
type Reply={ok:boolean;status:number;data:Uint8Array};
declare global {
 interface Window{mysticDesktop?:TransferBridge & {
  context:()=>Promise<{api:string;scope:Service;canRoam:boolean;canWatchPlayer:boolean;handoff?:{token:string;motion:'walk'|'perch';horizontal:number;phaseSeconds:number;mood:AvatarMood}|null}>;
  onAuditAvatar:(handler:(frame:StationFrame)=>void,movable:boolean)=>()=>void;
  fingertip:(motion:'point'|'press',x:number,y:number)=>void;
  reacting:(active:boolean)=>void;
  monitor:(action:MonitorAction)=>Promise<boolean>;onMonitorMoved:(handler:()=>void)=>()=>void;
  player:(enabled:boolean)=>Promise<boolean>;onPlayer:(handler:(state:PlayerState)=>void)=>()=>void;
  roamingDrag:(enabled:boolean,u?:number,v?:number)=>Promise<boolean>;
  roaming:(enabled:boolean)=>Promise<boolean>;onRoamingMotion:(handler:(motion:'off'|'idle'|'walk'|'perch'|'bump'|'taskbar'|'crawl'|'point',direction:-1|1)=>void)=>()=>void;
  handoffReady:()=>Promise<boolean>;
  login:(login:string,password:string)=>Promise<string>;
  request:(options:{api:string;path:string;token?:string;guest?:string;method?:string;body?:string})=>Promise<Reply>;
  taskbar:()=>Promise<boolean>;windows:()=>Promise<SystemWindow[]>;anchor:(title:string)=>Promise<boolean>;
  walk:(enabled:boolean)=>Promise<boolean>;onEdge:(handler:()=>void)=>()=>void;
  openLink:(url:string)=>Promise<void>;clickThrough:(value:boolean)=>Promise<boolean>;close:()=>Promise<boolean>
 }}
}
const service=window.mysticDesktop;
const decode=<T,>(result:Reply):T=>JSON.parse(new TextDecoder().decode(result.data)) as T;

type OverlayLook={theme:'dark'|'light'|'system';interfaceStyle:'simplified'|'immersive';uiMotion:'normal'|'low'|'off';transition:'flow'|'fade'|'slide'|'scale'};
const overlayDefaults:OverlayLook={theme:'dark',interfaceStyle:'simplified',uiMotion:'normal',transition:'flow'};
function readOverlayLook():OverlayLook{try{return {...overlayDefaults,...JSON.parse(localStorage.getItem('mysticego.overlay.appearance')||'{}')}}catch{return overlayDefaults}}
function Overlay(){
 const [look,setLook]=useState<OverlayLook>(readOverlayLook);
 useEffect(()=>{const media=matchMedia('(prefers-color-scheme:light)');const apply=()=>{const root=document.documentElement;root.dataset.theme=look.theme==='system'?(media.matches?'light':'dark'):look.theme;root.dataset.interface=look.interfaceStyle;root.dataset.uiMotion=look.uiMotion;root.dataset.transition=look.transition;};apply();media.addEventListener('change',apply);try{localStorage.setItem('mysticego.overlay.appearance',JSON.stringify(look))}catch{}return()=>media.removeEventListener('change',apply)},[look]);
 const [handoff,setHandoff]=useState<{motion:'walk'|'perch';phaseSeconds:number;mood:AvatarMood}|null>(null);
 const [handoffMood,setHandoffMood]=useState<AvatarMood>('neutral');
 const [profileToken,setProfileToken]=useState('');
 const [scope,setScope]=useState<Service>('audit'),[api,setApi]=useState('');
 const [login,setLogin]=useState(''),[password,setPassword]=useState(''),[token,setToken]=useState(''),[guest,setGuest]=useState('');
 const localVrm=useLocalSessionVrm(scope==='audit'&&token&&!guest?JSON.stringify([api,token]):null);
 const [canRoam,setCanRoam]=useState(false),[roaming,setRoaming]=useState(false);
 const [taskbar,setTaskbar]=useState(false);
 const [watchSupported,setWatchSupported]=useState(false),[player,setPlayer]=useState<PlayerState>('off');
 const [requestingPlayer,setRequestingPlayer]=useState(false);
 const [readyUrl,setReadyUrl]=useState<string>();
 const [model,setModel]=useState<{url?:string;mime:string}>({mime:'.vrm'});
 const [animations,setAnimations]=useState<Partial<Record<AvatarMotion,ClipAsset>>>({});
 const [persona,setPersona]=useState<Persona>({});
 const [manualBpm,setManualBpm]=useState(0);
 const [phonePose,setPhonePose]=useState<PhonePose>();
 const [phoneScale,setPhoneScale]=useState(1000);
 const [transferPlay,setTransferPlay]=useState(0);
 const playback=useRef<{motion:AvatarMotion;seconds:number}>({motion:'idle',seconds:0});
 const transferClock=useRef({time:0,seconds:0,offset:0});
 const [danceStyle,setDanceStyle]=useState<'auto'|'calm'|'balanced'|'lively'>('auto');
 const [motionStyle,setMotionStyle]=useState('calm');
 const [appearance,setAppearance]=useState<AvatarAppearance>();
 const [error,setError]=useState(''),[windows,setWindows]=useState<SystemWindow[]>([]),[anchor,setAnchor]=useState('');
 const [motion,setMotion]=useState<AvatarMotion>('idle'),[text,setText]=useState(''),[answer,setAnswer]=useState('');
 const [settings,setSettings]=useState(true),[walking,setWalking]=useState(false),[busy,setBusy]=useState(false),[proposals,setProposals]=useState<Proposal[]>([]);
 const stageUrl=handoff&&profileToken!==token?undefined:localVrm.url??model.url;
 const figureReady=Boolean(stageUrl&&readyUrl===stageUrl&&(localVrm.url||profileToken===token)&&persona.moveDesktop!==false);
 const personal=scope==='audit'&&!guest;
 const owner=JSON.stringify([scope,api,token,guest]);
 const voice=useAvatarReaction(owner),music=useMusicBeat(),face=useFaceTracking();
 const [stationMouth,setStationMouth]=useState<VoiceFrame|null>(null);
 const [roamingFacing,setRoamingFacing]=useState<-1|1>(1);
 const [gestureFacing,setGestureFacing]=useState<-1|1>();
 const station=useMemo(()=>stationPlayback(voice,setStationMouth,setGestureFacing),[voice.react,voice.stop]);
 const requestId=useRef(0);
 const stageReadyForAudit=personal&&!!stageUrl&&readyUrl===stageUrl&&profileToken===token&&!handoff;
 useEffect(()=>{setPhonePose(undefined);setPhoneScale(1000)},[owner,stageUrl]);
 const onTap=stageReadyForAudit&&look.uiMotion!=='off'?voice.tap:undefined;
 useRoamingDrag(roaming,service,onTap);
 const movable=look.uiMotion==='normal'&&persona.moveDesktop!==false;
 useEffect(()=>{
  if(!stageReadyForAudit)return;
  const close=service?.onAuditAvatar?.(station.receive,movable);
  return ()=>{close?.();station.reset()};
 },[stageReadyForAudit,station,owner,movable]);
 const mouth=stationMouth??voice;
 const thinking=personal&&busy&&look.uiMotion!=='off';
 const reacting=personal&&motion!=='bump'&&(!!voice.motion||mouth.speaking||thinking);
 const canStretch=stageReadyForAudit&&!phonePose&&look.uiMotion==='normal'&&!roaming&&!walking&&!busy&&!anchor&&
  motion==='idle'&&!voice.mood&&!reacting&&!face.active&&!music.rhythm&&!music.beat&&player!=='playing';
 useEffect(()=>{
  if(!canStretch)return;
  const reduced=window.matchMedia('(prefers-reduced-motion: reduce)');
  let timer:number|undefined;
  const arm=()=>{
   window.clearTimeout(timer);
   if(!reduced.matches&&!document.hidden)timer=window.setTimeout(()=>voice.react({motion:'stretch',mood:'neutral'}),105000);
  };
  arm();
  window.addEventListener('keydown',arm);
  window.addEventListener('pointerdown',arm);
  document.addEventListener('visibilitychange',arm);
  reduced.addEventListener('change',arm);
  return ()=>{
   window.clearTimeout(timer);
   window.removeEventListener('keydown',arm);
   window.removeEventListener('pointerdown',arm);
   document.removeEventListener('visibilitychange',arm);
   reduced.removeEventListener('change',arm);
  };
 },[canStretch,voice.react,owner]);
 useEffect(()=>{
  if(!reacting)return;
  service?.reacting?.(true);
  return ()=>service?.reacting?.(false);
 },[reacting]);

 useEffect(()=>{void service?.context().then(value=>{setCanRoam(value.canRoam);setWatchSupported(value.canWatchPlayer);if(value.canRoam)setSettings(false);setScope(value.scope);setApi(value.api||'http://127.0.0.1:5350');if(value.handoff){setModel({mime:'.vrm'});setToken(value.handoff.token);setHandoff({motion:value.handoff.motion,phaseSeconds:value.handoff.phaseSeconds,mood:value.handoff.mood});setHandoffMood(value.handoff.mood);setMotion(value.handoff.motion);setSettings(false)}})},[]);
 useEffect(()=>{
  const dispose=service?.onEdge(()=>{setMotion('bump');window.setTimeout(()=>setMotion(current=>current==='bump'?'walk':current),780)});
  return()=>dispose?.();
 },[]);
 useEffect(()=>service?.onPlayer?.(setPlayer),[]);
 const canMoveMonitor=watchSupported&&scope==='audit'&&Boolean(token)&&!guest&&persona.moveDesktop!==false;
 useEffect(()=>service?.onMonitorMoved?.(()=>setAnchor('')),[]);
 async function moveMonitor(action:MonitorAction){
  try{
   if(!await service?.monitor(action)){setError('Монитор недоступен. Проверьте подключение и вход владельца.');setSettings(true)}
   else setError('');
  }catch{setError('Не удалось перенести аватара.');setSettings(true)}
 }
 async function togglePlayer(){
  if(!service||requestingPlayer)return;
  setRequestingPlayer(true);
  try{
   if(player==='playing'||player==='paused'){await service.player(false);setPlayer('off')}
   else if(await service.player(true)){
    music.stop();setPlayer(current=>current==='playing'?'playing':'paused');
   }
  }catch{setPlayer('unavailable')}
  finally{setRequestingPlayer(false)}
 }
 useEffect(()=>service?.onRoamingMotion((next,direction)=>{
  setRoamingFacing(direction===-1?-1:1);
  setTaskbar(next==='taskbar');
  setRoaming(next!=='off');setMotion(next==='off'?'idle':next==='taskbar'?'perch':next);if(next==='off')setSettings(true);
 }),[]);
 async function roam(){
  if(!service||!token||guest||!canRoam||!figureReady)return;
  try{
   if(await service.roaming(true)){
    setPhonePose(undefined);setAnchor('');setWalking(false);setRoaming(true);setSettings(false);music.stop();face.stop();station.reset();voice.stop();
   }
  }catch(error){setError(String(error))}
 }
 function stageReady(){
  setReadyUrl(stageUrl);
  if(!handoff||!token||profileToken!==token||!service)return;
  if(persona.moveDesktop===false){setError('Движение на рабочем столе отключено.');return;}
  const next=handoff.motion;
  setHandoff(null);setMotion(next);setWalking(next==='walk');setAnchor('');
  void service.handoffReady().then(ok=>{if(ok&&next==='walk')return service.walk(true);return undefined}).catch(error=>setError(String(error)));
 }
 useEffect(()=>{
  if(!anchor)return;
  const interval=window.setInterval(()=>void service?.anchor(anchor),1400);
  return()=>clearInterval(interval);
 },[anchor]);
 useEffect(()=>{
  if(!service||!api)return;
  let cancelled=false;const objects:string[]=[];
  const request=(path:string)=>service.request({api,path,token,guest});
  async function media(path:string){
   const response=await request(path);
   if(!response.ok||cancelled)return;
   const url=URL.createObjectURL(new Blob([new Uint8Array(response.data)]));
   objects.push(url);return url;
  }
  void (async()=>{
   let meta:Metadata|undefined,assets:Asset[]=[],organization=false,library='/api/v1/avatars/personal';
   if(token){
    if(scope==='audit'){
     const account=await request('/api/v1/avatars/account/profile');
     if(account.ok){const data=decode<{selection?:Metadata;assets:Asset[]}>(account);if(data.selection){meta=data.selection;assets=data.assets;library='/api/v1/avatars/account'}}
    }
    if(!meta){
     const personal=await request(library+'/profile');
     if(personal.ok){const data=decode<{selection?:Metadata;assets:Asset[]}>(personal);meta=data.selection;assets=data.assets}
    }
    if(!meta&&scope==='agent'){
     const response=await request('/api/v1/avatars/theme');
     if(response.ok){
      const data=decode<{theme?:{modelId:string};assets:Asset[]}>(response);
      if(data.theme){organization=true;meta={assetId:data.theme.modelId};assets=data.assets}
     }
    }
    const response=await request('/api/v1/assistant/persona');
    if(response.ok&&!cancelled)setPersona(decode<Persona>(response));
   }
   const id=meta?.assetId;
   const route=organization?'/api/v1/avatars/theme/assets/':library+'/asset/';
   const url=id&&id!=='bundled'?await media(route+id):await media('/bundled/mysticego.vrm');
   if(cancelled)return;
   setMotionStyle(meta?.motionStyle??'calm');
   setAppearance(meta?.appearance);if(!handoff)setMotion(meta?.appearance?.idleMotion??'idle');
   const tracks=await Promise.all(Object.entries(meta?.motions??{}).map(async ([slot,asset])=>{
    const file=await media(library+'/asset/'+asset);
    const item=assets.find(candidate=>candidate.id===asset);
    return file&&item?[[slot,{url:file,extension:item.extension}]]:[];
   }));
   if(!cancelled){setAnimations(Object.fromEntries(tracks.flat()));setModel({url,mime:assets.find(item=>item.id===id)?.extension||'.vrm'});setProfileToken(token);}
  })().catch(error=>{if(!cancelled)setError(String(error))});
  return()=>{cancelled=true;objects.forEach(URL.revokeObjectURL)};
 },[api,token,guest,scope]);
 async function signIn(){
  try{const access=await service?.login(login,password);setToken(access??'');setGuest('');setPassword('');setError('')}
  catch(error){setError(String(error))}
 }
 async function connectGuest(){
  const r=await service!.request({api,path:'/api/v1/guest/login',method:'POST',body:JSON.stringify({nickname:login.trim()||'Гость'})});
  if(!r.ok){setError('Гостевой сеанс доступен в сети клуба.');return}
  setGuest(decode<{token:string}>(r).token);setError('');
 }
 async function query(){
  if(!text.trim()||busy||!service)return;
  const monitor=monitorCommand(text);
  if(canMoveMonitor&&monitor!==undefined){await moveMonitor(monitor);return}
  const id=++requestId.current;
  if(personal){station.reset();voice.stop()}
  setBusy(true);setError('');setProposals([]);
  try{
   const response=await service.request({api,path:guest?'/api/v1/guest/assistant':'/api/v1/assistant/workbench/chat',
    token,guest,method:'POST',body:JSON.stringify({text:text.trim()})});
   if(id!==requestId.current)return;
   const data=decode<{answer?:string;text?:string;received?:{text?:string;avatar?:unknown};error?:string;proposals?:Proposal[]}>(response);
   if(!response.ok)throw Error(data.error||'Ассистент недоступен, HTTP '+response.status);
   const reply=data.answer??data.text??data.received?.text??'';
   if(typeof reply!=='string')throw Error('Не удалось прочитать ответ ассистента.');
   setAnswer(reply);setProposals(data.proposals??[]);
   if(personal){
    station.reset();
    voice.reply(reply,data.received?.avatar,persona.voice!==false);
   }else{
    setMotion('talk');voice.say(reply,persona.voice!==false);
   }
  }catch(error){
   if(id!==requestId.current)return;
   setError(String(error));
   if(personal&&look.uiMotion!=='off')voice.react({motion:'shrug',mood:'sad'});
  }
  finally{if(id===requestId.current)setBusy(false)}
 }
 async function confirm(proposal:Proposal){
  try{
   const response=await service!.request({api,token,path:'/api/v1/assistant/workbench/proposals/'+proposal.id+'/confirm',method:'POST'});
   const data=decode<{url?:string;output?:string;structuredOutput?:unknown;error?:string}>(response);
   if(!response.ok)throw Error(data.error||'Не удалось подтвердить действие.');
   if(data.url)await service!.openLink(data.url);
   else setAnswer(data.output||JSON.stringify(data.structuredOutput??data,null,2));
   setProposals(previous=>previous.filter(item=>item.id!==proposal.id));
  }catch(error){setError(String(error))}
 }
 function patrol(){
  if(persona.moveDesktop===false)return;
  setPhonePose(undefined);setAnchor('');setWalking(!walking);setMotion(walking?'idle':'walk');void service?.walk(!walking);
 }
 function perch(){
  setPhonePose(undefined);setWalking(false);setAnchor('');setMotion('perch');void service?.taskbar();
 }
 async function listen(source:'mic'|'shared'){
  try{if(watchSupported){await service?.player(false);setPlayer('off')}if(await music.start(source)){setPhonePose(undefined);setMotion(persona.music==='listen'?'listen':'dance')}}
  catch(error){setError(String(error))}
 }
 function stop(){
  if(personal){requestId.current++;setBusy(false);station.reset();setPhonePose(undefined);setHandoffMood('neutral')}
  if(watchSupported)void service?.player(false);
  setPlayer('off');setAnchor('');setTaskbar(false);
  void service?.walk(false);setWalking(false);setMotion('idle');music.stop();voice.stop();
 }
 async function logout(){
  if(personal){setText('');setManualBpm(0);stop()}
  if(canRoam||watchSupported)await service?.roaming(false);
  if(guest)await service?.request({api,guest,path:'/api/v1/guest/logout',method:'POST'}).catch(()=>{});
  setToken('');setGuest('');setProposals([]);setAnswer('');if(!personal)stop();
 }
 const dancing=player==='playing'&&!reacting&&!mouth.speaking&&motion!=='bump'&&!handoff;
 const gesture=personal&&motion!=='bump'?(voice.motion??(mouth.speaking?'talk':thinking?'think':undefined)):undefined;
 const reaction:AvatarMotion=gesture??(dancing?(persona.music==='listen'?'listen':'dance'):
  motion==='talk'&&!mouth.speaking?appearance?.idleMotion??'idle':motion);
 const transferred=personal&&phonePose&&motion===phonePose.motion&&!gesture&&!dancing&&!handoff&&!roaming?phonePose:undefined;
 const mood=personal?voice.mood??transferred?.mood??handoffMood:answer?inferVisualMood(answer):handoffMood;
 const facing=gesture&&gestureFacing?gestureFacing:roaming?roamingFacing:1;
 function recordPlayback(current:AvatarMotion,seconds:number){
  playback.current={motion:current,seconds};
  if(transferred&&transferred.time===transferClock.current.time&&current===transferred.motion)
   transferClock.current.seconds=seconds;
 }
 function snapshot(){
  // The first frame can lag the confirmation on a slow GPU. Never send
  // the previous model's pose back while the new generation is starting.
  const current=transferred?.motion??playback.current.motion;
  const seconds=transferred?transferClock.current.seconds+transferClock.current.offset:playback.current.seconds;
  const portable=Object.hasOwn(poses,current);
  const clip=document.querySelector('.mystic-avatar-stage')?.getAttribute('data-motion-source')==='import';
  const measured=music.rhythm&&music.rhythm.confidence>=.6?music.rhythm.bpm:120;
  const bpm=Math.max(60,Math.min(200,Math.round(manualBpm||measured)));
  return {motion:portable?current as PhonePose['motion']:'idle' as const,mood,bpm,scale:phoneScale,
   playing:transferred?.playing??true,phaseMs:portable?wirePhase(current,seconds,bpm,clip):0};
 }
 function receivePhone(pose:PhonePose){
  // Import is local only. A walking pose does not enable desktop patrol,
  // a dancing pose does not request the microphone or start a player.
  stop();
  setManualBpm(pose.bpm);setPhoneScale(pose.scale);
  const phase=poseSeconds(pose,Date.now(),Boolean(animations[pose.motion]));
  // A full built-in dance spans 144 pose seconds. Preserve discarded cycles
  // for a lossless return trip when fast tempos cross the stage's 1h limit.
  const seconds=phase>3600?phase%144:phase;
  transferClock.current={time:pose.time,seconds,offset:phase-seconds};
  setPhonePose(pose);setMotion(pose.motion);
  setTransferPlay(previous=>previous+1);
 }
 function fingertip(x:number,y:number,contact:boolean){
  if(!contact||!stageReadyForAudit||(reaction!=='press'&&reaction!=='point'))return;
  const canvas=document.querySelector('.avatar-canvas-host canvas')?.getBoundingClientRect();
  if(canvas)service?.fingertip?.(reaction,canvas.left+x,canvas.top+y);
 }
 return <div className="overlay-root" data-pose={reaction} data-docked={taskbar&&!dancing&&!gesture?'bottom':undefined} data-surface={roaming?'figure':'controls'}>
  {!roaming&&<div className="floating-controls">
   <button title="Настройки" onClick={()=>setSettings(value=>!value)}>⚙</button>
   {canMoveMonitor&&<button type="button" aria-label="Перейти на другой монитор" title="Перейти на другой монитор" onClick={()=>void moveMonitor('next')}>
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M19 6V4H3v13h16v-2M11 17v3m-4 0h8M11 10.5h11m-3-3 3 3-3 3"/></svg>
   </button>}
   <button title="На панель задач" onClick={perch}>▁</button>
   <button title="Пройтись по рабочему столу" onClick={patrol}>{walking?'◼':'↔'}</button>
   <button title="Двигаться в такт звуку микрофона" aria-label="Реагировать на микрофон" onClick={()=>void listen('mic')}>♫</button>
   <button title="Стоп" onClick={stop}>■</button>
   <button title="Закрыть" onClick={()=>void service?.close()}>×</button>
  </div>}
  <AvatarStage url={stageUrl} mime={localVrm.url?'.vrm':model.mime} motion={handoff?.motion??reaction} mood={mood} initialPhase={handoff?.phaseSeconds??(transferred?transferClock.current.seconds:0)} onReady={stageReady}
   paused={transferred?.playing===false} onPlayback={personal?recordPlayback:undefined}
   play={personal?(voice.play+transferPlay)*2+Number(!!transferred):0} facing={facing} onFingertip={personal?fingertip:undefined} onInteract={roaming?undefined:onTap}
   speech={mouth.speech} viseme={mouth.viseme}
   beat={music.beat} pace={{rhythm:music.rhythm,bpm:manualBpm,style:danceStyle==='auto'?undefined:danceStyle}} gaze={face.motion} animations={animations} appearance={appearance} intensity={motionStyle==='lively'?1.1:motionStyle==='calm'?.5:.75}/>
  {!roaming&&settings&&<section className="settings">
   {localVrm.controls}
   {service&&stageReadyForAudit&&watchSupported&&token&&<PhoneTransfer key={stageUrl} bridge={service}
    model={localVrm.modelId??'builtin'} movable={persona.moveDesktop!==false} snapshot={snapshot} apply={receivePhone}/>}
   {transferred&&<button type="button" onClick={()=>setPhonePose({...transferred,playing:!transferred.playing})}>
    {transferred.playing?'Поставить позу на паузу':'Продолжить движение'}
   </button>}
   {canRoam&&token&&!guest&&<button disabled={!figureReady} onClick={()=>void roam()}>Гулять по элементам окон</button>}
   {watchSupported&&token&&!guest&&<div className="player-control">
    <button type="button" aria-pressed={player==='playing'||player==='paused'} disabled={requestingPlayer}
     onClick={()=>void togglePlayer()}>♫ {player==='playing'||player==='paused'?'Отключить реакцию':'Реагировать на плеер'}</button>
    <small role="status">{player==='playing'?'Играет медиа':player==='paused'?'Жду плеер':player==='unavailable'?'Плеер недоступен':'Без микрофона'}</small>
   </div>}
   <details className="overlay-appearance" data-dance-controls>
    <summary>Танец и ритм</summary>
    <small>Плеер сообщает о воспроизведении и паузе. Автооценка ритма доступна только при включённом звуке с микрофона или вкладки.</small>
    <label>Темп
     <select value={manualBpm?'manual':'auto'} onChange={e=>setManualBpm(e.target.value==='manual'?110:0)}>
      <option value="auto">Авто при доступе к звуку</option><option value="manual">Задать вручную</option>
     </select>
    </label>
    {manualBpm>0?<label>{manualBpm} уд/мин<input type="range" min="50" max="200" value={manualBpm} onChange={e=>setManualBpm(Number(e.target.value))}/></label>
     :<small>{music.rhythm&&music.rhythm.confidence>=.6?'Оценка темпа · '+Math.round(music.rhythm.bpm)+' уд/мин':'Базовый темп до уверенного определения ритма'}</small>}
    <label>Характер следующей связки
     <select value={danceStyle} onChange={e=>setDanceStyle(e.target.value as typeof danceStyle)}>
      <option value="auto">Авто</option><option value="calm">Плавно</option>
      <option value="balanced">Умеренно</option><option value="lively">Энергично</option>
     </select>
    </label>
   </details>
   <details className="overlay-appearance"><summary>Оформление</summary><label>Тема<select value={look.theme} onChange={e=>setLook(v=>({...v,theme:e.target.value as OverlayLook['theme']}))}><option value="dark">Тёмная</option><option value="light">Светлая</option><option value="system">Системная</option></select></label><label>Стиль<select value={look.interfaceStyle} onChange={e=>setLook(v=>({...v,interfaceStyle:e.target.value as OverlayLook['interfaceStyle']}))}><option value="simplified">Упрощённый</option><option value="immersive">Насыщенный</option></select></label><label>Анимации<select value={look.uiMotion} onChange={e=>setLook(v=>({...v,uiMotion:e.target.value as OverlayLook['uiMotion']}))}><option value="normal">Обычные</option><option value="low">Минимальные</option><option value="off">Выкл.</option></select></label><label>Переход<select value={look.transition} onChange={e=>setLook(v=>({...v,transition:e.target.value as OverlayLook['transition']}))}><option value="flow">Мягкий</option><option value="fade">Растворение</option><option value="slide">Скольжение</option><option value="scale">Масштаб</option></select></label></details>
   {!token&&!guest?<><label>Логин<input value={login} onChange={event=>setLogin(event.target.value)} autoComplete="username"/></label>
   <label>Пароль<input type="password" value={password} onChange={event=>setPassword(event.target.value)} autoComplete="current-password"/></label>
   <div className="line"><button onClick={()=>void signIn()}>Войти</button>{scope==='agent'&&<button onClick={()=>void connectGuest()}>Гость клуба</button>}</div></>:
   <><div className="line"><input value={text} onChange={event=>setText(event.target.value)} placeholder={personal?'Спросить на этом ПК':'Спросить ассистента'}
    onKeyDown={event=>{if(event.key==='Enter')void query()}}/><button onClick={()=>startVoiceInput(setText,setError)}>🎙</button>
    <button disabled={busy} onClick={()=>void query()}>➤</button></div>
    {answer&&<p className="voice-answer">{answer}</p>}
    {proposals.map(item=><div className="line" key={item.id}><small>{item.argument}</small><button onClick={()=>void confirm(item)}>Подтвердить</button></div>)}
    <button onClick={()=>void logout()}>Выйти</button>
   </>}
   <div className="line"><button onClick={async()=>setWindows(await service?.windows()??[])}>Обновить окна</button>
    <select value={anchor} onChange={event=>{const next=event.target.value;setPhonePose(undefined);setWalking(false);setAnchor(next);setMotion(next?'lean':'perch');
     if(next)void service?.anchor(next);else void service?.taskbar()}}><option value="">Панель задач</option>
     {windows.filter(item=>item.title).map((item,index)=><option key={item.title+index}>{item.title}</option>)}</select></div>
   <div className="line"><button onClick={()=>void listen('shared')}>Звуковая вкладка</button><button onClick={()=>face.active?face.stop():void face.start()}>{face.active?'Камера выкл.':'Включить камеру'}</button></div>
   {error&&<small className="error">{error}</small>}
  </section>}
 </div>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><Overlay/></React.StrictMode>);
