import {useRef,useState} from 'react';
import {useApp,useRemote} from '../app/context';
import {Header,Panel,ErrorBanner} from '../components/primitives';
type Goal={id:string;title:string;target:number;confirmed:number;refunded:number;raised:number};
type GoalInput={id:string;title:string;target:number};
const root='/collective/creator-funding';
const money=(n:number)=>new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB'}).format(n/100);
export function CreatorHub(){
 const {api,preferenceScope}=useApp();
 const goals=useRemote(()=>api.request<Goal[]>(root),[api,preferenceScope],0,true);
 const [title,setTitle]=useState(''),[amount,setAmount]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const pending=useRef<GoalInput|null>(null),inFlight=useRef(false);
 const validAmount=/^\d{1,10}(?:[.,]\d{1,2})?$/.test(amount.trim());
 const [whole,fraction='']=amount.trim().replace(',','.').split('.');
 const target=validAmount?Number(whole)*100+Number(fraction.padEnd(2,'0')):0;
 const valid=!!title.trim()&&title.trim().length<=100&&Number.isSafeInteger(target)&&target>0&&target<=1_000_000_000_000;
 async function create(){
  if(inFlight.current||!valid||goals.loading||goals.error||!goals.value)return;
  const name=title.trim();
  if(!pending.current||pending.current.title!==name||pending.current.target!==target)
   pending.current={id:crypto.randomUUID(),title:name,target};
  const input=pending.current;
  inFlight.current=true;setBusy(true);setError('');
  try{
   await api.request(root+'/goals',{method:'POST',body:JSON.stringify(input)});
   pending.current=null;setTitle('');setAmount('');goals.reload();
  }catch{setError('Не удалось подтвердить создание цели. Повторите с теми же данными, чтобы сохранить идентификатор операции.')}
  finally{inFlight.current=false;setBusy(false)}
 }
 return <>
  <Header title="Creator Hub" description="Личные цели финансирования и поддержка авторов."/>
  <ErrorBanner text={error||goals.error}/>
  <Panel title="Поддержка автора" aside={<button type="button" className="btn secondary" disabled={goals.loading||busy} onClick={goals.reload}>Обновить</button>}>
   <p>Средства перечисляются напрямую автору через платёжного провайдера. MysticEgo не хранит деньги и не выполняет переводы.</p>
   <a href="https://cloudtips.ru/donations" target="_blank" rel="noopener noreferrer">CloudTips — страница поддержки</a>
   <p><a href="https://yookassa.ru/platezhi-dlya-samozanyatyh" target="_blank" rel="noopener noreferrer">ЮKassa — оплата собственных услуг</a></p>
   <p className="footnote">Подключение провайдеров и подтверждение поступлений пока не доступны. Не передавайте секретные ссылки OBS или API-ключи.</p>
  </Panel>
  {goals.loading?<p role="status">Загрузка целей…</p>:goals.error||!goals.value?<Panel title="Недоступно"><p>Личный реестр отключён или недоступен. Проверьте соединение и настройки Orchestra.</p></Panel>:<>
   <Panel title="Создать цель">
    <form className="stack" onSubmit={e=>{e.preventDefault();void create()}}>
     <label>Название<input required maxLength={100} value={title} disabled={busy} onChange={e=>setTitle(e.target.value)} placeholder="Новая VRM-модель"/></label>
     <label>Целевая сумма, ₽<input required inputMode="decimal" maxLength={13} value={amount} disabled={busy} onChange={e=>setAmount(e.target.value)} placeholder="20000,00"/></label>
     <button className="btn" disabled={busy||!valid}>{busy?'Сохранение…':'Создать цель'}</button>
    </form>
   </Panel>
   <Panel title="Мои цели">
    {!goals.value.length&&<p>Пока нет целей финансирования.</p>}
    <div className="stack">{goals.value.map(g=><article className="panel stack" key={g.id}>
     <strong>{g.title}</strong>
     <div>{money(g.raised)} / {money(g.target)}</div>
     <progress aria-label={'Прогресс: '+g.title} max={g.target} value={Math.min(g.target,Math.max(0,g.raised))} style={{width:'100%'}}/>
     <small>Подтверждено: {money(g.confirmed)} · Возвращено: {money(g.refunded)}</small>
     <small>Прогресс учитывает возвраты, но не комиссии и налоги; это не доступный банковский баланс.</small>
    </article>)}</div>
   </Panel>
  </>}
 </>;
}
