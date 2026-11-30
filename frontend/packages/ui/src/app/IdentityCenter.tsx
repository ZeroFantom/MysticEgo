import {useEffect,useState} from 'react';
import {useApp} from './context';
import {useLocale} from './presentation';
import {Panel} from '../components/primitives';

const labels={
 'not-started':'Проверка не начата',
 'pending':'Ожидает проверки',
 'needs-review':'Требуется рассмотрение',
 'recorded-verified':'Подтверждение записано',
 'rejected':'Проверка отклонена',
 'expired':'Срок проверки истёк',
 'revoked':'Подтверждение отозвано',
} as const;
type State=keyof typeof labels;
type View={kind:'hidden'|'loading'|'unavailable'}|{kind:'status';state:State};

function parseStatus(data:unknown):State|null{
 if(!data||typeof data!=='object'||Array.isArray(data))return null;
 const value=data as Record<string,unknown>;
 if(Object.keys(value).length!==2||value.verificationAvailable!==false||typeof value.state!=='string'||
  !Object.prototype.hasOwnProperty.call(labels,value.state))return null;
 return value.state as State;
}

// No provider URL, identity data, age evidence, eligibility or mutation controls.
// Same-origin local pilot only; never send account tokens to a configured external origin.
export function IdentityCenter(){
 const {session}=useApp(),t=useLocale();
 const [view,setView]=useState<View>({kind:'hidden'});
 const [retry,setRetry]=useState(0);
 const supported=!!session.token&&window.isSecureContext&&location.protocol==='https:'&&
  ['localhost','127.0.0.1'].includes(location.hostname)&&session.authUrl.replace(/\/$/,'')===location.origin;
 useEffect(()=>{
  setView({kind:'hidden'});
  if(!supported)return;
  const controller=new AbortController();
  const options={cache:'no-store',credentials:'omit',redirect:'error'} as const;
  const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(8000)]);
  let discovered=false;
  async function load(){
   try{
    const capability=await fetch('/api/auth/browser/status',{...options,signal});
    if(!capability.ok||(await capability.json()).kycStatusPilot!==true)return;
    if(controller.signal.aborted)return;
    discovered=true;setView({kind:'loading'});
    const response=await fetch('/api/auth/browser/kyc/status',{...options,signal,
     headers:{Authorization:'Bearer '+session.token,'X-Mystic-Browser':'1'}});
    if(!response.ok)throw Error('Status unavailable');
    const state=parseStatus(await response.json());
    if(!state)throw Error('Status unavailable');
    if(!controller.signal.aborted)setView({kind:'status',state});
   }catch{if(discovered&&!controller.signal.aborted)setView({kind:'unavailable'})}
  }
  void load();
  return()=>controller.abort();
 },[supported,session.token,retry]);
 if(!supported||view.kind==='hidden')return null;
 return <Panel title={t('Identity Center · Личность')} aside={<button type="button" className="btn secondary"
  disabled={view.kind==='loading'} onClick={()=>{setView({kind:'loading'});setRetry(n=>n+1)}}>{t('Обновить')}</button>}>
  <p role="status">{t(view.kind==='status'?labels[view.state]:view.kind==='loading'?'Подождите…':'Статус недоступен')}</p>
  <p className="footnote">{t('Локальный тестовый режим. Статус не подтверждает текущий допуск к игре или финансовым операциям.')}</p>
  <p className="footnote">{t('Начать проверку личности пока нельзя.')}</p>
 </Panel>;
}
