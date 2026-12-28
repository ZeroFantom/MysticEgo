import {useRef,useState} from 'react';
import {ApiError} from '@mysticego/sdk';
import {CreatorMerchants} from './CreatorMerchants';
import {CreatorOrders} from './CreatorOrders';
import {useApp,useRemote} from '../app/context';
import {Header,Panel,ErrorBanner} from '../components/primitives';
type Goal={id:string;title:string;target:number;confirmed:number;refunded:number;raised:number};
type GoalInput={id:string;title:string;target:number};
const root='/collective/creator-funding';
const money=(n:number)=>new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB'}).format(n/100);
export function CreatorHub(){
 const {api,preferenceScope,session}=useApp();
 const goals=useRemote(async()=>{
  try{
   const list=await api.request<Goal[]>(root);
   if(!Array.isArray(list))throw new Error('Сервер вернул некорректный список целей.');
   return list;
  }catch(reason){
   // CreatorFundingController.List returns 404 when CreatorFunding:Enabled is off.
   if(reason instanceof ApiError&&reason.status===404)return 'disabled' as const;
   throw reason;
  }
 },[api,preferenceScope],0,true);
 const list=goals.value;
 const [title,setTitle]=useState(''),[amount,setAmount]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [overlay,setOverlay]=useState<{url:string;expiresAt:string}|null>(null),[overlayBusy,setOverlayBusy]=useState(false);
 const overlayFlight=useRef(false);
 const pending=useRef<GoalInput|null>(null),inFlight=useRef(false);
 const validAmount=/^\d{1,10}(?:[.,]\d{1,2})?$/.test(amount.trim());
 const [whole,fraction='']=amount.trim().replace(',','.').split('.');
 const target=validAmount?Number(whole)*100+Number(fraction.padEnd(2,'0')):0;
 const valid=!!title.trim()&&title.trim().length<=100&&Number.isSafeInteger(target)&&target>0&&target<=1_000_000_000_000;
 async function create(){
  if(inFlight.current||!valid||goals.loading||goals.error||!Array.isArray(list))return;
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
 async function issueOverlay(goal:string){
  if(overlayFlight.current)return;
  let url:URL;
  try{url=new URL('/api/v1/public/creator-overlay',session.url);if(url.protocol!=='https:'&&!(url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname)))throw Error();}
  catch{setError('Для OBS требуется HTTPS-адрес Orchestra (или локальный тестовый адрес).');return;}
  if(!window.confirm('Показать название и сумму сбора любому обладателю ссылки на 12 часов? Предыдущая ссылка будет отозвана.'))return;
  overlayFlight.current=true;setOverlayBusy(true);setOverlay(null);setError('');
  try{
   const grant=await api.request<{token:string;expiresAt:string}>(root+'/goals/'+encodeURIComponent(goal)+'/overlay',{method:'POST'});
   if(!/^[a-f0-9]{64}$/.test(grant.token))throw Error();
   url.hash=grant.token;setOverlay({url:url.href,expiresAt:grant.expiresAt});
  }catch{setError('Не удалось подтвердить выдачу ссылки OBS. Попробуйте отозвать ссылку или повторить выдачу.')}
  finally{overlayFlight.current=false;setOverlayBusy(false)}
 }
 async function revokeOverlay(){
  if(overlayFlight.current)return;
  overlayFlight.current=true;setOverlayBusy(true);setError('');
  try{await api.request(root+'/overlay/revoke',{method:'POST'});setOverlay(null)}
  catch{setError('Не удалось подтвердить отзыв ссылки OBS. Повторите запрос.')}
  finally{overlayFlight.current=false;setOverlayBusy(false)}
 }
 const header=<Header title="Кабинет автора" description="Личные цели финансирования и поддержка авторов."/>;
 const refresh=<button type="button" className="btn secondary" disabled={goals.loading||busy} onClick={goals.reload}>Обновить</button>;
 // Mount merchant and order queries only after a successful list response.
 if(goals.error||!Array.isArray(list))return <>
  {header}
  <ErrorBanner text={goals.error}/>
  {goals.loading?<p role="status">Загрузка целей…</p>:!goals.error&&list==='disabled'?
   <Panel title="Поддержка авторов отключена" aside={refresh}>
    <p role="status">На этом сервере Orchestra сбор средств недоступен. Чтобы подключить раздел, обратитесь к администратору сервера.</p>
   </Panel>:
   <Panel title="Не удалось загрузить цели" aside={refresh}><p>Проверьте подключение и права доступа к кабинету автора.</p></Panel>}
 </>;
 return <>
  {header}
  <ErrorBanner text={error}/>
  <Panel title="Поддержка автора" aside={refresh}>
   <p>Средства перечисляются напрямую автору через платёжного провайдера. MysticEgo не хранит деньги и не выполняет переводы.</p>
   <a href="https://cloudtips.ru/donations" target="_blank" rel="noopener noreferrer">CloudTips — страница поддержки</a>
   <p><a href="https://yookassa.ru/platezhi-dlya-samozanyatyh" target="_blank" rel="noopener noreferrer">ЮKassa — оплата собственных услуг</a></p>
   <p className="footnote">Подключение провайдеров и подтверждение поступлений пока не доступны. Не передавайте секретные ссылки OBS или API-ключи.</p>
  </Panel>
  <CreatorMerchants key={'merchant-'+preferenceScope}/>
  <CreatorOrders key={preferenceScope}/>
  {goals.loading?<p role="status">Загрузка целей…</p>:<>
   <Panel title="Создать цель">
    <form className="stack" onSubmit={e=>{e.preventDefault();void create()}}>
     <label>Название<input required maxLength={100} value={title} disabled={busy} onChange={e=>setTitle(e.target.value)} placeholder="Новая VRM-модель"/></label>
     <label>Целевая сумма, ₽<input required inputMode="decimal" maxLength={13} value={amount} disabled={busy} onChange={e=>setAmount(e.target.value)} placeholder="20000,00"/></label>
     <button className="btn" disabled={busy||!valid}>{busy?'Сохранение…':'Создать цель'}</button>
    </form>
   </Panel>
   <Panel title="OBS · виджет цели" aside={<button type="button" className="btn secondary" disabled={overlayBusy} onClick={()=>void revokeOverlay()}>Отозвать ссылку</button>}>
    <p>Выдайте ссылку для Browser Source на карточке цели. Обладатель ссылки увидит только название и прогресс; не публикуйте ссылку в чате. Оверлей отключается после отзыва, истечения 12 часов или перезапуска Orchestra.</p>
    {overlay&&<div className="stack"><label>Секретная ссылка OBS<input readOnly value={overlay.url}/></label>
      <small>Действует до {new Date(overlay.expiresAt).toLocaleString()}</small>
      <button className="btn secondary" type="button" onClick={async()=>{try{await navigator.clipboard.writeText(overlay.url)}catch{setError('Скопируйте ссылку вручную.')}}}>Копировать для OBS</button></div>}
   </Panel>
   <Panel title="Мои цели">
    {!list.length&&<p>Пока нет целей финансирования.</p>}
    <div className="stack">{list.map(g=><article className="panel stack" key={g.id}>
     <strong>{g.title}</strong>
     <div>{money(g.raised)} / {money(g.target)}</div>
     <progress aria-label={'Прогресс: '+g.title} max={g.target} value={Math.min(g.target,Math.max(0,g.raised))} style={{width:'100%'}}/>
     <small>Подтверждено: {money(g.confirmed)} · Возвращено: {money(g.refunded)}</small>
     <small>Прогресс учитывает возвраты, но не комиссии и налоги; это не доступный банковский баланс.</small>
     <button type="button" className="btn secondary" disabled={overlayBusy} onClick={()=>void issueOverlay(g.id)}>Выдать ссылку OBS</button>
    </article>)}</div>
   </Panel>
  </>}
 </>;
}
