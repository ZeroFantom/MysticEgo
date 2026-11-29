import {useLocale,usePresentation} from '../app/presentation';
import {useState} from 'react';
import {useServerUpdate,type UpdateState} from '../app/serverUpdate';
import './infrastructure-workspace.css';
import {OperationProgress} from '../components/OperationProgress';
import {useApp,useRemote} from '../app/context';
import {ErrorBanner,Panel} from '../components/primitives';
type Format='xlsx'|'json'|'txt';
type Service={unit:string;at:string;cpuPercent?:number;memoryBytes?:number;tasks?:number;loadState?:string;activeState?:string;subState?:string;type?:string;result?:string;lastCpuMilliseconds?:number;lastPeakBytes?:number;lastDurationMilliseconds?:number;lastFinishedAt?:string;measurement?:string;lastResult?:string};
type RecoveryCandidate={tag:string;digest:string;asset:string;id:number;size:number};
type RecoveryMode='reinstall'|'cycle';
type Plan={eventDriven?:boolean;webhookConfigured?:boolean;workerCheckedAt?:string;updateCheckedAt?:string;updateFresh?:boolean;automaticEnabled?:boolean;automaticAvailable?:boolean;recovery?:{installed:string;options:Partial<Record<RecoveryMode,RecoveryCandidate[]>>};recoveryProgress?:{phase:string;mode:RecoveryMode;steps:string[];completed:number;message?:string};action:string;reason:string;checkedAt:string;update?:UpdateState;components:{name:string;state:string;checkedAt:string}[];services:Service[];host?:{hostCpuPercent?:number;hostMemoryUsedBytes?:number;hostMemoryTotalBytes?:number;rxBytesPerSecond:number;txBytesPerSecond:number}};
export function ReportDownload({scope='all',label='Скачать отчёт',selfTests=false}:{scope?:string;label?:string;selfTests?:boolean}){
 const t=useLocale();const {api}=useApp();const [format,setFormat]=useState<Format>('xlsx'),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function download(){setBusy(true);setError('');try{const blob=selfTests?await api.selfTestReport(format):await api.diagnosticReport(format,scope);const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='MysticEgo-'+(selfTests?'self-tests':scope)+'-'+new Date().toISOString().replace(/[:.]/g,'-')+'.'+format;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}catch(e){setError(String(e))}finally{setBusy(false)}}
 return <div className="infra-report-actions"><select aria-label={t('Формат отчёта')} value={format} onChange={e=>setFormat(e.target.value as Format)}><option value="xlsx">XLSX</option><option value="json">JSON</option><option value="txt">TXT</option></select><button className="btn secondary" disabled={busy} onClick={()=>void download()}>{t(label)}</button>{error&&<p role="alert">{error}</p>}</div>
}
const metric=(v:number|undefined|null,div=1)=>v==null?'—':(v/div).toLocaleString(undefined,{maximumFractionDigits:1});
export function ServiceMaintenance(){
 const t=useLocale(),{value}=usePresentation();
 const {api}=useApp();const tracker=useServerUpdate();
 const remote=useRemote(()=>api.request<Plan>('/orchestra/update/plan'),[api],5000,true);
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const [serviceView,setServiceView]=useState<'cards'|'table'>('cards');
 const p=remote.value,action=p?.action;
 const recovery=p?.recovery,progress=p?.recoveryProgress;
 const recoveryBusy=busy||remote.loading||!!tracker?.pending||!!remote.error||action==='busy';
 async function checkRelease(){
  setBusy(true);setMessage('');
  try{await api.request('/orchestra/update/check',{method:'POST',body:'{}'});setMessage('Проверка релизов поставлена в очередь.');remote.reload()}
  catch(e){setMessage(String(e))}finally{setBusy(false)}
 }
 async function recover(mode:RecoveryMode){
  const releases=recovery?.options[mode];
  if(!recovery||!releases?.length||recoveryBusy)return;
  const steps=releases.map(r=>r.tag).join(' → ');
  const prompt=mode==='cycle'
   ?'Восстановление: '+steps+'. Будут перезапуски Orchestra. PostgreSQL не откатывается. Продолжайте только если проверена совместимость предыдущей версии с текущей схемой БД и имеется проверенная резервная копия. Подтверждаете?'
   :'Принудительно переустановить '+steps+' из проверенного релиза? Orchestra будет перезапущена.';
  if(!window.confirm(prompt))return;
  setBusy(true);setMessage('');
  try{await api.request('/orchestra/update/recovery-cycle',{method:'POST',body:JSON.stringify({mode,installed:recovery.installed,releases,confirmed:true,backupConfirmed:mode==='cycle'})});setMessage('Запрос восстановления принят. Проверяйте состояние всех шагов.');remote.reload()}
  catch(e){setMessage(String(e))}finally{setBusy(false)}
 }
 async function execute(){if(remote.loading||remote.error||busy||!p||!['update','repair'].includes(p.action)||!window.confirm(p.action==='update'?'Установить '+p.update?.candidate?.tag+'?':'Восстановить неисправные службы?'))return;
 setBusy(true);setMessage('');try{if(p.action==='update'&&p.update?.candidate&&tracker){await tracker.approve({...p.update.candidate,target:'orchestra'},p.update,true);remote.reload();return;}await api.request('/orchestra/update/plan',{method:'POST',body:JSON.stringify({action:p.action,confirmed:true,tag:p.update?.candidate?.tag,digest:p.update?.candidate?.digest})});setMessage('Запрос принят. Проверяем результат.');remote.reload()}catch(e){setMessage(String(e))}finally{setBusy(false)}}
 return <section className="infra-service-center" aria-label="Обновление и восстановление">
 <Panel title={t("Обновление и восстановление")}>
 <ErrorBanner text={remote.error||''}/>
 <div className="infra-connection-status" role="status">{remote.error?t(remote.stale?'Связь прервана. Показаны последние полученные данные.':'Сервер недоступен. Повторяем проверку.'):t(remote.loading?'Проверяем…':'Связь с сервером установлена')}{remote.stale&&remote.lastSuccess!==null&&<small> · {new Date(remote.lastSuccess).toLocaleTimeString()}</small>}</div>
 <div className="update-overview" data-phase={remote.error?'unavailable':p?.update?.phase??'unknown'}>
 <div className="update-overview-heading"><div><small>{t("Orchestra · центр обновлений")}</small><h3 role="status">{t(remote.error?'Связь с сервером прервана':p?.reason??'Ожидаем данные сервера')}</h3></div><button className="btn secondary" onClick={remote.reload} disabled={remote.loading}>{t(remote.loading?'Проверяем…':'Обновить данные')}</button></div>
 <dl className="update-metrics"><div><dt>{t("Установлено")}</dt><dd>{p?.update?.current??'—'}</dd></div><div><dt>{t("Доступный релиз")}</dt><dd>{p?.update?.candidate?.tag??t(p?.updateFresh&&p.update?.phase==='current'?'Нет новой версии':'Не подтверждён')}</dd></div><div><dt>{t("Отчёт updater")}</dt><dd>{p?.updateCheckedAt?new Date(p.updateCheckedAt).toLocaleString(value.language) :t('Нет отчёта')}</dd><small>{t(p?.eventDriven?'Последняя проверка GitHub':p?.updateFresh===true?'Актуальный':p?.updateFresh===false?'Устарел или отсутствует':'Не подтверждён')}</small></div><div><dt>{t("Служба обновлений")}</dt><dd>{p?.services.find(s=>s.unit==='mysticego-orchestra-updater.timer')?.activeState??'Нет данных'}</dd><small>{t(p?.automaticAvailable===false?'Канал обновления недоступен':'Проверка панели каждые 5 с')}</small></div></dl>
 {p?.update?.message&&<p role="status">{t(p.update.message)}</p>}
 {p?.update&&['downloading','switching'].includes(p.update.phase)&&<OperationProgress running progress={p.update.progress} label={p.update.phase==='downloading'?'Загрузка и подготовка релиза':'Переключение версии'}/>}
 {p?.action==='busy'&&!['downloading','switching'].includes(p.update?.phase??'')&&<OperationProgress running label="Обслуживание или обновление уже выполняется."/>}
 {p?.update?.phase==='failed'&&<p>{t("Автоповтор этой версии заблокирован после ошибки. Проверьте отчёт и повторите установку вручную.")}</p>}
 {p?.eventDriven&&<div className="infra-last-run"><strong>{t('Проверка по событию публикации')}</strong><p>{t(p.webhookConfigured?'Webhook настроен. Доставка уведомлений проверяется в GitHub.':'Webhook не настроен. Автоматическое получение уведомлений недоступно.')}</p><p>{t('Последняя активность updater')}: {p.workerCheckedAt?new Date(p.workerCheckedAt).toLocaleString(value.language):'—'}</p><button className="btn secondary" disabled={busy||remote.loading||!!remote.error||action==='busy'} onClick={()=>void checkRelease()}>{t('Проверить GitHub сейчас')}</button></div>}
 <small>{t("Обновление данных панели не запускает установку или системную службу.")}</small>
 </div>
 <button className="btn" disabled={busy||remote.loading||!!tracker?.pending||!!remote.error||!['update','repair'].includes(action??'')} onClick={()=>void execute()}>{t("Обновить / восстановить")}</button>
 <div className="infra-report-actions">
  <button className="btn secondary" disabled={recoveryBusy||!recovery?.options.reinstall?.length} onClick={()=>void recover('reinstall')}>{t("Принудительно переустановить")}</button>

 </div>

 {progress&&<div role="status"><OperationProgress running={progress.phase==='running'} progress={{completed:progress.completed,total:progress.steps.length,stage:progress.phase}} label="Восстановление"/><strong>Последний цикл: {({running:'выполняется',success:'завершён',failed:'ошибка',interrupted:'прерван'} as Record<string,string>)[progress.phase]??progress.phase} · {progress.completed}/{progress.steps.length}</strong><p>{progress.steps.join(' → ')}</p>{progress.message&&<p>{progress.message}</p>}</div>}
 <p className="infra-auto-policy">{t("Автоматическое обновление включено политикой Orchestra · доступность службы указана выше")}</p>
 {message&&<p role="status">{t(message)}</p>}
 <ReportDownload label="Сводный отчёт"/>
 </Panel>
 <Panel title={t("Нагрузка хоста")}>
 <p>CPU хоста {metric(p?.host?.hostCpuPercent)}% · RAM {metric(p?.host?.hostMemoryUsedBytes,1048576)} / {metric(p?.host?.hostMemoryTotalBytes,1048576)} MiB · RX {metric(p?.host?.rxBytesPerSecond,1048576)} / TX {metric(p?.host?.txBytesPerSecond,1048576)} MiB/s</p>
 </Panel>
 <h2>{t("Компоненты и зависимости")}</h2>
 <div className="infra-status-grid">{p?.components.map(c=><article className="infra-status-card" key={c.name}><h3>{c.name}</h3><p>{c.state} · {new Date(c.checkedAt).toLocaleTimeString(value.language)}</p><ReportDownload scope={c.name}/></article>)}</div>
 <div className="row-actions"><h2>{t("Системные службы")}</h2><button type="button" className="btn secondary" aria-pressed={serviceView==='cards'} onClick={()=>setServiceView('cards')}>{t('Карточки')}</button><button type="button" className="btn secondary" aria-pressed={serviceView==='table'} onClick={()=>setServiceView('table')}>{t('Таблица')}</button></div>
 {serviceView==='table'?<div className="infra-service-table"><table><thead><tr><th>{t('Служба')}</th><th>{t('Состояние')}</th><th>CPU</th><th>RAM</th><th>{t('Задачи')}</th><th>{t('Последний замер')}</th><th>{t('Отчёт')}</th></tr></thead><tbody>{p?.services.map(s=><tr key={s.unit}><td>{s.unit}</td><td>{s.activeState??'—'} · {s.subState??'—'}</td><td>{s.cpuPercent==null?'—':metric(s.cpuPercent)+'%'}</td><td>{s.memoryBytes==null?'—':metric(s.memoryBytes,1048576)+' MiB'}</td><td>{metric(s.tasks)}</td><td>{new Date(s.at).toLocaleTimeString(value.language)}</td><td><ReportDownload scope={s.unit}/></td></tr>)}</tbody></table></div>:<div className="infra-status-grid">{p?.services.map(s=><article className="infra-status-card" key={s.unit}><h3 style={{overflowWrap:'anywhere'}}>{s.unit}</h3><p>{s.loadState==='loaded'&&s.measurement==='idle'&&s.type==='oneshot'&&s.result==='success'?'Ожидает следующего запуска':s.activeState??'Нет данных'} · {s.subState??'—'}</p>
 {s.measurement==='not-applicable'?<p>{t("Таймер / сокет / путь · нагрузка не применяется")}</p>:<div className="infra-resource-values"><span>CPU <b>{s.cpuPercent==null?'Нет замера':metric(s.cpuPercent)+'%'}</b></span><span>RAM <b>{s.memoryBytes==null?'Нет замера':metric(s.memoryBytes,1048576)+' MiB'}</b></span><span>{t("Задачи ")}<b>{metric(s.tasks)}</b></span></div>}
 {s.type==='oneshot'&&<div className="infra-last-run"><strong>{t("Последнее выполнение")}</strong><p>Результат: {s.lastResult??s.result??'Нет данных'}</p><p>Длительность: {s.lastDurationMilliseconds==null?'Нет замера':metric(s.lastDurationMilliseconds,1000)+' с'}</p><p>CPU-время: {s.lastCpuMilliseconds==null?'Нет замера':metric(s.lastCpuMilliseconds,1000)+' с'} · Пик RAM: {s.lastPeakBytes==null?'Нет замера':metric(s.lastPeakBytes,1048576)+' MiB'}</p>{s.lastFinishedAt&&<small>{new Date(s.lastFinishedAt).toLocaleString()}</small>}</div>}<small>{new Date(s.at).toLocaleTimeString(value.language)}</small><ReportDownload scope={s.unit}/></article>)}</div>}
 </section>
}
