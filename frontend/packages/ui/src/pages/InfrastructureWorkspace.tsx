import {useLocale,usePresentation} from '../app/presentation';
import {Activity,ArrowUpRight,BrainCircuit,Container,Database,Mic,Radio,ServerCog,ShieldCheck,RefreshCw} from 'lucide-react';
import {Link,NavLink} from 'react-router-dom';
import {useState} from 'react';
import {useApp,useRemote} from '../app/context';
import {ServiceMaintenance,ReportDownload} from './ServiceMaintenance';
import {ErrorBanner,Panel} from '../components/primitives';
import {InfrastructureSetup} from './InfrastructureSetup';
import {labels,names,useMaintenance,workerMessage,type Maintenance} from './MaintenanceStatus';
import './infrastructure-workspace.css';
import {OperationProgress} from '../components/OperationProgress';
import {MonitoringAccess,type ExternalMetricsAccess} from './MonitoringAccess';
import {DatabaseHealthHistory} from './DatabaseHealthHistory';

export type InfrastructureSection='services'|'ai'|'database'|'metrics';
const sections={
  services:{title:'Сервисы',number:'01',icon:Container,description:'Локальные системные службы, Docker и механизм самостоятельного обслуживания.',components:['orchestra','docker','worker'],actions:['docker'],initial:'docker',actionTitle:'Установка Docker и Compose'},
  ai:{title:'AI и речь',number:'02',icon:BrainCircuit,description:'Вычислительные модели, LM Studio и локальное распознавание голосовых сообщений.',components:['lmstudio','voice'],actions:['lmstudio','model-connect'],initial:'lmstudio',actionTitle:'Развёртывание и подключение моделей'},
  database:{title:'Базы данных',number:'03',icon:Database,description:'Текущее хранилище, PostgreSQL и подготовка безопасной миграции.',components:['database','postgres-service'],actions:['postgres','postgres-native','prepare-postgres','auth-postgres'],initial:'postgres-native',actionTitle:'Установка и подключение PostgreSQL'},
  metrics:{title:'Мониторинг',number:'04',icon:Radio,description:'Источники метрик, Prometheus и Grafana. Настройка сбора телеметрии отдельно от диагностики.',components:[],actions:['monitoring','metrics-source'],initial:'monitoring',actionTitle:'Настройка сбора метрик'}
} satisfies Record<InfrastructureSection,{title:string;number:string;icon:typeof Activity;description:string;components:string[];actions:string[];initial:string;actionTitle:string}>;
const icons:Record<string,typeof Activity>={orchestra:ServerCog,docker:Container,worker:ShieldCheck,lmstudio:BrainCircuit,voice:Mic,database:Database,'postgres-service':Database};
type Component=Maintenance['components'][number];

function StatusCard({component,name}:{component?:Component;name:string}){
  const t=useLocale(),{value}=usePresentation();
  const Icon=icons[name]??Activity;
  const status=component?.state??'checking';
  return <article className="infra-status-card" data-state={status}>
    <div className="infra-card-top"><span className="infra-status-icon"><Icon size={23}/></span><span className="infra-state"><i/>{t(labels[status]??status)}</span></div>
    <h3>{t(names[name]??name)}</h3>
    <p>{t(component?.message??'Пока нет подтверждённого замера этого компонента.')}</p>
    <small>{component?t('Проверено')+' '+new Date(component.checkedAt).toLocaleString(value.language):t('Ожидание отчёта сервера')}</small>
    {status==='repairing'&&<OperationProgress running label={component?.message??'Восстановление'}/>}
    {component?.reason&&<small className="footnote">{t('Причина')}: {component.reason}</small>}
    {component?.state==='degraded'&&component.nextRetryAt&&<small className="footnote">{t('Следующая попытка')}: {new Date(component.nextRetryAt).toLocaleString(value.language)}</small>}
    <ReportDownload scope={name}/>
  </article>;
}

