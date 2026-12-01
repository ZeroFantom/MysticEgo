import {useEffect,useRef,useState,type FormEvent} from 'react';
import {useApp,useRemote} from './context';
import {useLocale} from './presentation';
import {Panel,ErrorBanner} from '../components/primitives';
import {decode,encode,passkeyPilotSupported} from './PasskeySignIn';

type KeyRow={credentialHash:string;createdUtc:string;revokedUtc:string|null};
function creationOptions(value:unknown):PublicKeyCredentialCreationOptions{
 const o=value as {rp?:{id?:unknown;name?:unknown};user?:{id?:unknown;name?:unknown;displayName?:unknown};challenge?:unknown;pubKeyCredParams?:unknown;excludeCredentials?:unknown;authenticatorSelection?:{residentKey?:unknown;userVerification?:unknown};attestation?:unknown};
 if(o?.rp?.id!=='localhost'||o.authenticatorSelection?.residentKey!=='required'||o.authenticatorSelection.userVerification!=='required'||o.attestation!=='none'||
  typeof o.user?.name!=='string'||typeof o.user.displayName!=='string'||!Array.isArray(o.pubKeyCredParams)||
  !o.pubKeyCredParams.some(k=>k?.type==='public-key'&&k.alg===-7)||!Array.isArray(o.excludeCredentials)||o.excludeCredentials.length>20)throw Error('Passkey: invalid creation options');
 const challenge=decode(o.challenge,32),handle=decode(o.user.id,64);if(challenge.length!==32||handle.length!==16)throw Error('Passkey: invalid challenge');
 return {rp:{id:'localhost',name:'MysticEgo'},user:{id:handle,name:o.user.name,displayName:o.user.displayName},
  challenge,pubKeyCredParams:[{type:'public-key',alg:-7}],timeout:90000,attestation:'none',
  authenticatorSelection:{residentKey:'required',requireResidentKey:true,userVerification:'required'},
  excludeCredentials:o.excludeCredentials.map(k=>{if(k?.type!=='public-key')throw Error('Passkey: invalid descriptor');return {type:'public-key',id:decode(k.id,1024)}})};
}
function serialize(credential:Credential|null){
 if(!(credential instanceof PublicKeyCredential)||!(credential.response instanceof AuthenticatorAttestationResponse))throw Error('Passkey: invalid registration');
 const r=credential.response;
 return {id:credential.id,rawId:encode(credential.rawId),type:credential.type,clientExtensionResults:{},
  response:{attestationObject:encode(r.attestationObject),clientDataJSON:encode(r.clientDataJSON),transports:typeof r.getTransports==='function'?r.getTransports():[]}};
}
export function PasskeyManagement(){
 const {session}=useApp(),t=useLocale();
 const [password,setPassword]=useState(''),[code,setCode]=useState(''),[target,setTarget]=useState<string|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const active=useRef<AbortController|null>(null);
 useEffect(()=>()=>{active.current?.abort()},[]);
 const supported=typeof navigator.credentials?.create==='function'&&passkeyPilotSupported()&&session.authUrl.replace(/\/$/,'')===location.origin&&!!session.token;
 async function call(action:'list'|'begin'|'complete'|'revoke',body?:unknown,signal?:AbortSignal){
  if(!supported)throw Error('Passkey: local pilot unavailable');
  const res=await fetch('/api/auth/browser/passkey/manage/'+action,{method:body===undefined?'GET':'POST',
   headers:{Authorization:'Bearer '+session.token,'X-Mystic-Browser':'1',...(body===undefined?{}:{'Content-Type':'application/json'})},
   body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',credentials:'omit',redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(15000)]):AbortSignal.timeout(15000)});
  if(!res.ok)throw Error('Passkey: '+res.status);return res;
 }
 const keys=useRemote(async()=>{
  if(!supported)return null;
  const policy=await fetch('/api/auth/browser/status',{cache:'no-store',credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(8000)});
  if(!policy.ok||(await policy.json()).passkeyPilot!==true)return null;
  const data=await (await call('list')).json();
  if(!Array.isArray(data)||data.length>20||data.some(k=>typeof k?.credentialHash!=='string'||!/^[a-f0-9]{64}$/.test(k.credentialHash)||typeof k.createdUtc!=='string'||!Number.isFinite(Date.parse(k.createdUtc))||(k.revokedUtc!==null&&(typeof k.revokedUtc!=='string'||!Number.isFinite(Date.parse(k.revokedUtc))))))throw Error('Passkey: invalid key list');
  return data as KeyRow[];
 },[supported,session.token]);
 async function submit(event:FormEvent){
  event.preventDefault();if(busy||!keys.value||keys.error||!target)return;setBusy(true);setError('');setNotice('');
  const controller=new AbortController();active.current=controller;
  try{
   if(target==='new'){
    const data=await (await call('begin',{password,code:code||null},controller.signal)).json();
    if(typeof data.challenge!=='string'||!/^[0-9a-f-]{36}$/i.test(data.challenge)||data.expiresInSeconds!==120||data.accessToken||data.refreshToken)throw Error('Passkey: invalid response');
    const attestation=serialize(await navigator.credentials.create({publicKey:creationOptions(data.options),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(90000)])}));
    await call('complete',{challenge:data.challenge,password,attestation},controller.signal);
    setNotice(t('Ключ зарегистрирован.'));keys.reload();
   }else{
    await call('revoke',{credentialHash:target,password,code:code||null},controller.signal);
    setNotice(t('Ключ отозван. Все refresh-сессии завершены; войдите заново.'));
   }
   setTarget(null);
  }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:String(e))}finally{if(!controller.signal.aborted){setPassword('');setCode('');setBusy(false)}active.current=null}
 }
 return <Panel title="Passkeys · WebAuthn" aside={<button type="button" className="btn secondary" onClick={keys.reload} disabled={busy||keys.loading}>{t('Обновить')}</button>}>
  <ErrorBanner text={error||keys.error}/>
  {notice&&<p role="status">{notice}</p>}
  {keys.loading?<p>{t('Подождите…')}</p>:!keys.value||keys.error?<p className="footnote">{t('Управление Passkeys доступно только в локальном тестовом режиме.')}</p>:<>
   <p className="footnote">Local HTTPS pilot</p>
   <div className="account-session-grid">{keys.value.map(k=><article className="account-session-card" key={k.credentialHash}>
    <strong>{t(k.revokedUtc?'Отозван':'Активен')}</strong><code>{k.credentialHash.slice(0,12)}…</code><small>{new Date(k.createdUtc).toLocaleString()}</small>
    {!k.revokedUtc&&<button type="button" className="btn secondary" disabled={busy||!!target} onClick={()=>setTarget(k.credentialHash)}>{t('Отозвать')}</button>}
   </article>)}</div>
   {!keys.value.length&&<p>{t('Нет зарегистрированных ключей.')}</p>}
   <button type="button" className="btn" disabled={busy||!!target||keys.value.length>=20} onClick={()=>setTarget('new')}>{t('Добавить Passkey')}</button>
   {target&&<form className="stack auth-form" onSubmit={submit}>
    <p>{t(target==='new'?'Подтвердите регистрацию ключа.':'Отзыв ключа завершит все refresh-сессии аккаунта. Подтвердите действие.')}</p>
    <label htmlFor="passkey-manage-password">{t('Пароль')}</label><input id="passkey-manage-password" type="password" autoComplete="current-password" required maxLength={1024} disabled={busy} value={password} onChange={e=>setPassword(e.target.value)}/>
    <label htmlFor="passkey-manage-code">TOTP</label><input id="passkey-manage-code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} disabled={busy} value={code} onChange={e=>setCode(e.target.value.replace(/[^0-9]/g,''))}/>
    <small>{t('Если MFA подключена, введите свежий код. После попытки регистрации может потребоваться ожидание до пяти минут.')}</small>
    <button className="btn" type="submit" disabled={busy}>{t('Подтвердить')}</button>
    <button className="btn secondary" type="button" disabled={busy} onClick={()=>{setTarget(null);setPassword('');setCode('')}}>{t('Отмена')}</button>
   </form>}
  </>}
 </Panel>
}
