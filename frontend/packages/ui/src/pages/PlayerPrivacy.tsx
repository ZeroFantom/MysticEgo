import {useState,useEffect} from 'react';
import {Link} from 'react-router-dom';
import {useApp,useRemote} from '../app/context';
import {Header,Panel,ErrorBanner} from '../components/primitives';
import {ShieldCheck} from 'lucide-react';
type Options={friendsCanView:boolean;allowRequests:boolean;showDisplayName:boolean;showProgress:boolean;showTags:boolean};
type Permission={requester:string;state:string;expiresAt:string};
type Tag={author:string;text:string;approved:boolean};
type Privacy=Options&{permissions:Permission[];tags:Tag[]};
const root='/collective/playerprivacy';
const fields:[keyof Options,string][]=[['friendsCanView','Друзья могут смотреть профиль без отдельного запроса'],['allowRequests','Разрешать новые запросы просмотра'],['showDisplayName','Показывать отображаемое имя'],['showProgress','Показывать ранг и уровень'],['showTags','Показывать одобренные социальные теги']];
export function PlayerPrivacyPage(){
 const {api,preferenceScope}=useApp();
 const remote=useRemote(()=>api.request<Privacy>(root),[api,preferenceScope],3000,true);
 const [draft,setDraft]=useState<Options|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{setDraft(null);setError('')},[preferenceScope]);
 const p=remote.error?null:remote.value,options=draft??p;
 async function act(path:string,method:string,body:unknown){
  if(busy)return;setBusy(true);setError('');
  try{await api.request(root+path,{method,body:JSON.stringify(body)});if(path==='')setDraft(null);remote.reload()}catch(e){setError(String(e))}finally{setBusy(false)}
 }
 return <>
  <Header title="Приватность" description="Ваш профиль открывается только по разрешению или правилам для друзей."/>
  <ErrorBanner text={error||remote.error}/>
  <Panel title="Видимость профиля">
   {options&&p?<div className="stack player-privacy-fields">{fields.map(([key,label])=><label className="check-row" key={key}><input type="checkbox" checked={options[key]} disabled={busy} onChange={e=>setDraft({...options,[key]:e.target.checked})}/> {label}</label>)}
   <button className="btn" disabled={!draft||busy} onClick={()=>{if(draft)void act('','PUT',Object.fromEntries(fields.map(([k])=>[k,draft[k]])))}}>Сохранить приватность</button>
   <p className="footnote"><ShieldCheck size={16}/> Эти настройки относятся к игровой карточке. Никнейм доступен в поиске, если включена обнаруживаемость в настройках профиля. ФИО и телефон в карточке не выдаются.</p></div>:<p>Настройки загружаются или недоступны.</p>}
  </Panel>
  <Panel title="Запросы и разрешения">
   {p?.permissions.filter(r=>Date.parse(r.expiresAt)>Date.now()).map(r=><article className="panel stack" key={r.requester}>
    <strong>{r.state==='pending'?'Запрос на просмотр':'Временное разрешение'}</strong>
    <Link to={'/players/'+r.requester}>Игрок {r.requester}</Link><small>До {new Date(r.expiresAt).toLocaleTimeString()}</small>
    {r.state==='pending'?<div className="row-actions"><button className="btn" disabled={busy} onClick={()=>void act('/decision/'+r.requester,'POST',{action:'approve'})}>Разрешить на 15 минут</button><button className="btn secondary" disabled={busy} onClick={()=>void act('/decision/'+r.requester,'POST',{action:'deny'})}>Отклонить</button></div>:<button className="btn secondary" disabled={busy} onClick={()=>void act('/decision/'+r.requester,'POST',{action:'revoke'})}>Отозвать доступ</button>}
   </article>)}
   {!p?.permissions.length&&<p>Нет активных запросов или разрешений.</p>}
  </Panel>
  <Panel title="Как меня называют">
   <p>Добровольные предложения от подтверждённых контактов. Автор виден вам; другие видят только одобренный текст, если вы разрешили показ тегов.</p>
   {p?.tags.map(t=><article className="panel stack" key={t.author}><strong>{t.text}</strong><small>{t.approved?'Одобрен':'Ожидает вашего решения'}</small><Link to={'/players/'+t.author}>Автор {t.author}</Link>
    <div className="row-actions">{!t.approved&&<button className="btn" disabled={busy} onClick={()=>void act('/tagdecision/'+t.author,'POST',{action:'approve'})}>Одобрить</button>}<button className="btn secondary" disabled={busy} onClick={()=>void act('/tagdecision/'+t.author,'POST',{action:'remove'})}>Удалить</button></div>
   </article>)}
   {!p?.tags.length&&<p>Пока никто не предложил тег.</p>}
  </Panel>
 </>;
}
export function PlayerPrivacyNotice(){
 const {api,preferenceScope}=useApp();
 const remote=useRemote(()=>api.request<{pending:number}>(root+'/notice'),[api,preferenceScope],3000,true);
 if(remote.error||!remote.value?.pending)return null;
 return <aside className="audit-call-notice" role="status"><ShieldCheck size={20}/><div className="audit-call-notice-text"><strong>Запрос на просмотр профиля</strong><span>Ожидают решения: {remote.value.pending}</span></div><Link className="btn" to="/player-privacy">Рассмотреть</Link></aside>;
}
