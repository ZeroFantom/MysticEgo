import {useLayoutEffect} from 'react';
import {findEtherPortrait} from '../art/ether/catalog';
import {useApp} from './context';
import {browserKind} from './browserPolicy';
import {nativePhoneCardMessage,phoneCardPage,phoneCardSession} from './auditPhoneCardPolicy';

type CardHost={postMessage:(data:string)=>void};
export function AuditPhoneCards(){
 const {api,session,mode,portal,personal,profileError}=useApp();
 const owner=personal?.game?.id;
 useLayoutEffect(()=>{
  if(!session.token||profileError||mode!=='audit'||!portal||browserKind()!=='android'||window.top!==window)return;
  const host=(window as Window&{MysticEgoAuditCards?:CardHost}).MysticEgoAuditCards;
  const trusted=()=>api.baseUrl===session.url&&phoneCardPage(session.url,location.origin,location.pathname);
  if(typeof host?.postMessage!=='function'||!trusted())return;
  const cards=phoneCardSession(owner,(path,options)=>api.request(path,options),findEtherPortrait,
   data=>{if(trusted())host.postMessage(data)});
  if(!cards)return;
  function receive(event:MessageEvent){
   if(trusted()&&nativePhoneCardMessage(event,location.origin))void cards?.receive(event.data);
  }
  window.addEventListener('message',receive);
  window.addEventListener('pagehide',cards.close);
  return ()=>{
   window.removeEventListener('message',receive);
   window.removeEventListener('pagehide',cards.close);
   cards.close();
  };
 },[api,session.url,session.token,mode,portal,owner,profileError]);
 return null;
}
