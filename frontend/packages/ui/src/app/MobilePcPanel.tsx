import {useLayoutEffect,useRef,useState} from 'react';
import {useApp} from './context';
import {ANDROID_ORIGIN} from './androidLaunch';
import {Panel,ErrorBanner} from '../components/primitives';

const actions={'system.health':'Состояние агента ПК','integrations.status':'Состояние интеграций ПК'} as const;
const metrics:Record<string,string>={uptimeMs:'Время работы, мс',managedHeapBytes:'Память .NET, байт',agentWorkingSetBytes:'Память агента, байт',agentThreads:'Потоки агента',openRgb:'OpenRGB',logitechGHub:'Logitech G HUB',msiCenter:'MSI Center',nvidia:'NVIDIA',lmStudioApi:'LM Studio API'};
const states={pending:'Ожидает локального подтверждения',claimed:'Подтверждено на ПК',declined:'Отклонено',expired:'Срок истёк','launch-requested':'ПК сообщил о запросе запуска',failed:'Ошибка запуска'};
type Action=keyof typeof actions;
type Station={id:string;name:string;online:boolean;actions:Action[];canPropose:boolean;canReadStatus:boolean};
type Proposal={id:string;alias:string;state:keyof typeof states};
type Result={action:Action;executionId:string;data:Record<string,number|boolean>};

function record(value:unknown):value is Record<string,unknown>{
 return !!value&&typeof value==='object'&&!Array.isArray(value);
}
function stations(value:unknown):Station[]{
 if(!Array.isArray(value))throw Error();
 const seen=new Set<string>();
 return value.map(row=>{
  if(!record(row)||typeof row.id!=='string'||!row.id.trim()||seen.has(row.id))throw Error();
  seen.add(row.id);
  const offered=Array.isArray(row.actions)?row.actions:[];
  return {id:row.id,name:typeof row.name==='string'?row.name:'',online:row.online===true,
   actions:(Object.keys(actions) as Action[]).filter(key=>offered.includes(key)),
   canPropose:row.canPropose===true,canReadStatus:row.canReadStatus===true};
 });
}

