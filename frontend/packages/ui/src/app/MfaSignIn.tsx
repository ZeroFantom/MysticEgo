import {useState,type FormEvent} from 'react';
import {browserAuthRequest} from '../app/browserSession';
import {useLocale} from '../app/presentation';
import {ErrorBanner} from '../components/primitives';
import type {Session} from '../app/context';

// Local HTTPS pilot only; server capability must be present before rendering.
// Challenge and refresh credentials stay in HttpOnly cookies, never JS storage.
export function MfaSignIn({session,onLogin,onCancel}:{session:Session;onLogin:(s:Session)=>void;onCancel:()=>void}){
 const t=useLocale();
 const [login,setLogin]=useState(''),[password,setPassword]=useState(''),[code,setCode]=useState('');
 const [pending,setPending]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function submit(event:FormEvent){
  event.preventDefault();if(busy)return;setBusy(true);setError('');
  try{
   if(!pending){
    const res=await browserAuthRequest('mfa/begin',{login,password});setPassword('');
    if(!res.ok)throw Error('MFA: '+res.status);
    const data=await res.json();
    if(data.mfaRequired!==true||data.expiresInSeconds!==300||data.accessToken||data.refreshToken||data.challenge)
     throw Error('MFA: invalid response');
    setPending(true);return;
   }
   const res=await browserAuthRequest('mfa/complete',{code});setCode('');
   if(!res.ok)throw Error('MFA: '+res.status);
   const data=await res.json();
   if(typeof data.accessToken!=='string'||!data.accessToken||data.refreshToken||data.user?.login!==login)
    throw Error('MFA: invalid session');
   onLogin({...session,authUrl:location.origin,token:data.accessToken,refreshToken:undefined,browserSession:true,username:login});
  }catch(e){setError(e instanceof Error?e.message:String(e));setPassword('');setCode('')}
  finally{setBusy(false)}
 }
 async function cancel(){
  if(busy)return;setBusy(true);setError('');
  try{
   const res=await browserAuthRequest('mfa/cancel');
   if(!res.ok)throw Error('MFA: '+res.status);
   setPassword('');setCode('');onCancel();
  }catch(e){setError(e instanceof Error?e.message:String(e))}
  finally{setBusy(false)}
 }
 return <form className="stack auth-form" onSubmit={submit}>
  <p className="footnote">{t('MFA')} · {t('Пилотный режим по локальному HTTPS')}</p>
  {!pending?<><div className="auth-field"><label htmlFor="mfa-login">{t('Логин')}</label><input id="mfa-login" autoComplete="username" required maxLength={160} disabled={busy} value={login} onChange={e=>setLogin(e.target.value)}/></div>
   <div className="auth-field"><label htmlFor="mfa-password">{t('Пароль')}</label><input id="mfa-password" type="password" autoComplete="current-password" required maxLength={1024} disabled={busy} value={password} onChange={e=>setPassword(e.target.value)}/></div></>:
   <div className="auth-field"><label htmlFor="mfa-code">TOTP · {t('Код подтверждения')}</label>
    <input id="mfa-code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required disabled={busy} value={code} onChange={e=>setCode(e.target.value.replace(/[^0-9]/g,''))}/>
    <small>{t('5 минут · 5 попыток')}</small></div>}
  <ErrorBanner text={error}/>
  <button className="btn auth-submit" type="submit" disabled={busy}>{busy?t('Подождите…'):pending?t('Подтвердить'):t('Войти')}</button>
  <button className="btn secondary" type="button" disabled={busy} onClick={()=>void cancel()}>{t('Отмена')}</button>
 </form>
}
