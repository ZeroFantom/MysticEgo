import {useEffect,useRef} from 'react';
import {useApp} from '../app/context';
import {createAvatarInbox,type Snapshot,type Destination} from './avatarInbox';
export {validSnapshot,type Snapshot,type Destination} from './avatarInbox';

const inbox=createAvatarInbox();
export const stageAvatar=inbox.stage;
export const clearPendingAvatar=inbox.clear;
export function useIncomingAvatar(destination:Destination,apply:(snapshot:Snapshot)=>void,enabled=true){
 const {preferenceScope}=useApp(),callback=useRef(apply);callback.current=apply;
 useEffect(()=>{
  if(!enabled||!preferenceScope)return;
  const receive=()=>{const value=inbox.take(preferenceScope,destination);if(value)callback.current(value)};
  const stop=inbox.subscribe(receive);receive();return stop;
 },[destination,preferenceScope,enabled]);
}