export function MobilePcPanel(){
 const {session,preferenceScope}=useApp();
 const eligible=location.origin===ANDROID_ORIGIN&&session.url.replace(/\/$/,'')===location.origin;
 const [rows,setRows]=useState<Station[]|null>(null),[station,setStation]=useState<Station|null>(null);
 const [action,setAction]=useState<Action>(),[result,setResult]=useState<Result|null>(null);
 const [alias,setAlias]=useState(''),[proposal,setProposal]=useState<Proposal|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const pending=useRef<AbortController|null>(null);

 function select(next:Station|null){
  pending.current?.abort();
  setBusy(false);setError('');setStation(next);setAction(next?.actions[0]);
  setAlias('');setProposal(null);setResult(null);
 }
 useLayoutEffect(()=>{
  select(null);setRows(null);
  return ()=>pending.current?.abort();
 },[eligible,session.token,preferenceScope]);

 async function run(name:string,args:Record<string,string>,accept:(value:unknown)=>void){
  pending.current?.abort();
  const request=new AbortController();
  pending.current=request;
  setBusy(true);setError('');setResult(null);
  function failed(message:string){
   // A rejected command can mean that the station went offline or access changed.
   if(request.signal.aborted)return;
   select(null);setRows(null);setError(message);
  }
  try{
   const id=crypto.randomUUID();
   const response=await fetch('/api/v1/mobile-pc/mcp',{method:'POST',
    headers:{Authorization:'Bearer '+session.token,'Content-Type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id,method:'tools/call',params:{name,arguments:args}}),
    credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.any([request.signal,AbortSignal.timeout(25000)])});
   if(response.status===403)return failed('Доступ к диагностике не настроен для этого аккаунта.');
   if(!response.ok)throw Error();
   const body=await response.json();
   if(request.signal.aborted)return;
   const text=body?.result?.content?.[0]?.text;
   if(body?.id!==id||body.error||body.result?.isError||typeof text!=='string')throw Error();
   accept(JSON.parse(text));
  }catch{
   failed('Не удалось получить данные. Обновите список разрешённых ПК.');
  }finally{
   if(!request.signal.aborted){pending.current=null;setBusy(false)}
  }
 }
 function refresh(){
  select(null);setRows(null);
  void run('pc.list',{},value=>setRows(stations(value)));
 }
 function diagnose(){
  if(!station||!action||!station.actions.includes(action))return;
  void run('pc.diagnose',{targetId:station.id,action},value=>{
   if(!record(value)||value.targetId!==station.id||value.action!==action||typeof value.executionId!=='string'||!record(value.data))throw Error();
   const data:Result['data']={};
   for(const [key,item] of Object.entries(value.data)){
    if(Object.hasOwn(metrics,key)&&(typeof item==='boolean'||typeof item==='number'))data[key]=item;
   }
   if(!Object.keys(data).length)throw Error();
   setResult({action,executionId:value.executionId,data});
  });
 }
 const validAlias=/^[A-Za-z0-9_.-]{1,40}$/.test(alias);
 function launchRequest(previous?:Proposal){
  if(!station?.canPropose||(previous?!station.canReadStatus:!validAlias))return;
  const targetId=station.id;
  setProposal(null);
  void run(previous?'pc.launch.status':'pc.launch.propose',previous?{targetId,requestId:previous.id}:{targetId,alias},value=>{
   if(!record(value)||value.targetId!==targetId||value.alias!==(previous?.alias??alias)||
    typeof value.id!=='string'||!value.id||(previous&&value.id!==previous.id)||
    typeof value.state!=='string'||!Object.hasOwn(states,value.state))throw Error();
   setProposal({id:value.id,alias:value.alias,state:value.state as keyof typeof states});
  });
 }

 if(!eligible)return null;
 return <Panel title="Компьютеры · диагностика MCP">
  <ErrorBanner text={error}/>
  <button className="btn secondary" disabled={busy&&!rows} onClick={refresh}>Получить список разрешённых ПК</button>
  {rows&&<div className="stack">
   {!rows.length?<p>Нет доступных компьютеров в списке.</p>:
    <label>Компьютер<select value={station?.id??''} onChange={e=>select(rows.find(r=>r.id===e.target.value&&r.online)??null)}>
     <option value="">Выберите ПК</option>
     {rows.map(r=><option key={r.id} value={r.id} disabled={!r.online}>{r.name||r.id} · {r.online?'Онлайн':'Офлайн'}</option>)}
    </select></label>}
   {station&&!action&&!station.canPropose&&<p>Для этого ПК нет доступных действий.</p>}
   {station&&action&&<>
    <label>Диагностика<select value={action} disabled={busy} onChange={e=>{setAction(station.actions.find(key=>key===e.target.value));setResult(null)}}>
     {station.actions.map(key=><option key={key} value={key}>{actions[key]}</option>)}
    </select></label>
    <button className="btn" disabled={busy} onClick={diagnose}>Запросить диагностику</button>
   </>}
   {result&&<div className="panel"><strong>{actions[result.action]}</strong>{Object.entries(result.data).map(([k,v])=><p key={k}>{metrics[k]}: {typeof v==='boolean'?(v?'Да':'Нет'):v.toLocaleString()}</p>)}<small>ID выполнения: {result.executionId}</small></div>}
   {station?.canPropose&&<>
    <p>Запуск возможен только после отдельного подтверждения на самом компьютере.</p>
    <label>Псевдоним программы из локального списка ПК<input value={alias} disabled={busy} maxLength={40} onChange={e=>{setAlias(e.target.value);setProposal(null)}} placeholder="например, editor"/></label>
    <button className="btn secondary" disabled={busy||!validAlias} onClick={()=>launchRequest()}>Предложить запуск на ПК</button>
    {proposal&&<div className="panel stack">
     <strong>{proposal.alias}</strong><p>Статус предложения: {states[proposal.state]}</p>
     {station.canReadStatus&&<button className="btn secondary" disabled={busy} onClick={()=>launchRequest(proposal)}>Обновить статус запуска</button>}
    </div>}
   </>}
  </div>}
 </Panel>;
}
