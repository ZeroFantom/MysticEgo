import {useRef,useState} from 'react';
import {useLocale} from './presentation';
import {ErrorBanner} from '../components/primitives';

export type DarkIdentityStatus={enrollmentEnabled:boolean;loginEnabled:boolean;recoveryEnabled:boolean;authorityEnabled:boolean;pilotOwner?:string;pilotRealm?:string;managementOrigin?:string;keys:{id:string;kind:string;fingerprint:string;createdUtc:string;revokedUtc?:string|null}[]};
type Ticket={id:string;payloadBase64:string;expiresUtc:string};
export function DarkIdentityPilot({status,request,reload}:{status:DarkIdentityStatus;request:<T>(route:string,body?:unknown)=>Promise<T>;reload:()=>void}){
 const t=useLocale(),[key,setKey]=useState(''),[signature,setSignature]=useState(''),[ticket,setTicket]=useState<Ticket|null>(null);
 const [revoke,setRevoke]=useState(''),[busy,setBusy]=useState(false),[problem,setProblem]=useState(''),[message,setMessage]=useState('');
 const password=useRef<HTMLInputElement>(null),lock=useRef(false);
 function reset(){setTicket(null);setSignature('');setKey('');setRevoke('');if(password.current)password.current.value=''}
 async function submit(){
  if(lock.current||!password.current?.value)return;
  if(!revoke&&!status.enrollmentEnabled)return;
  const secret=password.current.value;password.current.value='';lock.current=true;setBusy(true);setProblem('');setMessage('');
  try{
   if(revoke){if(!status.keys.some(k=>k.id===revoke&&!k.revokedUtc))throw Error('Candidate unavailable');await request('dark-identity/revoke',{id:revoke,password:secret});reset();setMessage(t('Кандидатный ключ отозван.'));reload()}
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
  <form className="stack" onSubmit={e=>{e.preventDefault();void submit()}}>
  {revoke?<p>{t('Подтвердите отзыв кандидатного ключа')}: <code>{status.keys.find(k=>k.id===revoke)?.fingerprint??'—'}</code></p>:status.enrollmentEnabled&&!ticket?<label>{t('Публичный ключ')}<textarea required rows={3} maxLength={256} value={key} disabled={busy} onChange={e=>setKey(e.target.value)}/></label>:ticket&&status.enrollmentEnabled?<><label>{t('Одноразовый запрос')}<textarea readOnly rows={4} value={ticket.payloadBase64}/></label><button type="button" className="btn secondary" disabled={busy} onClick={()=>void copy(ticket.payloadBase64)}>{t('Копировать')}</button><small>{t('Истекает')}: {new Date(ticket.expiresUtc).toLocaleString()}</small><label>{t('Подпись с телефона')}<textarea required rows={3} maxLength={128} disabled={busy} value={signature} onChange={e=>setSignature(e.target.value)}/></label></>:null}
  {(revoke||status.enrollmentEnabled)&&<><label>{t('Текущий пароль')}<input ref={password} required type="password" autoComplete="current-password" maxLength={256} disabled={busy}/></label><div className="row-actions"><button className="btn" disabled={busy||(!revoke&&(ticket?!signature.trim():!key.trim()))}>{t(revoke?'Отозвать ключ':ticket?'Подтвердить подпись':'Создать запрос')}</button><button type="button" className="btn secondary" disabled={busy} onClick={reset}>{t('Отмена')}</button></div></>}
  </form>
  {!revoke&&status.keys.filter(k=>!k.revokedUtc).map(k=><button key={k.id} type="button" className="btn secondary" disabled={busy} onClick={()=>{reset();setRevoke(k.id)}}>{t('Отозвать ключ')} · {k.fingerprint.slice(0,12)}</button>)}
 </section>
}
