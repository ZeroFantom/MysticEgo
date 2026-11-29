import {useApp,useRemote} from '../app/context';
import {useLocale,usePresentation} from '../app/presentation';
import {Header,Panel,ErrorBanner} from '../components/primitives';
import {ReportDownload} from './ServiceMaintenance';
import './runtime-tests.css';
type Check={name:string;category:string;result:string;reason:string;at:string;latencyMs?:number};
type Run={at:string;checks:Check[]};
type History={at:string;passed:number;failed:number;unknown:number;skipped:number};
const outcomes:Record<string,string>={pass:'Пройдено',fail:'Ошибка',unknown:'Нет данных',skip:'Пропущено'};
export function RuntimeTests(){
 const t=useLocale(),{value}=usePresentation();
 const {api}=useApp();const data=useRemote(()=>api.request<{latest?:Run;history:History[]}>('/orchestra/self-tests'),[api],5000,true);
 const latest=data.value?.latest,history=data.value?.history??[];
 return <div className="runtime-tests-page"><Header title={t('Автотесты и самодиагностика')} description={t('Безопасные проверки работающих служб каждые 15 секунд. Не заменяют интеграционные тесты CI.')}/>
 <ErrorBanner text={data.error}/>
 <Panel title={t('Результаты')}><ReportDownload selfTests label="Отчёт автотестов"/>
 <p>{latest?t('Последний цикл')+': '+new Date(latest.at).toLocaleString(value.language):t('Ожидается первый цикл')}</p>
 <div className="runtime-test-summary">{Object.entries(outcomes).map(([result,label])=><article className="runtime-test-tile" data-result={result} key={result}><h3>{t(label)}</h3><strong>{latest?.checks.filter(c=>c.result===result).length??'—'}</strong></article>)}</div>
 <div className="runtime-test-checks">{latest?.checks.map(c=><article className="runtime-test-check" key={c.name}><div><strong>{c.name}</strong><p>{t(c.reason)}</p></div><div><span data-result={c.result}>{t(outcomes[c.result]??c.result)}</span><small>{t(c.category)} · {new Date(c.at).toLocaleTimeString(value.language)}{c.latencyMs!=null?' · '+c.latencyMs+' ms':''}</small></div></article>)}</div>
 </Panel><Panel title={t('История · до 240 циклов')}><div className="runtime-test-history">{history.slice(-30).reverse().map(r=><article key={r.at}><time>{new Date(r.at).toLocaleTimeString(value.language)}</time><div>{Object.entries({pass:r.passed,fail:r.failed,unknown:r.unknown,skip:r.skipped}).map(([key,count])=><span key={key} data-result={key}>{t(outcomes[key])}: {count}</span>)}</div></article>)}</div></Panel></div>;
}
