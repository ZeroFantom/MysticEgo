import {useEffect,useRef,useState} from 'react';
import {useLocale} from './presentation';
import {ErrorBanner} from '../components/primitives';

export type DarkIdentityStatus={enrollmentEnabled:boolean;presenceTestEnabled?:boolean;loginEnabled:boolean;recoveryEnabled:boolean;authorityEnabled:boolean;pilotOwner?:string;pilotRealm?:string;managementOrigin?:string;deliveryDevices?:{id:string;name:string;ready:boolean}[]|null;keys:{id:string;kind:string;fingerprint:string;createdUtc:string;revokedUtc?:string|null;realm?:string|null}[]};
type Ticket={id:string;payloadBase64?:string;expiresUtc:string;delivery?:boolean};
export function DarkIdentityPilot({status,request,reload}:{status:DarkIdentityStatus;request:<T>(route:string,body?:unknown)=>Promise<T>;reload:()=>void}){
 const t=useLocale(),[key,setKey]=useState(''),[signature,setSignature]=useState(''),[ticket,setTicket]=useState<Ticket|null>(null);
 const [presence,setPresence]=useState(''),[revoke,setRevoke]=useState(''),[busy,setBusy]=useState(false),[problem,setProblem]=useState(''),[message,setMessage]=useState('');
 const [target,setTarget]=useState(''),[deliveryState,setDeliveryState]=useState('');
 const password=useRef<HTMLInputElement>(null),lock=useRef(false);
 const requestRef=useRef(request);requestRef.current=request;
 useEffect(()=>{if(!ticket?.delivery)return;let active=true,timer:number|undefined;
  const poll=async()=>{try{const result=await requestRef.current<{id:string;state:string;authorityGranted:boolean}>('dark-identity/presence/status',{id:ticket.id});if(!active)return;if(result.id!==ticket.id||result.authorityGranted!==false)throw Error('Unexpected receipt');setDeliveryState(result.state);if(result.state==='pending'&&Date.now()<Date.parse(ticket.expiresUtc)+10000)timer=window.setTimeout(poll,5000);else if(result.state==='pending')setDeliveryState('unknown')}catch{if(active){setDeliveryState('unknown');if(Date.now()<Date.parse(ticket.expiresUtc)+10000)timer=window.setTimeout(poll,5000)}}};void poll();return()=>{active=false;if(timer!==undefined)window.clearTimeout(timer)};
 },[ticket]);
 function reset(){setTicket(null);setSignature('');setKey('');setRevoke('');setPresence('');setTarget('');setDeliveryState('');if(password.current)password.current.value=''}
 async function submit(){
  if(lock.current||ticket?.delivery||!password.current?.value)return;
  if(!revoke&&!status.enrollmentEnabled)return;
  if(target&&!ticket&&!status.deliveryDevices?.some(device=>device.id===target&&device.ready))return;
  if(presence&&(!status.presenceTestEnabled||!status.keys.some(k=>k.id===presence&&!k.revokedUtc&&k.realm===status.pilotRealm)))return;
  const secret=password.current.value;password.current.value='';lock.current=true;setBusy(true);setProblem('');setMessage('');
  try{
   if(revoke){if(!status.keys.some(k=>k.id===revoke&&!k.revokedUtc))throw Error('Candidate unavailable');await request('dark-identity/revoke',{id:revoke,password:secret});reset();setMessage(t('Кандидатный ключ отозван.'));reload()}
   else if(presence){if(ticket){if(Date.now()>=Date.parse(ticket.expiresUtc))throw Error(t('Запрос истёк. Начните заново.'));const receipt=await request<{authorityGranted:boolean;challengeId:string}>('dark-identity/presence/complete',{id:ticket.id,signature:signature.trim(),password:secret});if(receipt.authorityGranted!==false||receipt.challengeId!==ticket.id)throw Error('Unexpected proof receipt');reset();setMessage(t('Подпись присутствия проверена. Права не выданы.'))}else{setTicket(await request<Ticket>('dark-identity/presence/begin',{keyId:presence,password:secret,...(target?{targetId:target}:{})}));setDeliveryState('pending');setSignature('')}}
   else if(ticket){if(Date.now()>=Date.parse(ticket.expiresUtc))throw Error(t('Запрос истёк. Начните заново.'));await request('dark-identity/complete',{id:ticket.id,signature:signature.trim(),password:secret});reset();setMessage(t('Кандидатный ключ зарегистрирован.'));reload()}
   else {const next=await request<Ticket>('dark-identity/begin',{publicKey:key.trim(),password:secret});setTicket(next);setSignature('')}
  }catch(e){setProblem(String(e))}finally{lock.current=false;setBusy(false)}
 }
 async function copy(value:string){try{await navigator.clipboard.writeText(value);setMessage(t('Скопировано'))}catch{setProblem(t('Не удалось скопировать.'))}}
 return <section className="darkidentity-pilot">
  <h3>{t('Пилот DarkIdentity')}</h3>
  <p>{t('Только кандидатные ключи. Не используйте их для восстановления доступа.')}</p>
  {status.enrollmentEnabled&&<><p>{t('В Android откройте KEY → Candidate enrollment. Укажите аккаунт и сервер, создайте ключ и перенесите его публичную часть сюда.')}</p>
  <dl className="account-session-facts"><div><dt>{t('Аккаунт')}</dt><dd><code>{status.pilotOwner}</code></dd><button type="button" className="btn secondary" disabled={busy||!status.pilotOwner} onClick={()=>void copy(status.pilotOwner!)}>{t('Копировать')}</button></div><div><dt>{t('Сервер')}</dt><dd><code>{status.pilotRealm}</code></dd><button type="button" className="btn secondary" disabled={busy||!status.pilotRealm} onClick={()=>void copy(status.pilotRealm!)}>{t('Копировать')}</button></div></dl></>}
  <ErrorBanner text={problem}/>{message&&<p role="status">{message}</p>}
  {ticket?.delivery?<div className="stack" role="status"><strong>{t('Запрос отправлен в очередь телефона')}</strong><p>{t(({pending:'Ожидает подтверждения на телефоне',verified:'Подпись присутствия проверена. Права не выданы.',expired:'Запрос истёк. Начните заново.',unavailable:'Запрос недоступен',unknown:'Результат пока неизвестен'} as Record<string,string>)[deliveryState]??'Ожидает подтверждения на телефоне')}</p><small>{t('Откройте MCP на телефоне и включите приём. Запрос действует две минуты.')}</small><small>{t('Истекает')}: {new Date(ticket.expiresUtc).toLocaleString()}</small><button type="button" className="btn secondary" onClick={reset}>{t('Закрыть просмотр')}</button></div>:<form className="stack" onSubmit={e=>{e.preventDefault();void submit()}}>
  {revoke?<p>{t('Подтвердите отзыв кандидатного ключа')}: <code>{status.keys.find(k=>k.id===revoke)?.fingerprint??'—'}</code></p>:presence&&!ticket?<p>{t('Проверка присутствия телефона')}: <code>{status.keys.find(k=>k.id===presence)?.fingerprint??'—'}</code></p>:status.enrollmentEnabled&&!ticket?<label>{t('Публичный ключ')}<textarea required rows={3} maxLength={256} value={key} disabled={busy} onChange={e=>setKey(e.target.value)}/></label>:ticket&&status.enrollmentEnabled?<><label>{t(presence?'Одноразовый запрос присутствия':'Одноразовый запрос')}<textarea readOnly rows={4} value={ticket.payloadBase64}/></label><button type="button" className="btn secondary" disabled={busy} onClick={()=>void copy(ticket.payloadBase64??'')}>{t('Копировать')}</button><small>{t('Истекает')}: {new Date(ticket.expiresUtc).toLocaleString()}</small><label>{t('Подпись с телефона')}<textarea required rows={3} maxLength={128} disabled={busy} value={signature} onChange={e=>setSignature(e.target.value)}/></label></>:null}
  {presence&&!ticket&&<label>{t('Доставка запроса')}<select value={target} disabled={busy} onChange={e=>setTarget(e.target.value)}><option value="">{t('Ручной обмен подписью')}</option>{status.deliveryDevices?.map(device=><option key={device.id} value={device.id} disabled={!device.ready}>{device.name} · {device.ready?t('Недавний сигнал'):t('Нет недавнего сигнала')}</option>)}</select></label>}
  {(revoke||status.enrollmentEnabled)&&<><label>{t('Текущий пароль')}<input ref={password} required type="password" autoComplete="current-password" maxLength={256} disabled={busy}/></label><div className="row-actions"><button className="btn" disabled={busy||(!revoke&&(ticket?!signature.trim():!presence&&!key.trim()))}>{t(revoke?'Отозвать ключ':ticket?'Подтвердить подпись':'Создать запрос')}</button><button type="button" className="btn secondary" disabled={busy} onClick={reset}>{t('Отмена')}</button></div></>}
  </form>}
  {!ticket&&!revoke&&!presence&&status.presenceTestEnabled&&status.keys.filter(k=>!k.revokedUtc&&k.realm===status.pilotRealm&&k.kind==='mobile').map(k=><button key={'presence-'+k.id} type="button" className="btn secondary" disabled={busy} onClick={()=>{reset();setPresence(k.id)}}>{t('Проверка присутствия телефона')} · {k.fingerprint.slice(0,12)}</button>)}
  {!ticket&&!revoke&&!presence&&status.keys.filter(k=>!k.revokedUtc).map(k=><button key={k.id} type="button" className="btn secondary" disabled={busy} onClick={()=>{reset();setRevoke(k.id)}}>{t('Отозвать ключ')} · {k.fingerprint.slice(0,12)}</button>)}
 </section>
}
