import {useState} from 'react';
import {useApp,useRemote} from '../app/context';
import {Header,Panel,ErrorBanner} from '../components/primitives';
import {ResourceChart} from './Diagnostics';
import {IdentityOperationsPanel} from '../app/IdentityOperationsPanel';
type Assessment={nodeId:string;role:string;state:string;cpuPercent?:number;memoryPercent?:number;networkPercent?:number;availableSlots?:number;activeSlots?:number;pendingJobs?:number;reasons:string[]};
type Sample={nodeId:string;at:string;role:string;rxBytesPerSecond?:number;txBytesPerSecond?:number;monthlyCost?:number;pools:{id:string;model:string;location:string;slots:number;active:number;available:boolean}[]};
type Point={at:string;cpuPercent?:number;memoryPercent?:number;rxBytesPerSecond?:number;txBytesPerSecond?:number;activeSlots?:number;availableSlots?:number;pendingJobs?:number};
type View={assessment:{at:string;nodes:Assessment[];freshNodes:number;staleNodes:number;additionalPools?:number;knownMonthlyCost?:number;projectedMonthlyCost?:number;withinBudget?:boolean;currency:string;warnings:string[]};samples:Sample[];history:Point[]};
const number=(v?:number)=>v==null?'—':new Intl.NumberFormat(undefined,{maximumFractionDigits:1}).format(v);
export function Capacity(){
 const {api}=useApp();
 const topology=useRemote(()=>api.request<{configured:boolean;studioId?:string;instanceId?:string;primaryInstanceId?:string;role:string;replicaSupported:boolean}>('/orchestra/studio-topology'),[api]);
 const remote=useRemote(()=>api.request<View>('/orchestra/capacity'),[api],5000,true);
 const reserve=useRemote(()=>api.request<{configured:boolean;eligible:boolean;reason:string}>('/orchestra/capacity/reserve'),[api],5000,true);
 const [confirm,setConfirm]=useState(false),[busy,setBusy]=useState(false),[result,setResult]=useState('');
 async function startReserve(){setBusy(true);setResult('');try{const reply=await api.request<{status:string}>('/orchestra/capacity/reserve/start',{method:'POST',body:JSON.stringify({confirmed:true})});setResult(reply.status+' — readiness not verified');}catch(e){setResult(String(e))}finally{setBusy(false);setConfirm(false);reserve.reload()}}
 const view=remote.value,report=view?.assessment;
 const end=report?Date.parse(report.at):Date.now(),start=end-15*60*1000;
 const money=(n?:number)=>n==null?'Unknown':number(n)+' '+report?.currency+'/month';
 return <>
  <Header title="Capacity & resilience" description="Measured resources, model availability, backlog and advisory capacity budget."/>
  <ErrorBanner text={remote.error}/>
  <IdentityOperationsPanel/>
  <Panel title="Студия и экземпляр Orchestra" aside={<button className="btn secondary" onClick={topology.reload}>Обновить</button>}>
   <ErrorBanner text={topology.error}/>
   {topology.value?.configured?<><p>Студия: <code>{topology.value.studioId}</code></p><p>Экземпляр: <code>{topology.value.instanceId}</code></p><p>Основной экземпляр: <code>{topology.value.primaryInstanceId}</code></p><p>Роль: {topology.value.role==='primary'?'Основная Orchestra':'Резервная Orchestra'}</p></>:<p>{topology.loading?'Проверяем топологию…':'Студия не классифицирована. Требуется явная серверная конфигурация.'}</p>}
   <p className="footnote">Локальная декларация, не доказательство доверия. Регистрация клонов и переключение HA пока не реализованы. Независимые студии подключаются только через отдельную федерацию.</p>
  </Panel>
  {!report||!view?<p role="status">Waiting for telemetry…</p>:<>
   <Panel title="Current assessment" aside={<button className="btn secondary" onClick={remote.reload}>Refresh</button>}>
    <div className="infra-status-grid">
      <article className="infra-status-card"><small>Reporting nodes</small><h3>{report.freshNodes}</h3><p>Stale / missing: {report.staleNodes}</p></article>
      <article className="infra-status-card"><small>Additional inference pools (advisory)</small><h3>{number(report.additionalPools)}</h3><p>Not a hardware forecast.</p></article>
      <article className="infra-status-card"><small>Current / projected monthly cost</small><h3>{money(report.knownMonthlyCost)}</h3><p>{money(report.projectedMonthlyCost)} · {report.withinBudget==null?'Budget unknown':report.withinBudget?'Within configured budget':'Over budget'}</p></article>
    </div>
    <p>Updated {new Date(report.at).toLocaleString()}</p>
    {report.warnings.map(w=><p key={w} className="footnote">{w}</p>)}
   </Panel>
   <Panel title="Rapid response · Timeweb">
    <p>{reserve.value?.reason??'Checking standby configuration'}</p><ErrorBanner text={reserve.error}/>
    <button className="btn secondary" disabled={!reserve.value?.eligible||busy} onClick={()=>setConfirm(true)}>Start configured standby</button>
    {confirm&&<div role="alert"><p>Start the pre-provisioned VPS? This may incur provider costs. It will not automatically join production traffic.</p><button className="btn" disabled={busy} onClick={()=>void startReserve()}>Confirm start</button> <button className="btn secondary" disabled={busy} onClick={()=>setConfirm(false)}>Cancel</button></div>}
    {result&&<p role="status">{result}</p>}
   </Panel>
   <Panel title="Primary Orchestra · 15-minute history">
    <div className="two-col">
      {([{key:'cpuPercent',label:'Host CPU',unit:'%',max:100},{key:'memoryPercent',label:'Host memory',unit:'%',max:100},
      {key:'rxBytesPerSecond',label:'Inbound traffic',unit:' MiB/s'},{key:'txBytesPerSecond',label:'Outbound traffic',unit:' MiB/s'},
      {key:'activeSlots',label:'Active inference slots',unit:''},{key:'pendingJobs',label:'Pending jobs',unit:''}] as const).map(item=><div key={item.key}><h3>{item.label}</h3><ResourceChart points={view.history.map(p=>({at:p.at,value:p[item.key]==null?null:item.unit===' MiB/s'?p[item.key]!/1048576:p[item.key]!}))} label={item.label} formatValue={v=>number(v)+item.unit} start={start} end={end} maximum={'max' in item?item.max:undefined}/></div>)}
    </div>
   </Panel>
   <Panel title="Nodes and model pools"><div className="stack">{report.nodes.map(row=><article key={row.nodeId} className="panel"><h3>{row.role} · {row.state}</h3><small>{row.nodeId}</small>
      <p>CPU {number(row.cpuPercent)}% · RAM {number(row.memoryPercent)}% · Network {number(row.networkPercent)}%</p>
      <p>Inference slots {number(row.activeSlots)} / {number(row.availableSlots)} · Queue {number(row.pendingJobs)}</p>
      {row.reasons.map(reason=><p key={reason}>{reason}</p>)}
      {row.state!=='stale'&&view.samples.find(s=>s.nodeId===row.nodeId)?.pools.map(pool=><p key={pool.id}>{pool.location} · {pool.model} · {pool.available?'Discovered / available':'Unavailable'} · {pool.slots===0?'Capacity not measured':pool.active+'/'+pool.slots}</p>)}
   </article>)}</div></Panel>
  </>}
 </>;
}
