import {useRef,useState} from 'react';
import {MerchantAdministration} from './MerchantAdministration';
import {useApp,useRemote} from '../app/context';
import {Header,Panel,ErrorBanner} from '../components/primitives';

type Receipt={operationId:string;orderId:string;amount:number;fee:number;reserveBasisPoints:number;confirmedAt:string;receiptReference?:string};
type Refund={operationId:string;receiptOperationId:string;amount:number;confirmedAt:string};
type Allocation={id:string;category:string;amount:number};
type Report={totals:{gross:number;refunds:number;fees:number;reserve:number;allocated:number;available:number};history:{receipt?:Receipt;refund?:Refund;allocation?:Allocation}[]};
const money=(n:number)=>new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB'}).format(n/100);
function minor(raw:string):number|null{
 const text=raw.trim().replace(',','.');
 if(!/^\d{1,11}(?:\.\d{1,2})?$/.test(text))return null;
 const [whole,fraction='']=text.split('.');
 const value=Number(whole)*100+Number(fraction.padEnd(2,'0'));
 return Number.isSafeInteger(value)&&value<=1_000_000_000_000?value:null;
}
export function OrchestraFunding(){
 const {api,preferenceScope}=useApp();
 const report=useRemote(()=>api.request<Report>('/funding'),[api,preferenceScope],0,true);
 const [kind,setKind]=useState<'receipts'|'refunds'|'allocations'>('receipts');
 const [operation,setOperation]=useState(''),[reference,setReference]=useState(''),[amount,setAmount]=useState(''),[fee,setFee]=useState('0'),[rate,setRate]=useState('400'),[category,setCategory]=useState(''),[receipt,setReceipt]=useState(''),[confirmed,setConfirmed]=useState('');
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const flight=useRef(false),pending=useRef<{key:string;id:string}|null>(null);
 const value=minor(amount),commission=minor(fee);
 const valid=value!==null&&value>0&&(kind==='allocations'?!!category.trim():!!operation.trim()&&!!reference.trim()&&!!confirmed&&Number.isFinite(Date.parse(confirmed))&&(kind==='refunds'||commission!==null&&commission<=value));
 async function save(){
  if(flight.current||!valid||!report.value||report.error||report.loading)return;
  if(!window.confirm('Записать подтверждённую операцию во внутренний реестр? Банковский перевод не выполняется.'))return;
  flight.current=true;setBusy(true);setError('');setNotice('');
  try{
   let body:Receipt|Refund|Allocation;
   if(kind==='allocations'){
    const key=JSON.stringify([category.trim(),value]);
    if(pending.current?.key!==key)pending.current={key,id:crypto.randomUUID()};
    body={id:pending.current.id,category:category.trim(),amount:value!};
   }else if(kind==='receipts'){
    body={operationId:operation.trim(),orderId:reference.trim(),amount:value!,fee:commission!,reserveBasisPoints:Number(rate),confirmedAt:new Date(confirmed).toISOString(),receiptReference:receipt.trim()||undefined};
   }else body={operationId:operation.trim(),receiptOperationId:reference.trim(),amount:value!,confirmedAt:new Date(confirmed).toISOString()};
   const result=await api.request<{status:string}>('/funding/'+kind,{method:'POST',body:JSON.stringify(body)});
   setNotice(result.status==='Duplicate'?'Операция уже учтена.':'Операция сохранена.');
   pending.current=null;setOperation('');setReference('');setAmount('');setFee('0');setReceipt('');setCategory('');setConfirmed('');report.reload();
  }catch{setError('Запись не подтверждена. Сверьте историю и повторите с теми же идентификаторами и данными.')}
  finally{flight.current=false;setBusy(false)}
 }
 const data=!report.error&&!report.loading?report.value:null;
 return <>
 <Header title="Финансы проекта" description="Закрытый реестр владельца Orchestra. Только внутренний учёт."/>
 <ErrorBanner text={error||report.error}/>
 <MerchantAdministration key={preferenceScope}/>
 <Panel title="Финансовый отчёт" aside={<button type="button" className="btn secondary" onClick={report.reload} disabled={busy||report.loading}>Обновить</button>}>
 {report.loading?<p role="status">Загрузка…</p>:!data?<p>Реестр недоступен или отключён.</p>:<>
 <dl>{Object.entries({Поступления:data.totals.gross,Возвраты:data.totals.refunds,Комиссии:data.totals.fees,'Налоговый резерв':data.totals.reserve,Распределено:data.totals.allocated,'Свободный остаток':data.totals.available}).map(([label,n])=><div key={label}><dt>{label}</dt><dd>{money(n)}</dd></div>)}</dl>
 {data.totals.available<0&&<p role="alert">Дефицит: новые распределения заблокированы.</p>}
 <p className="footnote">Резерв — плановая оценка, распределение не означает фактический расход. Это не банковский баланс.</p></>}
 </Panel>
 {data&&<>
 <Panel title="Внести операцию">
 <form className="stack" onSubmit={e=>{e.preventDefault();void save()}}>
 <label>Тип<select value={kind} disabled={busy} onChange={e=>{setKind(e.target.value as typeof kind);setOperation('');setReference('');setAmount('');setFee('0');setCategory('');setReceipt('');setConfirmed('')}}><option value="receipts">Подтверждённое поступление</option><option value="refunds">Подтверждённый возврат</option><option value="allocations">Распределение бюджета</option></select></label>
 {kind==='allocations'?<label>Статья бюджета<input value={category} maxLength={80} required disabled={busy} onChange={e=>setCategory(e.target.value)}/></label>:<>
 <label>Идентификатор операции из выписки<input value={operation} maxLength={160} required disabled={busy} onChange={e=>setOperation(e.target.value)}/></label>
 <label>{kind==='receipts'?'ID согласованного заказа (UUID)':'ID исходного поступления'}<input value={reference} maxLength={160} required disabled={busy} onChange={e=>setReference(e.target.value)}/></label>
 <label>Дата и время подтверждения (местное время)<input type="datetime-local" value={confirmed} required disabled={busy} onChange={e=>setConfirmed(e.target.value)}/></label>
 </>}
 <label>Сумма, ₽<input inputMode="decimal" value={amount} maxLength={14} required disabled={busy} onChange={e=>setAmount(e.target.value)}/></label>
 {kind==='receipts'&&<>
 <label>Комиссия, ₽<input inputMode="decimal" value={fee} maxLength={14} required disabled={busy} onChange={e=>setFee(e.target.value)}/></label>
 <label>Плановый резерв<select value={rate} disabled={busy} onChange={e=>setRate(e.target.value)}><option value="400">4%</option><option value="600">6%</option><option value="0">0% — только при подтверждённом основании</option></select></label>
 <label>Номер чека (если выдан)<input value={receipt} maxLength={160} disabled={busy} onChange={e=>setReceipt(e.target.value)}/></label>
 </>}
 <p>Вводите только сверенные данные. Не указывайте номера карт, персональные данные плательщиков или банковские секреты.</p>
 <button className="btn" disabled={busy||!valid}>{busy?'Сохранение…':'Записать в реестр'}</button>
 <p role="status">{notice}</p>
 </form>
 </Panel>
 <Panel title="История операций">
 {!data.history.length&&<p>Записей пока нет.</p>}
 <div className="stack">{[...data.history].reverse().map((e,i)=><article className="panel stack" key={i}>
 {e.receipt?<><strong>Поступление · {money(e.receipt.amount)}</strong><small>{e.receipt.operationId} · {new Date(e.receipt.confirmedAt).toLocaleString()}</small></>:e.refund?<><strong>Возврат · {money(e.refund.amount)}</strong><small>{e.refund.operationId} · {e.refund.receiptOperationId}</small></>:e.allocation?<><strong>{e.allocation.category} · {money(e.allocation.amount)}</strong><small>Распределение · {e.allocation.id}</small></>:null}
 </article>)}</div>
 </Panel>
 </>}
 </>;
}
