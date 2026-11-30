import {useState,type FormEvent} from 'react';
import {useApp,useRemote} from '../app/context';
import {Header,Panel,ErrorBanner} from '../components/primitives';
import {Radio,ExternalLink} from 'lucide-react';

type Card={provider:string;channel:string;title:string;url:string;updatedAt:string;expiresAt:string};
type Own={announcement?:Card;published:boolean;moderationBlocked:boolean};
const route='/collective/streams';
const providerName=(provider:string)=>provider==='twitch'?'Twitch':provider==='youtube'?'YouTube':'Неизвестная площадка';
function channelUrl(card:Card):string|undefined{
 if(card.provider==='twitch'&&/^[a-zA-Z0-9_]{1,25}$/.test(card.channel))return 'https://www.twitch.tv/'+card.channel.toLowerCase();
 if(card.provider==='youtube'&&/^UC[a-zA-Z0-9_-]{22}$/.test(card.channel))return 'https://www.youtube.com/channel/'+card.channel+'/live';
}
export function StreamDirectory(){
 const {api}=useApp();
 const listings=useRemote(()=>api.request<Card[]>(route),[api],30000,true);
 const mine=useRemote(()=>api.request<Own>(route+'/mine'),[api],30000,true);
 const [provider,setProvider]=useState('twitch'),[channel,setChannel]=useState(''),[title,setTitle]=useState('');
 const [filter,setFilter]=useState('all'),[query,setQuery]=useState(''),[consent,setConsent]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function publish(e:FormEvent){
  e.preventDefault();if(busy||!consent||mine.value?.moderationBlocked||!mine.value||mine.error)return;
  setBusy(true);setError('');
  try{await api.request<Own>(route+'/mine',{method:'PUT',body:JSON.stringify({provider,channel:channel.trim(),title:title.trim(),consent:true})});setConsent(false);mine.reload();listings.reload()}
  catch(e){setError(String(e))}finally{setBusy(false)}
 }
 async function unpublish(){
  if(busy)return;setBusy(true);setError('');
  try{await api.request(route+'/mine/unpublish',{method:'POST'});mine.reload();listings.reload()}
  catch(e){setError(String(e))}finally{setBusy(false)}
 }
 const current=(listings.value??[]).filter(card=>Date.parse(card.expiresAt)>Date.now()&&(filter==='all'||card.provider===filter)&&
  (card.title+' '+card.channel).toLowerCase().includes(query.trim().toLowerCase()));
 return <>
  <Header title="Трансляции MysticEgo" description="Объявления участников текущей экосистемы. Просмотр на официальных площадках."/>
  <ErrorBanner text={error||mine.error||listings.error||''}/>
  <Panel title="Смотреть" aside={<button className="btn secondary" onClick={()=>{listings.reload();mine.reload()}}>Обновить</button>}>
   <p className="footnote">Объявления публикуются пользователями добровольно. Наличие объявления не означает подтверждённого владельца канала или активного прямого эфира. Переход открывает внешнюю площадку.</p>
   <div className="row-actions"><label>Площадка<select value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">Все</option><option value="twitch">Twitch</option><option value="youtube">YouTube</option></select></label>
   <label>Поиск<input value={query} maxLength={120} onChange={e=>setQuery(e.target.value)}/></label></div>
   {listings.stale&&<p>Не удалось обновить каталог. Показаны последние доступные данные.</p>}
   {listings.loading&&!listings.value?<p>Загрузка…</p>:current.length===0?<p>{listings.error?'Каталог недоступен.':'Нет подходящих объявлений.'}</p>:<div className="two-col">
   {current.map((card,i)=>{const url=channelUrl(card);return <article className="panel stack" key={card.provider+':'+card.channel+':'+i}>
    <h3><Radio size={18}/> {card.title}</h3><p>{providerName(card.provider)} · {card.channel}</p>
    <small>Объявление до {new Date(card.expiresAt).toLocaleString()}</small>
    {url&&<a className="btn secondary" href={url} target="_blank" rel="noopener noreferrer"><ExternalLink size={16}/> Смотреть на площадке</a>}
   </article>})}</div>}
  </Panel>
  <Panel title="Объявить свой эфир">
   {mine.value?.moderationBlocked?<p>Публикация ограничена модерацией этой установки.</p>:<>
   {mine.value?.announcement&&<div className="stack"><p>Ваше объявление: {mine.value.announcement.title} · {mine.value.published?'Опубликовано':'Не опубликовано'}</p>
    {mine.value.published&&<><p>До {new Date(mine.value.announcement.expiresAt).toLocaleString()}</p><button className="btn secondary" disabled={busy} onClick={()=>void unpublish()}>Снять публикацию</button></>}
    <button className="btn secondary" disabled={busy} onClick={()=>{const a=mine.value?.announcement;if(a){setProvider(a.provider);setChannel(a.channel);setTitle(a.title);setConsent(false)}}}>Использовать предыдущие данные</button>
   </div>}
   <form className="stack" onSubmit={publish}>
    <label>Площадка<select value={provider} disabled={busy} onChange={e=>{setProvider(e.target.value);setChannel('');setConsent(false)}}><option value="twitch">Twitch</option><option value="youtube">YouTube</option></select></label>
    <label>{provider==='twitch'?'Имя канала Twitch':'ID канала YouTube (UC…)'}<input required value={channel} disabled={busy} maxLength={25} onChange={e=>{setChannel(e.target.value);setConsent(false)}}/></label>
    <label>Название эфира<input required minLength={2} maxLength={120} disabled={busy} value={title} onChange={e=>{setTitle(e.target.value);setConsent(false)}}/></label>
    <label className="check-row"><input type="checkbox" checked={consent} disabled={busy} onChange={e=>setConsent(e.target.checked)}/> Я имею право публиковать этот канал и хочу показать название и ссылку другим участникам на 6 часов.</label>
    <button className="btn" disabled={busy||!consent||!mine.value||!!mine.error}>Опубликовать объявление</button>
   </form>
   </>}
   <p className="footnote">Публикация не запускает OBS, не авторизует Twitch/YouTube и не передаёт внешним сервисам пароль или токен MysticEgo. Каталог пока не синхронизируется между независимыми студиями.</p>
  </Panel>
 </>;
}
