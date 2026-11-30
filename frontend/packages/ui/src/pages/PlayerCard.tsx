import {useState} from 'react';
import {Link,useParams} from 'react-router-dom';
import {useApp,useRemote} from '../app/context';
import {Header,Panel,ErrorBanner} from '../components/primitives';
import {ShieldCheck,UserRound} from 'lucide-react';

type Card={id:string;allowed:boolean;canRequest?:boolean;pending?:boolean;nickname?:string;displayName?:string;rank?:string|null;level?:number|null;tags?:string[];canSuggest?:boolean};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function PlayerCard(){
 const {id=''}=useParams();const {api,preferenceScope}=useApp();
 const valid=uuid.test(id);
 const profile=useRemote(()=>valid?api.request<Card>('/collective/players/'+id):Promise.resolve(null),[api,preferenceScope,id],5000);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[tag,setTag]=useState(''),[consent,setConsent]=useState(false);
 async function act(route:string,body?:unknown,method='POST'){if(busy)return;setBusy(true);setError('');try{await api.request('/collective/playerprivacy/'+route,{method,...(body===undefined?{}:{body:JSON.stringify(body)})});setTag('');setConsent(false);profile.reload()}catch(e){setError(String(e))}finally{setBusy(false)}}
 const card=!profile.loading&&!profile.error&&profile.value?.id.toLowerCase()===id.toLowerCase()?profile.value:null;
 return <>
  <Header title="Игрок MysticEgo" description="Игровая идентичность и доступный прогресс."/>
  <ErrorBanner text={error||(profile.error?'Профиль недоступен или скрыт настройками пользователя.':'')}/>
  <Panel title="Игровая карточка">
   {card&&!card.allowed?<div className="stack"><h2>Профиль закрыт</h2><p>{card.pending?'Запрос отправлен. Ожидаем решения пользователя.':'Для просмотра нужно разрешение владельца.'}</p>{card.canRequest&&<button className="btn" disabled={busy} onClick={()=>void act('request/'+id)}>Запросить доступ</button>}</div>:card?.allowed?<div className="stack">
    <h2><UserRound size={24}/> {card.nickname||'Игрок MysticEgo'}</h2>
    {card.displayName&&card.displayName!==card.nickname&&<p>Отображаемое имя: {card.displayName}</p>}
    <div className="infra-status-grid">
     <article className="infra-status-card"><small>Ранг</small><h3>{card.rank??'—'}</h3></article>
     <article className="infra-status-card"><small>Уровень</small><h3>{card.level??'—'}</h3></article>
    </div>
    {card.level==null&&<p>Подтверждённый игровой прогресс ещё недоступен.</p>}
    <p>ID игрока: <code style={{overflowWrap:'anywhere'}}>{card.id}</code></p>
    <p className="footnote"><ShieldCheck size={16}/> Карточка получена от текущей Orchestra. Она не подтверждает соответствие телефонному номеру.</p>
    {!!card.tags?.length&&<div><h3>Одобренные теги</h3>{card.tags.map(t=><span key={t} className="btn secondary" style={{margin:4}}>{t}</span>)}</div>}
    {card.canSuggest&&<div className="stack"><h3>Предложить социальное имя</h3><input value={tag} maxLength={60} placeholder="Как вы называете игрока" onChange={e=>{setTag(e.target.value);setConsent(false)}}/><label><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/> Согласен показать этот тег и свой ID владельцу профиля. Не отправляю чужую телефонную книгу.</label><button className="btn secondary" disabled={busy||!tag.trim()||!consent} onClick={()=>void act('tags/'+id,{text:tag,consent})}>Предложить тег</button><button className="btn secondary" disabled={busy} onClick={()=>void act('tags/'+id,undefined,'DELETE')}>Отозвать мой тег</button></div>}
    <Link className="btn secondary" to={'/collective?add='+encodeURIComponent(card.id)}>Открыть в коллективе</Link>
   </div>:<p>{valid&&profile.loading?'Загрузка…':'Карточка недоступна.'}</p>}
  </Panel>
  <Link className="btn secondary" to="/collective">Коллектив</Link>
 </>;
}
