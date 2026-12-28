import {useEffect,useRef,useState} from 'react';
import {useApp} from './context';
import {useLocale,usePresentation} from './presentation';
import {browserAuthRequest} from './browserSession';
import {providerAuthorization,type ExternalProvider,type LinkProvider} from './ExternalSignIn';
import {Panel,ErrorBanner} from '../components/primitives';
import './external-accounts.css';

type Key={provider:string;realm:string;subject:string};
type Identity=Key&{linkedUtc:string};
type BotOption={provider:ExternalProvider;realm:string};
type Data={telegramLinkEnabled:boolean;vkLinkEnabled:boolean;googleLinkEnabled?:boolean;githubLinkEnabled?:boolean;twitchLinkEnabled?:boolean;youtubeLinkEnabled?:boolean;discordLinkEnabled?:boolean;messengerLinks?:BotOption[];identities:Identity[]};
type Audit={provider:string;realm:string;action:string;occurredUtc:string;revokedSessions:number};
type Pending={provider:LinkProvider;code:string;url?:string;bot?:boolean;realm?:string;expires:number};
const providerName=(p:string)=>p==='telegram'?'Telegram':p==='vk'?'VK ID':p==='google'?'Google':p==='github'?'GitHub':p==='twitch'?'Twitch':p==='youtube'?'YouTube':p==='discord'?'Discord':p;
export function ExternalAccountsPanel({developer=false,showWhenUnavailable=false}:{developer?:boolean;showWhenUnavailable?:boolean}={}){
 const {session,preferenceScope,setSession}=useApp(),t=useLocale(),{value:locale}=usePresentation();
 const [data,setData]=useState<Data|null>(null),[audit,setAudit]=useState<Audit[]>([]);
 const [pending,setPending]=useState<Pending|null>(null),[candidate,setCandidate]=useState<Key|null>(null),[remove,setRemove]=useState<Identity|null>(null);
 const [selected,setSelected]=useState<LinkProvider>("telegram");
 const [password,setPassword]=useState(''),[busy,setBusy]=useState(false),[problem,setProblem]=useState('');
 const epoch=useRef(0),latest=useRef(session);latest.current=session;
 const eligible=location.protocol==='https:'&&session.authUrl.replace(/\/$/,'')===location.origin&&!!session.token&&!!preferenceScope;
 async function request<T>(route:string,body?:unknown,token=session.token):Promise<T>{
  const r=await fetch('/api/auth/external'+route,{method:body===undefined?'GET':'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
   headers:{Authorization:'Bearer '+token,...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw Error('HTTP '+r.status);
  return r.status===204?undefined as T:await r.json() as T;
 }
 async function refresh(id:number){
  const next=await request<Data>('',undefined,latest.current.token);
  const rows=await request<Audit[]>('/audit',undefined,latest.current.token);
  if(id===epoch.current){setData(next);setAudit(rows)}
 }
 useEffect(()=>{
  const id=++epoch.current;setData(null);setAudit([]);setPending(null);setCandidate(null);setRemove(null);setPassword('');setProblem('');setBusy(false);
  if(eligible)void refresh(id).catch(()=>{if(id===epoch.current)setProblem(t('Не удалось получить состояние подключённых аккаунтов.'))});
  return()=>{epoch.current++};
 },[preferenceScope,eligible]);
 async function run(work:(id:number)=>Promise<void>){
  if(busy||!eligible)return;const id=epoch.current;
  setBusy(true);setProblem('');
  try{await work(id)}catch{if(id===epoch.current)setProblem(t(work===refresh?'Не удалось получить состояние подключённых аккаунтов.':'Операция недоступна. Проверьте пароль, состояние привязки и срок действия запроса.'))}
  finally{if(id===epoch.current){setPassword('');setBusy(false)}}
 }
 async function start(id:number){
  const provider=selected;
  const result=await request<{linkCode:string;authorizationUrl:string;expiresInSeconds:number}>('/'+provider+'/start',{password});
  const url=providerAuthorization(provider,result.authorizationUrl);
  if(!url||!/^[A-Za-z0-9_-]{43}$/.test(result.linkCode)||result.expiresInSeconds!==300)throw Error();
  if(id===epoch.current){setPending({provider,code:result.linkCode,url,expires:Date.now()+300000});setCandidate(null)}
 }
 async function startBot(id:number,bot:BotOption){
  const result=await request<{linkCode:string;expiresInSeconds:number}>('/bot/'+bot.provider+'/start',{password});
  if(!/^[A-Za-z0-9_-]{43}$/.test(result.linkCode)||result.expiresInSeconds!==300)throw Error();
  if(id===epoch.current){setPending({provider:bot.provider,bot:true,realm:bot.realm,code:result.linkCode,expires:Date.now()+300000});setCandidate(null)}
 }
 async function inspect(id:number){
  if(!pending||pending.expires<=Date.now())throw Error();
  const result=await request<Key>((pending.bot?'/bot/':'/')+pending.provider+'/candidate',{linkCode:pending.code});
  if(result.provider!==pending.provider||typeof result.realm!=='string'||typeof result.subject!=='string'||pending.bot&&result.realm!==pending.realm)throw Error();
  if(id===epoch.current)setCandidate(result);
 }
 async function confirm(id:number){
  if(!pending||!candidate||pending.expires<=Date.now())throw Error();
  await request((pending.bot?'/bot/':'/')+pending.provider+'/confirm',{linkCode:pending.code,...candidate,password});
  if(id===epoch.current){setPending(null);setCandidate(null);await refresh(id)}
 }
 async function unlink(id:number){
  if(!remove)return;
  await request('/unlink',{provider:remove.provider,realm:remove.realm,subject:remove.subject,password});
  if(id!==epoch.current)return;
  const previous=latest.current;
  if(previous.browserSession)await browserAuthRequest('logout').catch(()=>{});
  if(id===epoch.current)setSession({...previous,token:'',refreshToken:undefined,browserSession:undefined,username:undefined});
 }
 const bots=(data?.messengerLinks??[]).filter(b=>(b.provider==='telegram'||b.provider==='vk')&&/^bot:[1-9][0-9]{0,19}$/.test(b.realm)&&!data?.identities.some(x=>x.provider===b.provider&&x.realm===b.realm));
 const providers:LinkProvider[]=developer?['github']:['google','telegram','vk','twitch','youtube','discord'];
 const enabled=(p:LinkProvider)=>p==='telegram'?data?.telegramLinkEnabled:p==='vk'?data?.vkLinkEnabled:p==='google'?data?.googleLinkEnabled:p==='twitch'?data?.twitchLinkEnabled:p==='youtube'?data?.youtubeLinkEnabled:p==='discord'?data?.discordLinkEnabled:data?.githubLinkEnabled;
 const linked=(p:LinkProvider)=>data?.identities.find(x=>x.provider===p&&!x.realm.startsWith('bot:'));
 const available=providers.filter(p=>enabled(p)&&!linked(p));
 const visibleIdentities=data?.identities.filter(x=>developer?x.provider==='github':x.provider!=='github')??[];
 useEffect(()=>{if(!pending&&!available.includes(selected)&&available.length)setSelected(available[0])},[available.join(','),pending,selected]);
 if(developer&&!showWhenUnavailable&&(!data||!data.githubLinkEnabled&&!linked('github')))return null;
 return <Panel title={t(developer?'Аккаунт разработчика GitHub':'Подключённые аккаунты')}>
  <div className="stack external-accounts">
   {data?<ErrorBanner text={problem}/>:problem&&<div className="error-banner" role="alert">{problem}</div>}
   <p>{t(developer?'Личный GitHub не заменяет серверный токен репозитория и не выдаёт права разработчика.':'Внешние аккаунты связаны с вашим существующим аккаунтом MysticEgo. Они не создают нового персонажа.')}</p>
   {!eligible&&<p>{t('Привязка доступна через защищённую веб-панель HTTPS.')}</p>}
   {eligible&&!data&&<button className="btn secondary" disabled={busy||!problem} onClick={()=>void run(refresh)}>{t('Обновить')}</button>}
   <div className="external-provider-grid">{data&&providers.map(p=>{const identity=linked(p);return <article key={p} className="external-provider-card" data-linked={!!identity}><div className="external-provider-heading"><span className="external-provider-mark" data-provider={p} aria-hidden="true">{p==='github'?'GH':p==='google'?'G':p==='telegram'?'TG':p==='twitch'?'TW':p==='youtube'?'YT':p==='discord'?'DC':'VK'}</span><div><strong>{providerName(p)}</strong><small>{t(identity?'Подключён':!data?'Нет данных':enabled(p)?'Не подключён':'Недоступно')}</small></div></div>{identity?<><small>{t('Проверенный идентификатор')}: {identity.subject}</small><small>{new Date(identity.linkedUtc).toLocaleString(locale.language)}</small></>:null}
   {identity?<button className="btn secondary" disabled={busy||!!pending} onClick={()=>{setRemove(identity);setPassword('')}}>{t('Отвязать')}</button>:<button className="btn secondary" disabled={!eligible||!enabled(p)||busy||!!pending||!!remove} onClick={()=>{setSelected(p);setPassword('')}}>{t('Подключить')}</button>}</article>})}</div>
   <div className="external-provider-grid">{visibleIdentities.filter(row=>row.realm.startsWith('bot:')).map(row=><article className="panel" key={JSON.stringify([row.provider,row.realm,row.subject])}><strong>{providerName(row.provider)}{row.realm.startsWith('bot:')?' · '+t('Чат-бот'):''}</strong><p>{row.subject}</p><small>{new Date(row.linkedUtc).toLocaleString(locale.language)}</small><div><button className="btn secondary" disabled={busy||!!pending} onClick={()=>{setRemove(row);setPassword('')}}>{t('Отвязать')}</button></div></article>)}</div>
   {!developer&&!remove&&!pending&&bots.length>0&&<section className="panel stack">
    <strong>{t('Подключение чат-ботов')}</strong>
    <p>{t('Привяжите чат-бот отдельно от внешнего входа. Используйте только официальный бот MysticEgo.')}</p>
    <label>{t('Текущий пароль')}<input type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)}/></label>
    {bots.map(bot=><button key={bot.provider+bot.realm} type="button" className="btn secondary" disabled={busy||!password} onClick={()=>void run(id=>startBot(id,bot))}>{t('Подключить чат-бот')} · {providerName(bot.provider)}</button>)}
   </section>}
   {!remove&&(pending||available.length>0)&&<section className="panel stack">
    <strong>{providerName(pending?.provider??selected)}{pending?.bot?' · '+t('Чат-бот'):''}</strong>
    {!pending&&<label>{t('Провайдер')}<select value={selected} disabled={busy} onChange={e=>{setSelected(e.target.value as LinkProvider);setPassword('')}}>{available.map(p=><option key={p} value={p}>{providerName(p)}</option>)}</select></label>}
    {!pending?<><label>{t('Текущий пароль')}<input type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)}/></label><button className="btn" disabled={busy||!password||!available.includes(selected)} onClick={()=>void run(start)}>{t('Начать привязку')}</button></>:<>
     {!candidate?<>{pending.bot?<><p>{t('Отправьте эту одноразовую команду только в личный чат официального бота MysticEgo. Код действует пять минут.')}</p><code style={{overflowWrap:'anywhere'}}>/link {pending.code}</code></>:<a className="btn secondary" href={pending.url} target="_blank" rel="noopener noreferrer">{t('Подтвердить у провайдера')}</a>}<button className="btn" disabled={busy} onClick={()=>void run(inspect)}>{t('Проверить подтверждение')}</button></>:<>
      <p>{t('Проверенный идентификатор')}: <strong>{candidate.subject}</strong></p>
      <p>{t('Подтверждайте только свой аккаунт. Если не можете проверить идентификатор, отмените привязку.')}</p>
      <label>{t('Текущий пароль')}<input type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)}/></label>
      <button className="btn" disabled={busy||!password} onClick={()=>void run(confirm)}>{t('Подтвердить привязку')}</button></>}
     <button className="btn secondary" disabled={busy} onClick={()=>{setPending(null);setCandidate(null);setPassword('')}}>{t('Отмена')}</button></>}
   </section>}
   {remove&&<section className="panel stack"><strong>{t('Отвязать')} {providerName(remove.provider)}</strong><p>{t('Все сессии аккаунта будут отозваны. Войдите снова по паролю.')}</p><label>{t('Текущий пароль')}<input type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)}/></label><button className="btn" disabled={busy||!password} onClick={()=>void run(unlink)}>{t('Подтвердить')}</button><button className="btn secondary" disabled={busy} onClick={()=>{setRemove(null);setPassword('')}}>{t('Отмена')}</button></section>}
   {audit.length>0&&<details><summary>{t('История безопасности внешних аккаунтов')}</summary>{audit.filter(row=>developer?row.provider==='github':row.provider!=='github').map((row,i)=><p key={i}>{new Date(row.occurredUtc).toLocaleString(locale.language)} · {providerName(row.provider)} · {t(row.action==='linked'?'Привязка':row.action==='unlinked'?'Отвязка':row.action==='login'?'Вход':row.action)}{row.revokedSessions>0?' · '+row.revokedSessions:''}</p>)}</details>}
  </div>
 </Panel>
}
