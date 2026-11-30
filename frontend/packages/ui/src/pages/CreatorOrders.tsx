import {useState} from 'react';
import {useApp,useRemote} from '../app/context';
import {Panel,ErrorBanner} from '../components/primitives';
type Order={id:string;description:string;amount:number;test:boolean;goalId?:string|null;verified:boolean;bound:boolean};
const money=(n:number)=>new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB'}).format(n/100);
export function CreatorOrders(){
 const {api,preferenceScope}=useApp();
 const orders=useRemote(()=>api.request<Order[]>('/collective/creator-funding/orders'),[api,preferenceScope]);
 const [test,setTest]=useState(false);
 const rows=!orders.error&&!orders.loading?orders.value:null;
 return <Panel title="Заказы и платежи" aside={<button type="button" className="btn secondary" disabled={orders.loading} onClick={orders.reload}>Обновить</button>}>
  <p>Подтверждение оплаты не означает зачисление средств на счёт. Создание платёжных ссылок и подключение магазина пока недоступны.</p>
  <ErrorBanner text={orders.error}/>
  {orders.loading?<p role="status">Загрузка заказов…</p>:!rows?<p>Реестр заказов отключён или недоступен.</p>:<>
   <label>Режим<select value={test?'test':'live'} onChange={e=>setTest(e.target.value==='test')}><option value="live">Рабочие заказы</option><option value="test">Тестовые заказы</option></select></label>
   {test&&<p className="footnote">Тестовые платежи не являются реальными поступлениями.</p>}
   {!rows.some(x=>x.test===test)&&<p>В этом режиме нет заказов.</p>}
   <div className="stack">{rows.filter(x=>x.test===test).map(x=><article key={x.id} className="panel stack">
    <strong>{x.description}</strong><span>{money(x.amount)}</span>
    <span>{x.verified?'Оплата подтверждена провайдером':x.bound?'Ожидает подтверждения':'Платёж ещё не привязан'}</span>
    <small>Заказ: {x.id}</small>{x.goalId&&<small>Цель: {x.goalId}</small>}
   </article>)}</div>
  </>}
 </Panel>;
}
