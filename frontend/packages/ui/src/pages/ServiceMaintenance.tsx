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
type RecoveryMode='reinstall'|'cycle'|'repair-reinstall';
type MaintenanceEvent={at:string;kind:string;phase:string;release?:string;operation?:string};
type Plan={eventDriven?:boolean;webhookConfigured?:boolean;workerCheckedAt?:string;updateCheckedAt?:string;updateFresh?:boolean;automaticEnabled?:boolean;automaticAvailable?:boolean;recovery?:{installed:string;options:Partial<Record<RecoveryMode,RecoveryCandidate[]>>};recoveryProgress?:{phase:string;mode:RecoveryMode;steps:string[];completed:number;message?:string;operationId?:string};events?:MaintenanceEvent[];action:string;reason:string;checkedAt:string;update?:UpdateState;components:{name:string;state:string;checkedAt:string}[];services:Service[];host?:{hostCpuPercent?:number;hostMemoryUsedBytes?:number;hostMemoryTotalBytes?:number;rxBytesPerSecond:number;txBytesPerSecond:number}};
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
 const [approval,setApproval]=useState('');
 const candidate=action==='repair-reinstall'?recovery?.options.reinstall?.[0]:p?.update?.candidate;
 const approvalKey=JSON.stringify([action,p?.update?.current,candidate?.tag,candidate?.digest]);
 const actionable=['update','repair','repair-reinstall'].includes(action??'');
 const confirmed=approval!==''&&approval===approvalKey;
 async function checkRelease(){
  setBusy(true);setMessage('');
  try{await api.request('/orchestra/update/check',{method:'POST',body:'{}'});setMessage('Проверка релизов поставлена в очередь.');remote.reload()}
  catch(e){setMessage(String(e))}finally{setBusy(false)}
 }
 async function execute(){
  if(recoveryBusy||!p||!actionable||!confirmed)return;
  setBusy(true);setApproval('');setMessage('');
  try{
   if(p.action==='update'&&p.update?.candidate&&tracker){await tracker.approve({...p.update.candidate,target:'orchestra'},p.update,true);remote.reload();return}
   await api.request('/orchestra/update/plan',{method:'POST',body:JSON.stringify({action:p.action,confirmed:true,tag:candidate?.tag,digest:candidate?.digest})});
   setMessage('Запрос принят. Проверяем результат.');remote.reload()
  }catch(e){setMessage(String(e))}finally{setBusy(false)}
 }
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
 <div className="maintenance-action">
 <button className="btn" disabled={recoveryBusy||(!actionable&&action!=='healthy')||confirmed} onClick={()=>action==='healthy'?void checkRelease():setApproval(approvalKey)}>{t('Обновить')}</button>
 {confirmed&&actionable&&<section className="maintenance-confirm" aria-label={t('Подтверждение обслуживания')}>
 <strong>{t('Подтверждение обслуживания')}</strong>
 <p>{t(action==='repair-reinstall'?'Сначала восстанавливаем службу. Только при подтверждённой локальной ошибке возможна переустановка той же версии.':action==='repair'?'Восстановить службу обслуживания без переустановки.':'Установить проверенный новый релиз Orchestra.')}</p>
 {candidate&&action!=='repair'&&<code>{candidate.tag} · {candidate.digest}</code>}
 <p className="footnote">{t('Возможны перезапуски. База данных не откатывается. Проверьте резервную копию перед продолжением.')}</p>
 <div className="row-actions"><button type="button" className="btn" disabled={recoveryBusy} onClick={()=>void execute()}>{t('Подтвердить')}</button><button type="button" className="btn secondary" onClick={()=>setApproval('')}>{t('Отмена')}</button></div>
 </section>}
 {approval&&!confirmed&&<p role="status">{t('План изменился. Подтвердите операцию заново.')}</p>}
 </div>
 {progress&&<div className="maintenance-run" role="status"><strong>{t('Последняя операция')}: {t(({running:'выполняется',success:'завершена',failed:'ошибка',interrupted:'прервана','verification-pending':'Ожидается проверка компонентов'} as Record<string,string>)[progress.phase]??progress.phase)}</strong>
 <OperationProgress running={progress.phase==='running'||progress.phase==='verification-pending'} progress={{completed:progress.completed,total:progress.steps.length,stage:progress.phase}} label={t('Восстановление')}/>
 <p>{progress.steps.map(step=>step==='repair'?t('Восстановление службы'):step).join(' → ')}</p>{progress.operationId&&<small><code>{progress.operationId}</code></small>}{progress.message&&<p>{t(progress.message)}</p>}</div>}
 <details className="maintenance-journal"><summary>{t('Журнал обслуживания')} · {p?.events?.length??0}</summary>
 <p className="footnote">{t('Последние 120 структурированных событий updater. Полный системный журнал доступен на доверенном VPS; секреты и необработанный вывод не передаются в панель.')}</p>
 <div className="maintenance-event-list">{[...(p?.events??[])].reverse().map((event,i)=><div className="maintenance-event" key={event.at+'-'+i}><time>{new Date(event.at).toLocaleString(value.language)}</time><strong>{t(({update:'Обновление',maintenance:'Обслуживание',recovery:'Восстановление'} as Record<string,string>)[event.kind]??event.kind)} · {t(({ready:'Готово',waiting:'Ожидание',repairing:'Восстановление',degraded:'Требует внимания',unavailable:'Недоступно',current:'Актуальная версия',downloading:'Загрузка',switching:'Переключение версии',failed:'Ошибка',repair:'Восстановление службы',reinstall:'Переустановка',blocked:'Заблокировано','verification-pending':'Ожидается проверка компонентов',success:'Завершено'} as Record<string,string>)[event.phase]??event.phase)}</strong><code>{event.release??'—'}</code>{event.operation&&<small>{event.operation}</small>}</div>)}</div>
 {!p?.events?.length&&<p className="footnote">{t('Нет сохранённых событий')}</p>}</details>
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
