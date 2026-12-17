import {useApp,useRemote} from '../app/context';
import {t} from '../app/presentation';
import type {AssistantStatus} from './AssistantChat';

function checkedStatus(value:AssistantStatus):AssistantStatus{
 const profile=value?.character;
 if(typeof value?.service?.ready!=='boolean'||typeof value.service.message!=='string'||
    typeof value.model!=='string'||!profile||!Number.isInteger(profile.initiative)||
    typeof profile.voice!=='boolean'||typeof profile.moveDesktop!=='boolean'||
    ![profile.name,profile.tone,profile.detail,profile.interests,profile.music,profile.mood,profile.version]
     .every(field=>typeof field==='string'))throw Error(t('Модель недоступна'));
 return value;
}

// A gateway can return HTTP 200 with a response for a different version.
// Do not use stale capabilities or guess whether the model is ready.
export function useAssistantStatus(enabled=true){
 const {api}=useApp();
 const status=useRemote(()=>enabled?api.request<AssistantStatus>('/assistant/workbench').then(checkedStatus)
  :Promise.resolve(null),[api,enabled],enabled?15000:0);
 return {...status,value:status.error?null:status.value};
}
