import {useApp,useRemote} from '../app/context';
import {Header,Panel,ErrorBanner} from '../components/primitives';
type Cost={type:string;id?:string;name?:string;cost?:number;totalCost?:number};
type Snapshot={at:string;currency?:string;balance?:number;totalBalance?:number;hourlyFee?:number;monthlyFee?:number;hoursLeft?:number;services:Cost[];costsAvailable:boolean;truncated:boolean};
type View={configured:boolean;stale:boolean;snapshot?:Snapshot};
export function InfrastructureBilling(){
 const {api}=useApp();
 const view=useRemote(()=>api.request<View>('/orchestra/billing'),[api],60000,true);
 const data=view.value?.snapshot;
 const fmt=(n?:number)=>n==null?'—':new Intl.NumberFormat(undefined,{maximumFractionDigits:2}).format(n);
 const money=(n?:number)=>n==null?'—':fmt(n)+' '+(data?.currency??'');
 return <><Header title="Timeweb Cloud · баланс и расходы" description="Финансовые данные подключённой инфраструктуры. Только владелец."/>
 <ErrorBanner text={view.error}/>
 <Panel title="Подключение" aside={<button className="btn secondary" onClick={view.reload}>Обновить</button>}>
 <p>{view.value?.configured?'Подключение настроено':view.loading?'Проверяем подключение…':'Не настроено: требуется отдельный токен чтения и ID владельца на сервере Orchestra.'}</p>
 <a href="https://timeweb.cloud/my/" target="_blank" rel="noopener noreferrer">Открыть Timeweb Cloud</a>
 {view.value?.stale&&<p role="status">Данные устарели. Последняя успешная выборка показана без подмены нулями.</p>}
 {data&&<><div className="infra-status-grid">
 <article className="infra-status-card"><small>Баланс</small><h3>{money(data.balance)}</h3><p>Общий баланс: {money(data.totalBalance)}</p></article>
 <article className="infra-status-card"><small>Абонентская плата</small><h3>{money(data.hourlyFee)} / ч</h3><p>{money(data.monthlyFee)} / мес</p></article>
 <article className="infra-status-card"><small>Оплачено часов</small><h3>{fmt(data.hoursLeft)}</h3></article>
 </div><p>Обновлено: {new Date(data.at).toLocaleString()}</p></>}
 </Panel>
 {data&&<Panel title="Стоимость активных сервисов">
 {!data.costsAvailable?<p>Разбивка недоступна или формат ответа не поддержан.</p>:<>
 <p className="footnote">Стоимость по данным API Timeweb; единица периода для каждой позиции не предполагается. Общая стоимость включает дополнительные услуги. Не складывайте вложенные услуги повторно.</p>
 {data.truncated&&<p>Показано не более 500 позиций.</p>}
 <div className="stack">{data.services.map((row,i)=><article className="panel" key={row.type+':'+row.id+':'+i}><h3>{row.name||row.type}</h3><p>{row.type} · {row.id??'—'}</p><p>Стоимость: {money(row.cost)} · с дополнительными услугами: {money(row.totalCost)}</p></article>)}</div>
 {data.services.length===0&&<p>Нет доступных позиций.</p>}
 </>}</Panel>}</>;
}
