import {useEffect,useState} from 'react';
import {useApp} from './context';
import {useLocale} from './presentation';
import {Panel} from '../components/primitives';
import {identityLabels,localIdentitySupported,readIdentityStatus,type IdentityView} from './identityStatus';

// Remount on token or endpoint change: never paint the previous session's status.
export function IdentityCenter(){
 const {session}=useApp();
 if(!localIdentitySupported(session.authUrl,location.origin,window.isSecureContext,session.token))return null;
 return <IdentityStatus key={JSON.stringify([session.authUrl,session.token])} token={session.token}/>;
}
function IdentityStatus({token}:{token:string}){
 const t=useLocale(),[view,setView]=useState<IdentityView>({kind:'hidden'}),[retry,setRetry]=useState(0);
 useEffect(()=>{
  const controller=new AbortController();
  const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(8000)]);
  void readIdentityStatus(fetch,token,signal,()=>{if(!controller.signal.aborted)setView({kind:'loading'})})
   .then(next=>{if(!controller.signal.aborted)setView(next)});
  return()=>controller.abort();
 },[token,retry]);
 if(view.kind==='hidden')return null;
 return <Panel title={t('Identity Center · Личность')} aside={<button type="button" className="btn secondary"
  disabled={view.kind==='loading'} onClick={()=>{setView({kind:'loading'});setRetry(n=>n+1)}}>{t('Обновить')}</button>}>
  <p role="status" aria-live="polite">{t(view.kind==='status'?identityLabels[view.state]:view.kind==='loading'?'Подождите…':'Статус недоступен')}</p>
  <p className="footnote">{t('Локальный тестовый режим. Статус не подтверждает текущий допуск к игре или финансовым операциям.')}</p>
  <p className="footnote">{t('Начать проверку личности пока нельзя.')}</p>
 </Panel>;
}
