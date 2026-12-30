import {useCallback,useEffect,useRef,useState} from 'react';
import {Camera,CameraOff,MessageSquare,ScanLine,X} from 'lucide-react';
import {AvatarStage} from './AvatarStage';
import {usePersonalAvatar,useAvatarMedia,defaultAppearance,accountAvatar} from './PersonalAvatar';
import {useApp} from '../app/context';
import './mobile-scene.css';
import {AvatarTransfer} from './AvatarTransfer';
import {useIncomingAvatar,type Snapshot} from './avatarTransferState';
import {MobileChibiPicker} from './MobileCompanion';
import {stopOverlay} from './mobileOverlay';
import {useMobileLabels} from './mobileLabels';
import {useStarterAvatar} from './useStarterAvatar';
import {AssistantChat,type AssistantStatus} from './AssistantChat';
import {useAvatarReaction} from './useAvatarReaction';
import {hitAvatar} from './avatarInteraction';

const motions=['idle','wave','nod','dance','sit','walk'] as const satisfies readonly Snapshot['motion'][];
type View='off'|'preview'|'waiting'|'camera';
type SceneProps={status?:AssistantStatus|null};
export function MobileScene({status}:SceneProps){
 const {preferenceScope}=useApp();
 return <PersonalScene key={preferenceScope} status={status}/>;
}

