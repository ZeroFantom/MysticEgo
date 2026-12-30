import {useEffect,useState} from 'react';
import {createStarterVrm} from './createStarterVrm';

// Android's Audit portal may not serve the desktop bundle. No model is downloaded.
export function useStarterAvatar(enabled:boolean){
 const [url,setUrl]=useState(''),[failed,setFailed]=useState(false);
 useEffect(()=>{
  if(!enabled)return;
  let cancelled=false,objectUrl='';
  setFailed(false);
  void createStarterVrm('violet').then(file=>{
   if(!cancelled){objectUrl=URL.createObjectURL(file);setUrl(objectUrl)}
  }).catch(()=>{if(!cancelled)setFailed(true)});
  return ()=>{cancelled=true;if(objectUrl)URL.revokeObjectURL(objectUrl);setUrl('')};
 },[enabled]);
 return {url,failed};
}
