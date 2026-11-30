import {useState} from 'react';
import {useApp,useRemote} from '../app/context';
import {useLocale} from '../app/presentation';
import {Panel,ErrorBanner} from '../components/primitives';
import {OperationProgress} from '../components/OperationProgress';
export type ExternalMetricsAccess={state:string;domain?:string;clientIp?:string};
const accessStates:Record<string,string>={configured:'Внешний доступ настроен',disabled:'Внешний доступ отключён',inactive:'Caddy не запущен',unsupported:'Конфигурация Caddy не поддерживается',unknown:'Состояние не подтверждено'};
export function MonitoringAccess({access,onRefresh}:{access?:ExternalMetricsAccess;onRefresh:()=>void}){
 const t=useLocale(),{api}=useApp();
 const setup=useRemote(()=>api.request<{localAvailable?:boolean;run?:{component:string;status:string;message:string}}>('/managed/infrastructure-setup'),[api],4000,true);
 const [domain,setDomain]=useState(''),[ip,setIp]=useState(''),[password,setPassword]=useState(''),[show,setShow]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const run=setup.value?.run;
 const working=busy||setup.loading||!!setup.error||run?.status==='running';
 const currentDomain=access?.domain;
 const validDomain=(v:string)=>/^(?=.{1,220}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(v);
 async function apply(enable:boolean){
  if(working||!setup.value?.localAvailable)return;
  if(enable&&(!validDomain(domain.trim())||!/^[0-9a-fA-F:.]{1,45}$/.test(ip.trim())||!/^[a-f0-9]{32,64}$/.test(password)))return;
  if(!window.confirm(t(enable?'Настроить защищённый внешний доступ к метрикам?':'Отключить внешний доступ к метрикам?')))return;
  setBusy(true);setError('');
  try{await api.request('/managed/infrastructure-setup',{method:'POST',body:JSON.stringify({component:'monitoring-access',target:'@local',confirmed:true,role:enable?'enable':'disable',url:enable?domain.trim():'',cidr:enable?ip.trim():'',secret:enable?password:''})});setShow(false);setPassword('');setup.reload();onRefresh()}
  catch(e){setError(e instanceof Error?e.message:String(e))}finally{setBusy(false)}
 }
 return <Panel title={t('Внешний доступ к метрикам')}>
  <div className="monitoring-access"><p role="status"><strong>{t(accessStates[access?.state??'unknown']??accessStates.unknown)}</strong></p>
  {access?.clientIp&&<p>{t('Разрешённый IP')}: <code>{access.clientIp}</code></p>}
  {access?.state==='configured'&&currentDomain&&validDomain(currentDomain)&&<div className="row-actions">{['prometheus','grafana'].map(service=><a key={service} className="btn secondary" href={'https://'+service+'.'+currentDomain} target="_blank" rel="noreferrer">{service==='grafana'?'Grafana':'Prometheus'} · HTTPS</a>)}</div>}
  <p>{t('Используйте два DNS-имени, направленные непосредственно на VPS. Порты 80 и 443 должны быть доступны. Порты 9090 и 3000 остаются локальными.')}</p>
  <form className="stack" onSubmit={e=>{e.preventDefault();void apply(true)}}>
   <label>{t('Базовый домен')}<input required value={domain} onChange={e=>setDomain(e.target.value.toLowerCase())} placeholder={currentDomain??'monitoring.example.com'} maxLength={220}/></label>
   {validDomain(domain.trim())&&<div className="monitoring-dns"><code>prometheus.{domain.trim()}</code><code>grafana.{domain.trim()}</code></div>}
   <label>{t('Разрешённый публичный IP клиента')}<input required value={ip} onChange={e=>setIp(e.target.value)} placeholder="IPv4 / IPv6" maxLength={45}/></label>
   <label>{t('Пароль внешнего доступа')}<input required type={show?'text':'password'} autoComplete="new-password" pattern="[a-f0-9]{32,64}" value={password} onChange={e=>setPassword(e.target.value)} maxLength={64}/></label>
   <div className="row-actions"><button type="button" className="btn secondary" onClick={()=>{const bytes=crypto.getRandomValues(new Uint8Array(24));setPassword(Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join(''));setShow(true)}}>{t('Создать пароль')}</button><button type="button" className="btn secondary" onClick={()=>setShow(v=>!v)}>{t(show?'Скрыть пароль':'Показать пароль')}</button></div>
   <p className="footnote">{t('Логин внешнего доступа — metrics. Сохраните пароль перед применением. Grafana дополнительно требует свой аккаунт. HTTPS и внешний доступ проверяются отдельно.')}</p>
   <button className="btn" disabled={working||!setup.value?.localAvailable||access?.state==='unsupported'||!validDomain(domain.trim())||!/^[0-9a-fA-F:.]{1,45}$/.test(ip.trim())||!/^[a-f0-9]{32,64}$/.test(password)}>{t('Открыть внешний доступ')}</button>
  </form>
  <div className="row-actions"><button className="btn secondary" disabled={working||!setup.value?.localAvailable||access?.state==='disabled'} onClick={()=>void apply(false)}>{t('Закрыть внешний доступ')}</button><button className="btn secondary" onClick={()=>{setup.reload();onRefresh()}}>{t('Проверить')}</button></div>
  {run?.component==='monitoring-access'&&<div role="status"><OperationProgress running={run.status==='running'} label={run.status==='running'?'Проверяем конфигурацию HTTPS.':run.status==='done'?'Проверено':'Ошибка установки'}/><p>{t(run.message)}</p></div>}
  <ErrorBanner text={error||setup.error}/>
  </div></Panel>
}
