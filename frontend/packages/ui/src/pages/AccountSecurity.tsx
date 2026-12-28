import {useEffect,useState} from 'react';
import {Smartphone,Monitor,Tablet,HelpCircle,KeyRound,ShieldCheck,Watch} from 'lucide-react';
import {QrApprove,deviceLabel,type SessionDevice} from '../app/QrSignIn';
import {MobileAgentPanel} from '../app/MobileAgentPanel';
import {MobilePcPanel} from '../app/MobilePcPanel';
import {LocalMobileLaunchPanel} from '../app/LocalMobileLaunchPanel';
import {useApp,useRemote} from '../app/context';
import {useLocale,usePresentation} from '../app/presentation';
import {Header,Panel,ErrorBanner} from '../components/primitives';
import {ExternalAccountsPanel} from '../app/ExternalAccountsPanel';
import {PhoneLinkPanel} from '../app/PhoneLinkPanel';
import {ProfileDialog} from '../components/ProfileDialog';
import {DarkIdentityPilot,type DarkIdentityStatus} from '../app/DarkIdentityPilot';
import {PasskeyManagement} from '../app/PasskeyManagement';
import {IdentityCenter} from '../app/IdentityCenter';
import './account-security.css';

type SessionRow={id?:string;current:boolean;createdUtc:string;lastSeenUtc:string;expiresUtc:string;userAgent?:string;device?:SessionDevice;ip?:string;legacy:boolean};
type Doc={version:string;url:string};
type Grant={deviceId:string;grantId:string;scope:string;policyVersion:string;grantedUtc:string};
type Consents={terms:Doc;privacy:Doc;license:Doc;permissionPolicyVersion:string;scopes:string[];enabledScopes:string[];accepted:boolean;grants:Grant[]};
function MfaStatusPanel(){
 const {session}=useApp(),t=useLocale();
 const status=useRemote(async()=>{
  const res=await fetch(session.authUrl.replace(/\/$/,'')+'/api/auth/mfa/status',{
   headers:{Authorization:'Bearer '+session.token},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)});
  if(res.status===404)return null;
  if(!res.ok)throw Error('HTTP '+res.status);
  const data=await res.json();
  if(!['not-enrolled','active','recovery-required'].includes(data.state)||data.enrollmentAvailable!==false)throw Error('MFA status unavailable');
  return data.state as 'not-enrolled'|'active'|'recovery-required';
 },[session.authUrl,session.token]);
 const labels={'not-enrolled':'Не подключено','active':'Подключено','recovery-required':'Требуется восстановление'};
 return <Panel title="MFA · TOTP" aside={<button type="button" className="btn secondary" onClick={status.reload} disabled={status.loading}>{t('Обновить')}</button>}>
  <ErrorBanner text={status.error}/>
  <p role="status">{status.loading?t('Подождите…'):status.error||!status.value?t('Статус недоступен'):t(labels[status.value])}</p>
  <p className="footnote">{t('Подключение и восстановление MFA пока недоступны.')}</p>
 </Panel>
}
export function AccountSecurity(){
 const {session,preferenceScope}=useApp(),t=useLocale(),{value}=usePresentation();
 const [problem,setProblem]=useState(''),[busy,setBusy]=useState(false),[confirm,setConfirm]=useState<string|null>(null);
 const [enabled,setEnabled]=useState<string[]>([]),[accepted,setAccepted]=useState(false);
 async function request<T>(route:string,body?:unknown):Promise<T>{
  const res=await fetch(session.authUrl.replace(/\/$/,'')+'/api/auth/'+route,{
   headers:{Authorization:'Bearer '+session.token,...(body!==undefined?{'Content-Type':'application/json'}:{})},method:body!==undefined?'POST':'GET',
   body:body!==undefined?JSON.stringify(body):undefined,signal:AbortSignal.timeout(12000),redirect:'error',cache:'no-store'
  });
  if(!res.ok)throw Error('HTTP '+res.status);
  return res.status===204?undefined as T:await res.json() as T;
 }
 const identity=useRemote(()=>request<DarkIdentityStatus>('dark-identity'),[preferenceScope,session.token],0,true);
 const sessions=useRemote(()=>request<SessionRow[]>('sessions'),[preferenceScope,session.token],30000,true);
 const consent=useRemote(()=>request<Consents>('consents'),[preferenceScope,session.token]);
 useEffect(()=>{setEnabled(consent.value?.enabledScopes??[]);setAccepted(consent.value?.accepted??false)},[consent.value]);
 useEffect(()=>{setConfirm(null);setProblem('')},[preferenceScope]);
 const date=(stamp:string)=>new Intl.DateTimeFormat(value.language,{dateStyle:'medium',timeStyle:'short'}).format(new Date(stamp));
 async function run(action:()=>Promise<unknown>){
  setBusy(true);setProblem('');
  try{await action();sessions.reload();consent.reload();setConfirm(null)}
  catch(e){setProblem(String(e))}finally{setBusy(false)}
 }
 return <div className="account-security-page">
  <Header title={t('Безопасность аккаунта')} description={t('Сессии, документы и разрешения устройств')}/>
  <ErrorBanner text={problem}/>
  <Panel title="DarkIdentity" aside={<button type="button" className="btn secondary" onClick={identity.reload} disabled={identity.loading}>{t('Обновить')}</button>}>
   <ErrorBanner text={identity.error}/><p>{t(identity.value?.enrollmentEnabled?'Доступен закрытый пилот регистрации кандидатного ключа. Вход и восстановление отключены.':'Целевая система доверенных ключей. Регистрация и вход по ключам пока закрыты.')}</p>
   <div className="account-session-grid">{[{name:'MysticEgo Mobile',icon:Smartphone,detail:'Главное доверенное устройство'},{name:'DarkCard',icon:KeyRound,detail:'Физический ключ восстановления'},{name:'DarkRing',icon:Watch,detail:'Делегированный ключ входа'}].map(item=><article className="account-session-card" key={item.name}><div className="session-device"><item.icon size={22}/><strong>{item.name}</strong></div><p>{t(item.detail)}</p><small>{t('Требует аппаратной проверки')}</small></article>)}</div>
   {identity.value&&<div className="stack"><p><ShieldCheck size={16}/> {t('Кандидатные ключи не дают прав авторизации.')}</p>{identity.value.keys.map(key=><article className="account-session-card" key={key.id}><strong>{key.kind}</strong><code className="session-agent">{key.fingerprint}</code><small>{date(key.createdUtc)} · {t(key.revokedUtc?'Отозван':'Кандидат')}</small></article>)}{!identity.value.keys.length&&<p>{t('Нет зарегистрированных кандидатных ключей.')}</p>}</div>}
   {identity.value&&!identity.error&&identity.value.managementOrigin===window.location.origin&&<DarkIdentityPilot key={preferenceScope} status={identity.value} request={request} reload={identity.reload}/>}
   <p className="footnote">{t('При потере телефона и DarkCard — только ручное подтверждение личности через почту разработчиков. Автоматического восстановления по почте нет.')}</p>
  </Panel>
  <IdentityCenter key={preferenceScope}/>
  <MfaStatusPanel key={preferenceScope}/>
  <PasskeyManagement key={preferenceScope}/>
  <QrApprove session={session}/>
  <p>{t('Связь устройств MCP доступна в раскрываемой панели над содержимым рабочего пространства.')}</p>
  <MobileAgentPanel/>
  <MobilePcPanel/>
  <LocalMobileLaunchPanel/>
  <Panel title={t('Активные сессии')} aside={<button className="btn secondary" disabled={busy} onClick={()=>sessions.reload()}>{t('Обновить')}</button>}>
   <ErrorBanner text={sessions.error}/>
   <p>{t('Тип устройства определяется по данным клиента.')}</p>
   <p>{t('Сессия считается активной до выхода, отзыва или истечения срока. Последняя активность — время обновления токена.')}</p>
   <div className="account-session-grid">
   {sessions.value?.map((row,index)=>{const device=row.device;const Icon=device?.kind==='mobile'?Smartphone:device?.kind==='tablet'?Tablet:device?.kind==='desktop'?Monitor:HelpCircle;return <article className="account-session-card" data-current={row.current} key={row.id??'legacy-'+index}>
    <strong>{row.current?t('Текущая сессия'):row.legacy?t('Старая сессия'):t('Другая сессия')}</strong>
    <div className="session-device"><Icon size={21} aria-hidden="true"/><span>{deviceLabel(device,row.userAgent,t)}</span></div>
    {row.userAgent&&<details><summary>{t('Сведения о клиенте')}</summary><small className="session-agent">{row.userAgent}</small></details>}
    <dl className="account-session-facts"><div><dt>IP</dt><dd>{row.ip||'—'}</dd></div><div><dt>{t('Последняя активность')}</dt><dd>{date(row.lastSeenUtc)}</dd></div><div><dt>{t('Создана')}</dt><dd>{date(row.createdUtc)}</dd></div><div><dt>{t('Истекает')}</dt><dd>{date(row.expiresUtc)}</dd></div></dl>
    {!row.current&&row.id&&<div className="account-session-actions"><button className="btn secondary" disabled={busy} onClick={()=>setConfirm(row.id!)}>{t('Завершить сессию')}</button></div>}
   </article>})}
   </div>
   <div className="account-security-actions"><button className="btn secondary" disabled={busy||!sessions.value?.some(x=>!x.current&&x.id)} onClick={()=>setConfirm('others')}>{t('Завершить все остальные сессии')}</button></div>
   {confirm&&<ProfileDialog label={t('Завершить сессию')} busy={busy} onClose={()=>setConfirm(null)}><h2>{t('Завершить сессию')}</h2><p>{t(confirm==='others'?'Все остальные устройства выйдут из аккаунта. Текущая сессия сохранится.':'Подтвердите завершение выбранной сессии.')}</p><div className="actions"><button className="btn" disabled={busy} onClick={()=>void run(()=>request(confirm==='others'?'sessions/revoke-others':'sessions/'+confirm+'/revoke',{}))}>{t('Подтвердить')}</button><button className="btn secondary" disabled={busy} onClick={()=>setConfirm(null)}>{t('Отмена')}</button></div></ProfileDialog>}
  </Panel>
  <PhoneLinkPanel key={preferenceScope}/>
  <ExternalAccountsPanel/>
  <ExternalAccountsPanel developer/>
  <Panel title={t('Документы и разрешения аккаунта')}>
   <ErrorBanner text={consent.error}/>
   {consent.value&&<div className="stack">
    <p>{t(consent.value.accepted?'Актуальные документы приняты.':'Необходимо ознакомиться с актуальными документами.')}</p>
    <div className="actions">{([['Условия',consent.value.terms],['Обработка данных',consent.value.privacy],['Лицензия',consent.value.license]] as const).map(([label,doc])=><a key={label} href={doc.url} target="_blank" rel="noreferrer">{t(label)} · {doc.version}</a>)}</div>
    <label className="check-row"><input type="checkbox" checked={accepted} onChange={e=>setAccepted(e.target.checked)}/>{t('Подтверждаю ознакомление с условиями, политикой обработки данных и лицензией.')}</label>
    <p>{t('Выберите возможности. Разрешение конкретного устройства потребуется отдельно.')}</p>
    <p>{t('Мобильное приложение: технический профиль устройства, сведения о сессии и отдельный выбор разрешений. Камера используется только для QR; отказ от необязательных прав не ограничивает обычный вход.')}</p>
    {consent.value.scopes.map(scope=><label className="check-row" key={scope}><input type="checkbox" checked={enabled.includes(scope)} onChange={e=>setEnabled(old=>e.target.checked?[...old,scope]:old.filter(x=>x!==scope))}/>{t('permission.'+scope)}</label>)}
    <button className="btn" disabled={!accepted||busy} onClick={()=>{const c=consent.value!;void run(()=>request('consents',{termsVersion:c.terms.version,privacyVersion:c.privacy.version,licenseVersion:c.license.version,permissionPolicyVersion:c.permissionPolicyVersion,enabledScopes:enabled}))}}>{t('Сохранить')}</button>
   </div>}
  </Panel>
  <Panel title={t('Разрешения устройств')}>
   <div className="account-session-grid">{consent.value?.grants.map(grant=><article className="account-session-card" key={grant.deviceId+grant.scope}><strong>{t('permission.'+grant.scope)}</strong><p>{grant.deviceId}</p><small>{date(grant.grantedUtc)}</small><div><button className="btn secondary" disabled={busy} onClick={()=>void run(()=>request('device-grants/revoke',{deviceId:grant.deviceId,scope:grant.scope}))}>{t('Отозвать разрешение')}</button></div></article>)}</div>
   {consent.value&&!consent.value.grants.length&&<p>{t('Нет подтверждённых разрешений устройств.')}</p>}
  </Panel>
 </div>;
}