function PersonalScene({status}:SceneProps){
 const {mode,preferenceScope}=useApp(),t=useMobileLabels();
 const reaction=useAvatarReaction(preferenceScope);
 const [chat,setChat]=useState(false);
 const library=usePersonalAvatar(mode==='audit');
 const selection=library.value?.selection;
 const [view,setView]=useState<View>('off');
 const [motion,setMotion]=useState<Snapshot['motion']>('idle'),[play,setPlay]=useState(0);
 const [blocked,setBlocked]=useState(false);
 const [imported,setImported]=useState<Snapshot|null>(null);
 const playback=useRef(0);
 useIncomingAvatar('ar',value=>{
  reaction.stop();playback.current=value.phaseSeconds;
  setImported(value);setMotion(value.motion);setPlay(x=>x+1);
 });
 const [position,setPosition]=useState({x:50,y:52}),[scale,setScale]=useState(.85);
 const video=useRef<HTMLVideoElement>(null),stream=useRef<MediaStream|null>(null),generation=useRef(0);
 const open=view!=='off';
 useEffect(()=>{if(open)stopOverlay()},[open]);
 const asset=selection?.assetId==='bundled'?undefined:selection?.assetId;
 const media=useAvatarMedia(asset,selection?.motions,library.value?.assets,
  (library.value?.path??accountAvatar)+'/asset/',undefined,open&&!library.loading);
 // The mobile portal can be served without the desktop bundle. Build its fallback locally.
 const demo=open&&!library.loading&&(!asset||!!media.error&&!media.model);
 const {url:starter,failed}=useStarterAvatar(demo);
 const viewOptions={...defaultAppearance,...selection?.appearance};
 const animate=mode==='audit'&&viewOptions.animateReplies;
 const playing=animate?(reaction.motion??(reaction.speaking?'talk':motion)):motion;
 const mood=(animate?reaction.mood:undefined)??imported?.mood??'neutral';

 const release=useCallback(()=>{
  generation.current++;
  stream.current?.getTracks().forEach(track=>track.stop());
  stream.current=null;
  if(video.current)video.current.srcObject=null;
 },[]);
 const stop=useCallback(()=>{release();reaction.stop();setChat(false);setView('off')},[release,reaction.stop]);
 useEffect(()=>{
  const hide=()=>{if(document.hidden)stop()};
  document.addEventListener('visibilitychange',hide);
  window.addEventListener('pagehide',stop);
  return ()=>{
   document.removeEventListener('visibilitychange',hide);
   window.removeEventListener('pagehide',stop);
   release();
  };
 },[release,stop]);
 async function start(){
  if(!navigator.mediaDevices?.getUserMedia||document.hidden){setBlocked(true);return}
  const id=++generation.current;
  setBlocked(false);setView('waiting');
  try{
   const camera=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}},audio:false});
   if(id!==generation.current||document.hidden){camera.getTracks().forEach(track=>track.stop());return}
   stream.current=camera;
   const track=camera.getVideoTracks()[0];
   if(!track||track.readyState==='ended'||!video.current)throw Error();
   track.addEventListener('ended',()=>{if(id===generation.current)stop()},{once:true});
   video.current.srcObject=camera;
   await video.current.play();
   if(id===generation.current)setView('camera');
  }catch{if(id===generation.current){stop();setBlocked(true)}}
 }
 const width=72*scale,height=92*scale;
 const bounded=(value:number,size:number)=>Math.max(size/2,Math.min(100-size/2,value));
 const avatar=demo?starter:media.model?.url;
 return <section className="panel stack mobile-scene" data-chat={chat}>
  <h2>{t('title')}</h2>
  {!open?<>{mode==='audit'&&<MobileChibiPicker/>}
   <h3>{t('camera')}</h3>
   <p>{t('privacy')}</p>
   <button type="button" className="btn" onClick={()=>void start()}><Camera size={18}/>{t('start')}</button>
   <button type="button" className="btn secondary" onClick={()=>{setBlocked(false);setView('preview')}}><CameraOff size={18}/>{t('preview')}</button>
   {blocked&&<p role="alert">{t('blocked')}</p>}
   <details><summary>{t('spatial')}</summary><p>{t('chrome')}</p>
    <a className="btn secondary" href="mysticego://spatial"><ScanLine size={17}/>{t('spatial')}</a>
   </details>
   <AvatarTransfer snapshot={()=>({motion,mood:imported?.mood??'neutral',phaseSeconds:Math.min(3600,playback.current)})}/>
  </>:<>
   <div className="mobile-scene-tools">
    <button className="btn secondary" type="button" onClick={stop}><X size={18}/>{t(view==='preview'?'close':'stop')}</button>
    {mode==='audit'&&view!=='waiting'&&<button type="button" className="btn secondary" aria-pressed={chat} onClick={()=>setChat(!chat)}><MessageSquare size={18}/>{t('sceneChat')}</button>}
   </div>
   <div className="mobile-ar" data-scene={view} onPointerDown={e=>{
    if(hitAvatar(e.nativeEvent))return;
    const rect=e.currentTarget.getBoundingClientRect();
    setPosition({x:(e.clientX-rect.left)/rect.width*100,y:(e.clientY-rect.top)/rect.height*100});
   }}>
    {view!=='preview'&&<video ref={video} playsInline muted autoPlay/>}
    {view==='waiting'?<span role="status">{t('busy')}</span>:failed&&demo?<span role="alert">{t('failed')}</span>:
      avatar&&<div className="mobile-ar-avatar" style={{left:bounded(position.x,width)+'%',top:bounded(position.y,height)+'%',width:width+'%',height:height+'%'}}>
       <AvatarStage url={avatar} mime={demo?'.vrm':media.model?.mime} motion={playing} mood={mood}
        onInteract={animate?reaction.tap:undefined} speech={animate?reaction.speech:0} viseme={reaction.viseme}
        initialPhase={reaction.motion?0:imported?.phaseSeconds??0} onPlayback={(_,seconds)=>{playback.current=seconds}} play={play+reaction.play}
        appearance={viewOptions} animations={demo?undefined:media.clips}/>
      </div>}
    {demo&&<small>{t('demo')} · DarkLie:Zero</small>}
   </div>
   {chat&&mode==='audit'?<AssistantChat status={status} compact sceneReaction={reaction} animateReplies={animate}/>:<>
   <small>{t(animate?'interact':'place')}</small>
   <div className="mobile-scene-scale"><label>{t('size')}<input type="range" min={0.45} max={1} step={0.05} value={scale} onChange={e=>setScale(Number(e.target.value))}/></label>
    <button className="btn secondary" type="button" onClick={()=>setPosition({x:50,y:52})}>{t('reset')}</button>
   </div>
   <div className="mobile-scene-motions">{motions.map(m=><button type="button" className="btn secondary" key={m} aria-pressed={motion===m} onClick={()=>{reaction.stop();setImported(null);setMotion(m);setPlay(x=>x+1)}}>{t(m)}</button>)}</div>
   </>}
  </>}
 </section>;
}
