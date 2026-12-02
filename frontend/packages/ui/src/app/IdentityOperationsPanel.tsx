import {useEffect,useRef,useState} from 'react';
import {useApp} from './context';
import {useLocale} from './presentation';
import {localIdentitySupported} from './identityStatus';
import {readOperations,type OperationsSnapshot} from './identityOperations';
import {Panel} from '../components/primitives';
import {IdentityMetricsPanel} from './IdentityMetricsPanel';

// Explicit refresh only: no automatic workload proof exchanges or polling on the infrastructure screen.
export function IdentityOperationsPanel(){
 const {session,mode,portal}=useApp();
 if(mode!=='orchestra'||portal||!localIdentitySupported(session.url,location.origin,window.isSecureContext,session.token))return null;
 return <div key={JSON.stringify([session.url,session.token])} className="stack"><Operations token={session.token}/><IdentityMetricsPanel token={session.token}/></div>;
}
function Operations({token}:{token:string}){
 const t=useLocale(),[state,setState]=useState<'idle'|'loading'|'unavailable'|'ready'>('idle');
 const [data,setData]=useState<OperationsSnapshot|null>(null);
 const active=useRef<AbortController|null>(null);
 useEffect(()=>()=>{active.current?.abort()},[]);
 async function refresh(){
  active.current?.abort();
  const controller=new AbortController();active.current=controller;
  setData(null);setState('loading');
  const snapshot=await readOperations(fetch,token,AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]));
  if(controller.signal.aborted)return;
  setData(snapshot);setState(snapshot?'ready':'unavailable');
 }
 const labels=[['Очередь событий KYC',data?.webhookBacklog],['Задержанные события KYC',data?.staleWebhookBacklog],
  ['Ожидающие сверки KYC',data?.unreconciledEvidence],['Провайдер KYC',data?t('Не настроено'):null]];
 return <Panel title="Identity Operations Center" aside={<button type="button" className="btn secondary" disabled={state==='loading'}
  onClick={()=>void refresh()}>{t('Обновить')}</button>}>
  <p className="footnote">{t('Локальная диагностика только для владельца. Состояние обработчика доступно в метриках.')}</p>
  <p role="status">{t(state==='idle'?'Запросите технический снимок.':state==='loading'?'Подождите…':state==='unavailable'?'Статус недоступен':'Технический снимок получен.')}</p>
  {data&&state==='ready'&&<div className="infra-status-grid">{labels.map(([label,value])=><article className="infra-status-card" key={label}>
   <small>{t(label!)}</small><h3>{value==='none'?'0':value??'—'}</h3>
  </article>)}</div>}
  <p className="footnote">{t('Диапазоны очереди приблизительные. Это не данные о личности и не проверка доступности провайдера.')}</p>
 </Panel>;
}
