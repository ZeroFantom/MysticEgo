import {useEffect,useRef,useState} from 'react';
import {Smartphone} from 'lucide-react';
import {useApp,useRemote} from './context';
import {browserAuthRequest} from './browserSession';
import {Panel,ErrorBanner} from '../components/primitives';
type Status={enabled:boolean;linked:boolean;linkedUtc?:string};
type Challenge={challengeId:string;expires:string};
export function PhoneLinkPanel(){
 const {session,preferenceScope,setSession}=useApp();
 const eligible=location.protocol==='https:'&&session.authUrl.replace(/\/$/,'')===location.origin&&!!session.token;
 const [number,setNumber]=useState(''),[password,setPassword]=useState(''),[code,setCode]=useState(''),[consent,setConsent]=useState(false);
 const [challenge,setChallenge]=useState<Challenge|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [unlink,setUnlink]=useState(false);
 const epoch=useRef(0);
 useEffect(()=>{epoch.current++;setNumber('');setPassword('');setCode('');setConsent(false);setChallenge(null);setUnlink(false);setBusy(false);setError('');return()=>{epoch.current++}},[preferenceScope]);
 async function request<T>(path:string,body?:unknown):Promise<T>{
  const response=await fetch('/api/auth/external/phone'+path,{method:body===undefined?'GET':'POST',credentials:'same-origin',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000),
   headers:{Authorization:'Bearer '+session.token,...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
  if(!response.ok)throw Error('Не удалось выполнить операцию · HTTP '+response.status);
  if(response.status===204&&body!==undefined)return undefined as T;
  // A preview without this optional Auth route can return the SPA document with HTTP 200.
  if(response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')
   throw Error('Сервис подтверждения номера недоступен.');
  try{return await response.json() as T}
  catch{throw Error('Сервис подтверждения номера вернул некорректный ответ.')}
 }
 const status=useRemote(()=>eligible?request<Status>(''):Promise.resolve(null),[eligible,preferenceScope,session.token]);
 async function run(action:'start'|'confirm'|'unlink'){
  if(busy||!eligible)return;const current=epoch.current;
  setBusy(true);setError('');
  try{
   if(action==='start'){const result=await request<Challenge>('/start',{number:number.trim(),password,consent});if(current===epoch.current)setChallenge(result)}
   else if(action==='confirm'){if(!challenge)return;await request('/confirm',{challengeId:challenge.challengeId,code,password});if(current===epoch.current){setChallenge(null);setNumber('');setConsent(false);setCode('');status.reload()}}
   else{await request('/unlink',{password});if(current!==epoch.current)return;if(session.browserSession)await browserAuthRequest('logout').catch(()=>{});if(current===epoch.current)setSession({...session,token:'',refreshToken:undefined,browserSession:undefined,username:undefined})}
  }catch(e){if(current===epoch.current)setError(String(e))}
  finally{if(current===epoch.current){setPassword('');setCode('');setBusy(false)}}
 }
 return <Panel title="Номер телефона">
  <div className="stack"><p><Smartphone size={18} aria-hidden="true"/> Подтверждение владения номером через SMS. Не используется для входа или восстановления аккаунта.</p>
  {!eligible?<p>Откройте официальный HTTPS-портал для управления номером.</p>:<>
   <ErrorBanner text={error}/>
   {status.error?<><p role="status">Не удалось проверить привязку номера.</p>
    <button type="button" className="btn secondary" disabled={status.loading||busy} onClick={status.reload}>Обновить</button></>:
    status.loading&&!status.value?<p>Проверка…</p>:status.value?.linked?<><p>Номер подтверждён {status.value.linkedUtc?new Date(status.value.linkedUtc).toLocaleDateString():''}. Полный номер не хранится в профиле.</p>
    {!unlink?<button className="btn secondary" onClick={()=>setUnlink(true)}>Отвязать номер</button>:<><p>Все сессии будут отозваны; потребуется снова войти.</p><label>Текущий пароль<input type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)}/></label><button className="btn" disabled={busy||!password} onClick={()=>void run('unlink')}>Подтвердить отвязку</button><button className="btn secondary" disabled={busy} onClick={()=>{setUnlink(false);setPassword('')}}>Отмена</button></>}
   </>:status.value?.enabled&&!status.error?<><form className="stack" onSubmit={e=>{e.preventDefault();void run(challenge?'confirm':'start')}}>
    <label>Номер в международном формате<input type="tel" autoComplete="tel" placeholder="+46700000000" value={number} disabled={busy||!!challenge} maxLength={16} onChange={e=>{setNumber(e.target.value);setConsent(false)}} required/></label>
    {challenge?<><p>Введите код из SMS. Действует до {new Date(challenge.expires).toLocaleTimeString()}.</p><label>Код<input inputMode="numeric" autoComplete="one-time-code" value={code} maxLength={10} onChange={e=>setCode(e.target.value)} required/></label></>:<label className="check-row"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/> Согласен на передачу номера SMS-провайдеру для подтверждения и получение сообщения.</label>}
    <label>Текущий пароль<input type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required/></label>
    <button className="btn" disabled={busy||!password||(challenge?!/^[0-9]{4,10}$/.test(code):!consent||!/^\+[1-9][0-9]{6,14}$/.test(number.trim()))}>{challenge?'Подтвердить номер':'Получить SMS'}</button>
    {challenge&&<button type="button" className="btn secondary" disabled={busy} onClick={()=>{setChallenge(null);setPassword('');setCode('');setConsent(false)}}>Отмена</button>}
   </form><p className="footnote">Повторный запрос не раньше 10 минут. Номер не публикуется и не добавляется в контакты других участников.</p></>:<p>SMS-подтверждение пока не настроено или недоступно.</p>}
  </>}
  </div>
 </Panel>;
}
