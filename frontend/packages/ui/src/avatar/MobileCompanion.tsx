import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {Link,useLocation} from 'react-router-dom';
import {Camera,MessageCircle,X} from 'lucide-react';
import {useApp} from '../app/context';
import mica from '../art/ether/stickers/ether-chibi-mica-wave.webp';
import ember from '../art/ether/stickers/ether-chibi-ember-ready.webp';
import traveller from '../art/ether/stickers/ether-chibi-traveller-read.webp';
import {useMobileLabels} from './mobileLabels';
import {requestOverlay,stopOverlay,supportsOverlay,useOverlayEnabled,useOverlaySession} from './mobileOverlay';
import './mobile-scene.css';

const skins={mica,ember,traveller};
type Skin=keyof typeof skins;
const choices=Object.keys(skins) as Skin[];
// Neither the in-app selection nor the optional Android overlay survives logout.
let selected:{scope:string,skin:Skin}|undefined;
const listeners=new Set<()=>void>();
function subscribe(notify:()=>void){listeners.add(notify);return ()=>{listeners.delete(notify)}}
function choose(scope:string,skin?:Skin){
 if(!skin&&selected?.scope!==scope)return;
 if(skin!==selected?.skin||scope!==selected?.scope)stopOverlay();
 selected=skin?{scope,skin}:undefined;
 listeners.forEach(fn=>fn());
}
function useSkin(scope:string){return useSyncExternalStore(subscribe,()=>selected?.scope===scope?selected.skin:null)}

export function MobileChibiPicker(){
 const {preferenceScope}=useApp();
 const t=useMobileLabels(),skin=useSkin(preferenceScope),overlay=useOverlayEnabled();
 return <section className="mobile-chibi-picker">
  <h3>{t('chibi')}</h3>
  <div className="mobile-chibi-options">{choices.map(name=>
   <button key={name} type="button" aria-pressed={name===skin} onClick={()=>choose(preferenceScope,name)}>
    <img height={62} width={62} alt="" src={skins[name]}/>{t(name)}
   </button>)}</div>
  <small>{t('help')}</small>
  {skin&&preferenceScope&&supportsOverlay&&<>
   {overlay?<button type="button" className="btn secondary" onClick={stopOverlay}>{t('overlayOff')}</button>:
    <a className="btn secondary" href={'mysticego://chibi/'+skin} onClick={e=>{if(e.isTrusted)requestOverlay()}}>{t('overlay')}</a>}
   <small>{t(overlay?'overlayActive':'overlayHelp')}</small>
  </>}
  {skin&&<button type="button" className="btn secondary" onClick={()=>choose(preferenceScope)}>{t('remove')}</button>}
 </section>;
}

export function MobileCompanion(){
 const {preferenceScope}=useApp();
 const skin=useSkin(preferenceScope);
 const {pathname,search}=useLocation();
 useEffect(()=>()=>choose(preferenceScope),[preferenceScope]);
 const hidden=pathname==='/account-security'||pathname==='/assistant'&&new URLSearchParams(search).get('tab')==='spatial';
 useOverlaySession(preferenceScope,hidden?null:skin);
 if(!skin||hidden)return null;
 return <FloatingChibi scope={preferenceScope} skin={skin}/>;
}

function FloatingChibi({skin,scope}:{skin:Skin;scope:string}){
 const t=useMobileLabels();
 const area=useRef<HTMLDivElement>(null);
 const drag=useRef<{x:number;y:number;id:number;moved:boolean}|null>(null);
 const [position,setPosition]=useState({x:1,y:.55});
 const [open,setOpen]=useState(false),[hidden,setHidden]=useState(false);
 const route=useLocation();
 useEffect(()=>{setOpen(false)},[route.key,skin]);
 useEffect(()=>{
  const check=()=>{
   const hide=document.hidden||!!document.activeElement?.matches('input,textarea,select,[contenteditable=true]')||
    !!document.querySelector('.mobile-ar,dialog[open],[aria-modal=true],[data-drawer-open=true]');
   setHidden(hide);
   if(hide){setOpen(false);drag.current=null}
  };
  check();
  const observer=new MutationObserver(check);
  observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['open','aria-modal','data-drawer-open']});
  const blur=()=>queueMicrotask(check);
  document.addEventListener('focusin',check);
  document.addEventListener('focusout',blur);
  document.addEventListener('visibilitychange',check);
  return ()=>{
   observer.disconnect();
   document.removeEventListener('focusin',check);
   document.removeEventListener('focusout',blur);
   document.removeEventListener('visibilitychange',check);
  };
 },[]);
 useEffect(()=>{
  if(!open)return;
  const dismiss=(e:PointerEvent)=>{if(!area.current?.contains(e.target as Node))setOpen(false)};
  const escape=(e:KeyboardEvent)=>{if(e.key==='Escape')setOpen(false)};
  document.addEventListener('pointerdown',dismiss);
  document.addEventListener('keydown',escape);
  return ()=>{document.removeEventListener('pointerdown',dismiss);document.removeEventListener('keydown',escape)};
 },[open]);
 if(hidden)return null;
 return <div ref={area} className="mobile-chibi-area">
  <div className="mobile-chibi-dock" style={{left:position.x*100+'%',top:position.y*100+'%'}}>
   <button type="button" className="mobile-chibi" aria-expanded={open} aria-label={t('chibi')+' · '+t(skin)}
    onPointerDown={event=>{
     if(!event.isPrimary||event.button!==0)return;
     drag.current={id:event.pointerId,x:event.clientX,y:event.clientY,moved:false};
     event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event=>{
     const held=drag.current,rect=area.current?.getBoundingClientRect();
     if(!held||held.id!==event.pointerId||!rect||rect.width<=0||rect.height<=0)return;
     if(!held.moved&&Math.hypot(event.clientX-held.x,event.clientY-held.y)<5)return;
     held.moved=true;
     setOpen(false);
     const clamp=(n:number)=>Math.max(0,Math.min(1,n));
     setPosition({x:clamp((event.clientX-rect.left)/rect.width),y:clamp((event.clientY-rect.top)/rect.height)});
    }}
    onPointerCancel={()=>{drag.current=null}}
    onLostPointerCapture={event=>{if(drag.current?.id===event.pointerId)drag.current.id=-1}}
    onClick={event=>{
     if(!event.detail||!drag.current?.moved)setOpen(value=>!value);
     drag.current=null;
    }}>
    <img draggable={false} src={skins[skin]} alt=""/>
   </button>
  </div>
  {open&&<div className="mobile-chibi-menu" data-right={position.x>.5} data-bottom={position.y>.5}>
   <Link to="/assistant"><MessageCircle size={17}/>{t('chat')}</Link>
   <Link to="/assistant?tab=ar"><Camera size={17}/>{t('camera')}</Link>
   <button type="button" onClick={()=>choose(scope)}><X size={17}/>{t('remove')}</button>
  </div>}
 </div>;
}