export function InfrastructureWorkspace({section}:{section:InfrastructureSection}){
  const t=useLocale();
  const page=sections[section];
  const {api}=useApp();
  const state=useMaintenance();
  const monitoring=useRemote(()=>section==='metrics'?api.request<{access:string;external?:ExternalMetricsAccess;components:{name:string;state:string;checkedAt:string}[]}>('/managed/infrastructure-setup/monitoring-status'):Promise.resolve(null),[api,section],10000,true);
  const {value:locale}=usePresentation();
  const data=state.value;
  const status=data?.components??[];
  const worker=status.find(c=>c.name==='worker');
  const Icon=page.icon;
  return <div className="infra-workspace" data-infra-section={section}>
    <header className="infra-hero">
      <div className="infra-hero-copy"><span className="infra-eyebrow">Orchestra / {t('Инфраструктура')} / {page.number}</span><h1>{t(page.title)}</h1><p>{t(page.description)}</p></div>
      <Icon className="infra-hero-icon" size={72} strokeWidth={1} aria-hidden="true"/>
    </header>
    <nav className="infra-tabs" aria-label={t('Разделы инфраструктуры')}>{(Object.keys(sections) as InfrastructureSection[]).map(id=>{const item=sections[id];return <NavLink key={id} to={'/infrastructure/'+id}><item.icon size={17}/>{t(item.title)}</NavLink>})}</nav>
    <ErrorBanner text={state.error}/>
    {section==='services'&&<div className="infra-worker-banner" data-state={data?.installed&&!worker?'available':'checking'}>
      <ShieldCheck size={24}/><div><strong>{t(data?.installed&&!worker?'Служба обслуживания передаёт данные':worker?'Служба требует внимания':'Состояние службы обслуживания')}</strong>
        <p>{t(worker?.message??(data?.installed?(data.source==='host-socket'?'Отчёт получен через локальный сокет.':'Отчёт получен из каталога VPS.'):data?workerMessage(data):'Проверяем доступность службы обслуживания…'))}</p>
      </div><button className="btn secondary" onClick={state.reload} disabled={state.loading}><RefreshCw size={15}/> {t('Проверить')}</button>
    </div>}
    {!!page.components.length&&<div className="infra-status-grid">{page.components.filter(name=>name!=='worker'||!!worker).map(name=><StatusCard key={name} name={name} component={status.find(c=>c.name===name)}/>)}</div>}
    {section==='database'&&<DatabaseHealthHistory report={state}/>}
    {section==='metrics'&&<><div className="infra-status-grid">{([{name:'prometheus',title:'Prometheus',port:9090,Icon:Radio},{name:'grafana',title:'Grafana',port:3000,Icon:Activity}]).map(item=>{
      const probe=monitoring.value?.components.find(c=>c.name===item.name);
      return <article className="infra-status-card" key={item.name} data-state={monitoring.error?'checking':probe?.state??'checking'}><item.Icon size={24}/><h3>{item.title}</h3>
      <p>{t('Локальная доступность')}: {t(monitoring.error?'Нет данных':labels[probe?.state??'checking']??probe?.state??'checking')}</p>
      <code>http://127.0.0.1:{item.port}</code><small>{probe&&!monitoring.error?t('Проверено')+' '+new Date(probe.checkedAt).toLocaleString(locale.language):t('Ожидание отчёта сервера')}</small>
      <p>{t('Доступ извне не проверен; штатная конфигурация — только loopback.')}</p></article>
    })}</div><Panel title={t('Безопасный доступ к метрикам')}><p>{t('Подключитесь по SSH с перенаправлением портов. Не открывайте Prometheus и Grafana напрямую в интернет.')}</p>
    <code className="monitoring-tunnel-command">ssh -N -L 9090:127.0.0.1:9090 -L 3000:127.0.0.1:3000 USER@VPS</code>
    <p>{t('Замените USER@VPS на доверенный SSH-адрес. После подключения откройте локальные адреса на своём компьютере.')}</p>
    <div className="row-actions"><a className="btn secondary" href="http://localhost:9090" target="_blank" rel="noreferrer">Prometheus · 9090</a><a className="btn secondary" href="http://localhost:3000" target="_blank" rel="noreferrer">Grafana · 3000</a><button className="btn secondary" onClick={monitoring.reload}>{t('Проверить')}</button></div></Panel><MonitoringAccess access={monitoring.error?undefined:monitoring.value?.external} onRefresh={monitoring.reload}/></>}
    {section==='services'&&<ServiceMaintenance/>}
    <div className="infra-actions-grid">
      <InfrastructureSetup key={section} initial={page.initial} allowed={page.actions} title={t(page.actionTitle)}/>
      <Panel title={t(section==='services'?'Автоматическое обслуживание':section==='ai'?'Вычислительный контур':section==='database'?'Безопасность данных':'Просмотр диагностики')}>
        {section==='services'&&<p>{t("Проверенные релизы устанавливаются автоматически. Состояние и отчёты доступны выше.")}</p>}
        {section==='ai'&&<><p>{t("Распознавание речи устанавливается автоматически при достаточных ресурсах VPS. Явно настроенный внешний сервис сохраняется.")}</p><Link className="infra-link" to="/assistant?tab=models">{t('Вычислительные узлы и тест модели')} <ArrowUpRight size={16}/></Link></>}
        {section==='database'&&<><p>{t("Существующая база и её учётные данные сохраняются. Перенос SQLite в PostgreSQL доступен только как автономная подготовка; переключение рабочей базы пока не автоматизировано.")}</p><p className="footnote">{t('Не создавайте пустую замену действующей базе. Требуется проверяемая резервная копия и отдельное подтверждение.')}</p></>}
        {section==='metrics'&&<><p>{t("Здесь настраиваются источники и системы сбора. Текущая нагрузка, графики ресурсов и состояние сетевых связей отображаются отдельно.")}</p><Link className="infra-link" to="/diagnostics">{t('Открыть диагностику')} <ArrowUpRight size={16}/></Link></>}
      </Panel>
    </div>
  </div>;
}
