import {useEffect,useSyncExternalStore} from 'react';

// Only the Android app can supply this short-lived port. No account identifiers,
// credentials, URLs, image data or device commands cross the channel.
export const supportsOverlay=/\bMysticChibi\/1\b/.test(navigator.userAgent);
let channel:MessagePort|undefined,enabled=false,requestedAt=-Infinity;
const listeners=new Set<()=>void>();
function subscribe(notify:()=>void){listeners.add(notify);return ()=>{listeners.delete(notify)}}
function update(value:boolean){
 enabled=value;
 listeners.forEach(fn=>fn());
}
export function useOverlayEnabled(){return useSyncExternalStore(subscribe,()=>enabled)}
export function requestOverlay(){
 if(!document.hidden&&!channel)requestedAt=performance.now();
}
export function stopOverlay(){
 requestedAt=-Infinity;
 if(!channel)return;
 channel.postMessage('stop');
 channel.close();
 channel=undefined;
 update(false);
}

export function useOverlaySession(scope:string,skin:string|null){
 useEffect(()=>{
  if(!supportsOverlay||!scope||!skin)return;
  function connect(event:MessageEvent){
   if(event.source!==null||event.data!=='mysticego-chibi-v1:'+skin||event.ports.length!==1||
    channel||document.hidden||performance.now()-requestedAt>5000)return;
   requestedAt=-Infinity;
   const port=event.ports[0];
   channel=port;
   port.onmessage=reply=>{
    if(port!==channel)return;
    if(reply.data==='enabled')update(true);
    else stopOverlay();
   };
   port.postMessage('ready');
  }
  window.addEventListener('message',connect);
  window.addEventListener('pagehide',stopOverlay);
  return ()=>{
   window.removeEventListener('message',connect);
   window.removeEventListener('pagehide',stopOverlay);
   stopOverlay();
  };
 },[scope,skin]);
}
