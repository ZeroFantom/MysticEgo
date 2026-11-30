import {useEffect,useRef,useState} from 'react';
import {useLocale} from './presentation';
import {readIdentityMetrics,type MetricsSnapshot} from './identityMetrics';
import {Panel} from '../components/primitives';

const healthLabels={'observed':'Итерации наблюдаются','iteration-failed':'Сбой итерации','stale':'Heartbeat устарел','unknown':'Нет наблюдений','not-configured':'Не настроено'} as const;
const series=[{key:'completed',label:'Завершено',color:'#35966b'},{key:'retrying',label:'Повторные попытки',color:'#c58a31'},{key:'dead',label:'В карантин',color:'#b74d60'}] as const;
export function IdentityMetricsPanel({token}:{token:string}){
 const t=useLocale(),[state,setState]=useState<'idle'|'loading'|'unavailable'|'ready'>('idle'),[data,setData]=useState<MetricsSnapshot|null>(null);
 const active=useRef<AbortController|null>(null);
 useEffect(()=>()=>{active.current?.abort()},[]);
 async function refresh(){
  active.current?.abort();const controller=new AbortController();active.current=controller;
  setData(null);setState('loading');
  const snapshot=await readIdentityMetrics(fetch,token,AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]));
  if(controller.signal.aborted)return;
  setData(snapshot);setState(snapshot?'ready':'unavailable');
 }
 const max=data?Math.max(1,...data.hours.map(h=>h.completed+h.retrying+h.dead)):1;
 const band=(s:string)=>s==='none'?'0':s;
 return <Panel title="Identity Observability" aside={<button type="button" className="btn secondary" disabled={state==='loading'} onClick={()=>void refresh()}>{t('Обновить')}</button>}>
  <p role="status">{t(state==='idle'?'Запросите технический снимок.':state==='loading'?'Подождите…':state==='unavailable'?'Статус недоступен':'Технический снимок получен.')}</p>
  {data&&state==='ready'&&<>
   <div className="infra-status-grid">
    {[[t('Состояние Worker'),t(healthLabels[data.workerHealth])],[t('Свежие heartbeat'),band(data.freshReplicas)],
      [t('Устаревшие heartbeat'),band(data.staleReplicas)],[t('Карантин сейчас'),band(data.quarantined)]].map(([label,value])=>
       <article className="infra-status-card" key={label}><small>{label}</small><h3>{value}</h3></article>)}
   </div>
   <h3>{t('История за 24 часа · UTC')}</h3>
   <div className="infra-status-grid">{series.map(s=><article className="infra-status-card" key={s.key}><small>{t(s.label)}</small>
    <h3>{data.hours.reduce((n,h)=>n+h[s.key],0).toLocaleString()}</h3></article>)}</div>
   <svg viewBox="0 0 480 126" width="100%" role="img" aria-label={t('Почасовые результаты обработки')}>
    {[5,60,115].map(y=><path key={y} d={'M0 '+y+' H480'} stroke="currentColor" opacity=".15"/>)}
    {data.hours.map((h,i)=>{let bottom=115;return <g key={h.hourUtc}><title>{h.hourUtc+' · '+series.map(s=>t(s.label)+': '+h[s.key]).join(' · ')}</title>
     {series.map(s=>{const height=110*h[s.key]/max;bottom-=height;return <rect key={s.key} x={i*20+2} y={bottom} width="16" height={height} rx="1" fill={s.color}/>})}</g>})}
   </svg>
   <p className="footnote">{data.hours[0].hourUtc} — {data.hours[23].hourUtc}</p>
   <details><summary>{t('Почасовые результаты обработки')}</summary>
    <table><thead><tr><th>UTC</th>{series.map(s=><th key={s.key}>{t(s.label)}</th>)}</tr></thead><tbody>
     {data.hours.map(h=><tr key={h.hourUtc}><td>{h.hourUtc}</td>{series.map(s=><td key={s.key}>{h[s.key]}</td>)}</tr>)}
    </tbody></table>
   </details>
   <div className="two-col"><section><h3>{t('Технические ошибки')}</h3>{data.errors.map(e=><p key={e.code}><code>{e.code}</code> · {e.count}</p>)}</section>
   <section><h3>{t('Длительность обработки')}</h3>{data.durations.map(d=><p key={d.band}><code>{d.band}</code> · {d.count}</p>)}</section></div>
  </>}
  <p className="footnote">{t('Счётчики попыток, не людей. Текущий час неполный. Heartbeat не подтверждает доступность провайдера или заданное число реплик.')}</p>
 </Panel>;
}
