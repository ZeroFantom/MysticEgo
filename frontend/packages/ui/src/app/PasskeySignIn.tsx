import {useState,type FormEvent} from 'react';
import {browserAuthRequest} from './browserSession';
import {useLocale} from './presentation';
import {ErrorBanner} from '../components/primitives';
import type {Session} from './context';

export function passkeyPilotSupported(){
 return location.protocol==='https:'&&location.hostname==='localhost'&&window.isSecureContext&&
  typeof PublicKeyCredential!=='undefined'&&typeof navigator.credentials?.get==='function';
}
export function decode(value:unknown,max:number):Uint8Array<ArrayBuffer>{
 if(typeof value!=='string'||!value||value.length>max*2||!/^[A-Za-z0-9_-]+$/.test(value))throw Error('Passkey: invalid options');
 const raw=atob(value.replace(/-/g,'+').replace(/_/g,'/'));
 if(raw.length>max)throw Error('Passkey: invalid options');
 return Uint8Array.from(raw,c=>c.charCodeAt(0));
}
export function encode(value:ArrayBuffer){
 return btoa(String.fromCharCode(...new Uint8Array(value))).replace(/=+$/,'').replace(/\+/g,'-').replace(/\//g,'_');
}
export function assertionOptions(value:unknown):PublicKeyCredentialRequestOptions{
 const o=value as {rpId?:unknown;challenge?:unknown;userVerification?:unknown;allowCredentials?:unknown};
 if(!o||o.rpId!=='localhost'||o.userVerification!=='required'||!Array.isArray(o.allowCredentials)||
  o.allowCredentials.length<1||o.allowCredentials.length>20)throw Error('Passkey: invalid options');
 const challenge=decode(o.challenge,32);
 if(challenge.length!==32)throw Error('Passkey: invalid challenge');
 return {rpId:'localhost',challenge,userVerification:'required',timeout:90000,
  allowCredentials:o.allowCredentials.map(k=>{
   if(k?.type!=='public-key')throw Error('Passkey: invalid credential descriptor');
   return {type:'public-key',id:decode(k.id,1024)};
  })};
}
export function serializeAssertion(credential:Credential|null){
 if(!(credential instanceof PublicKeyCredential)||!(credential.response instanceof AuthenticatorAssertionResponse))
  throw Error('Passkey: invalid authenticator response');
 const r=credential.response;
 return {id:credential.id,rawId:encode(credential.rawId),type:credential.type,clientExtensionResults:{},
  response:{authenticatorData:encode(r.authenticatorData),clientDataJSON:encode(r.clientDataJSON),
   signature:encode(r.signature),userHandle:r.userHandle?encode(r.userHandle):null}};
}
export function PasskeySignIn({session,onLogin,onCancel}:{session:Session;onLogin:(s:Session)=>void;onCancel:()=>void}){
 const t=useLocale();
 const [login,setLogin]=useState(''),[code,setCode]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function submit(event:FormEvent){
  event.preventDefault();if(busy||!passkeyPilotSupported())return;
  setBusy(true);setError('');let began=false;
  try{
   const begin=await browserAuthRequest('passkey/begin',{login});
   if(!begin.ok)throw Error('Passkey: '+begin.status);
   began=true;
   const data=await begin.json();
   if(data.expiresInSeconds!==120||data.challenge||data.accessToken||data.refreshToken)throw Error('Passkey: invalid response');
   const publicKey=assertionOptions(data.options);
   const assertion=serializeAssertion(await navigator.credentials.get({publicKey,signal:AbortSignal.timeout(90000)}));
   const complete=await browserAuthRequest('passkey/complete',{assertion,code:code||null});
   if(!complete.ok)throw Error('Passkey: '+complete.status);
   const result=await complete.json();
   if(typeof result.accessToken!=='string'||!result.accessToken||result.refreshToken||result.user?.login!==login)
    throw Error('Passkey: invalid session');
   onLogin({...session,authUrl:location.origin,token:result.accessToken,refreshToken:undefined,browserSession:true,username:login});
  }catch(e){if(began)await browserAuthRequest('passkey/cancel').catch(()=>{});setError(e instanceof Error?e.message:String(e))}
  finally{setCode('');setBusy(false)}
 }
 async function cancel(){
  if(busy)return;setBusy(true);
  try{const response=await browserAuthRequest('passkey/cancel');if(!response.ok)throw Error('Passkey: '+response.status);setCode('');onCancel()}
  catch(e){setError(e instanceof Error?e.message:String(e))}finally{setBusy(false)}
 }
 return <form className="stack auth-form" onSubmit={submit}>
  <p className="footnote">Passkeys · {t('Пилотный режим по локальному HTTPS')}</p>
  <div className="auth-field"><label htmlFor="passkey-login">{t('Логин')}</label><input id="passkey-login" required autoComplete="username" maxLength={160} value={login} disabled={busy} onChange={e=>setLogin(e.target.value)}/></div>
  <div className="auth-field"><label htmlFor="passkey-code">TOTP · {t('Код подтверждения')}</label>
   <input id="passkey-code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} disabled={busy} onChange={e=>setCode(e.target.value.replace(/[^0-9]/g,''))}/>
   <small>{t('Если MFA подключена, введите код.')}</small></div>
  <ErrorBanner text={error}/>
  <button className="btn auth-submit" type="submit" disabled={busy}>{busy?t('Подождите…'):'Passkey'}</button>
  <button className="btn secondary" type="button" disabled={busy} onClick={()=>void cancel()}>{t('Отмена')}</button>
 </form>
}
