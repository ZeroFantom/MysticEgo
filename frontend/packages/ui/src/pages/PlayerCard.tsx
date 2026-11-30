import {Link,useParams} from 'react-router-dom';
import {useApp,useRemote} from '../app/context';
import {Header,Panel,ErrorBanner} from '../components/primitives';
import {ShieldCheck,UserRound} from 'lucide-react';

type Card={id:string;nickname:string;displayName:string;rank?:string|null;level?:number|null};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function PlayerCard(){
 const {id=''}=useParams();const {api,preferenceScope}=useApp();
 const valid=uuid.test(id);
 const profile=useRemote(()=>valid?api.request<Card>('/collective/players/'+id):Promise.resolve(null),[api,preferenceScope,id]);
 const card=!profile.loading&&!profile.error&&profile.value?.id.toLowerCase()===id.toLowerCase()?profile.value:null;
 return <>
  <Header title="Игрок MysticEgo" description="Игровая идентичность и доступный прогресс."/>
  <ErrorBanner text={profile.error?'Профиль недоступен или скрыт настройками пользователя.':''}/>
  <Panel title="Игровая карточка">
   {card?<div className="stack">
    <h2><UserRound size={24}/> {card.nickname||'Игрок MysticEgo'}</h2>
    {card.displayName&&card.displayName!==card.nickname&&<p>Отображаемое имя: {card.displayName}</p>}
    <div className="infra-status-grid">
     <article className="infra-status-card"><small>Ранг</small><h3>{card.rank??'—'}</h3></article>
     <article className="infra-status-card"><small>Уровень</small><h3>{card.level??'—'}</h3></article>
    </div>
    {card.level==null&&<p>Подтверждённый игровой прогресс ещё недоступен.</p>}
    <p>ID игрока: <code style={{overflowWrap:'anywhere'}}>{card.id}</code></p>
    <p className="footnote"><ShieldCheck size={16}/> Карточка получена от текущей Orchestra. Она не подтверждает соответствие телефонному номеру.</p>
    <Link className="btn secondary" to={'/collective?add='+encodeURIComponent(card.id)}>Открыть в коллективе</Link>
   </div>:<p>{valid&&profile.loading?'Загрузка…':'Карточка недоступна.'}</p>}
  </Panel>
  <Link className="btn secondary" to="/collective">Коллектив</Link>
 </>;
}
