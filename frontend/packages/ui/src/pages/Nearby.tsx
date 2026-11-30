import {useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import {useApp,useRemote} from '../app/context';
import {DimensionScene,type ScenePeer} from '../avatar/DimensionScene';
import {Header,Panel,ErrorBanner} from '../components/primitives';
import {Wifi,ShieldCheck,UsersRound} from 'lucide-react';
type Message={id:string;alias:string;text:string;at:string;nickname?:string|null};
type Room={kind:'public'|'private'|'corporate';label:string;alias:string;expires:string;participants:number;revealed:boolean;messages:Message[];scene:ScenePeer[]};
type Status={available:boolean;enabled:boolean;room?:Room|null};
const root='/collective/nearby';
const kinds={public:'Публичный',private:'Частный',corporate:'Корпоративный'};
export function Nearby(){
 const {api,preferenceScope}=useApp();
 const remote=useRemote(()=>api.request<Status>(root),[api,preferenceScope],3000,true);
 const [text,setText]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[confirm,setConfirm]=useState(false);
 const [showScene,setShowScene]=useState(false);
 const value=remote.error?null:remote.value;
 const room=value?.room&&Date.parse(value.room.expires)>Date.now()?value.room:null;
 useEffect(()=>{setText('');setConfirm(false);setShowScene(false)},[room?.alias]);
 async function act(path:string,body:unknown){
  if(busy)return;setBusy(true);setError('');
  try{await api.request(root+'/'+path,{method:'POST',body:JSON.stringify(body)});if(path==='message')setText('');setConfirm(false);remote.reload()}
  catch(e){setError(String(e))}finally{setBusy(false)}
 }
 const mine=room?.scene.find(p=>p.id===room.alias);
 function move(dx:number,dz:number,turn=false,palette?:ScenePeer['palette']){
  if(!room||!mine)return;
  void act('pose',{alias:room.alias,x:Math.max(-5,Math.min(5,mine.x+dx)),z:Math.max(-5,Math.min(5,mine.z+dz)),yaw:turn?(mine.yaw+45)%360:mine.yaw,palette:palette??mine.palette});
 }
 return <>
  <Header title="Пространственный разлом" description="Временное пересечение реального и игрового пространства."/>
  <ErrorBanner text={error||remote.error}/>
  <Panel title="Чаты реальных локаций">
   <p><Wifi size={18} aria-hidden="true"/> Комната появляется автоматически при доступном наблюдении открытого Wi-Fi либо подтверждении доверенной сети. Local необязателен.</p>
   <p className="footnote">Другие участники не получают ID аккаунта, номер телефона, MAC или SSID. Наблюдение открытого Wi-Fi не подтверждает физическое присутствие. Сервер проверяет аккаунт; не обещаем анонимность перед оператором. Не публикуйте личные данные в сообщениях.</p>
   {value?.enabled?<button className="btn secondary" disabled={busy} onClick={()=>void act('preference',{enabled:false})}>Отключить чаты рядом и выйти</button>:value?.available?<button className="btn" disabled={busy} onClick={()=>void act('preference',{enabled:true})}>Разрешить автоматическое присоединение</button>:<p>{remote.loading?'Проверяем доступность…':'Служба Nearby недоступна или не настроена.'}</p>}
  </Panel>
  {room?<Panel title={room.label} aside={<small>{kinds[room.kind]} · <UsersRound size={14}/> {room.participants}</small>}>
   <p>Вы: <strong>{room.alias}</strong>{room.revealed?' · Никнейм открыт':''}</p>
   <p className="footnote">Подтверждение действует до {new Date(room.expires).toLocaleTimeString()}. При уходе из сети комната исчезнет.</p>
   <div className="row-actions">
    {room.revealed?<button className="btn secondary" disabled={busy} onClick={()=>void act('identity',{alias:room.alias,revealNickname:false})}>Скрыть никнейм</button>:<button className="btn secondary" disabled={busy} onClick={()=>setConfirm(!confirm)}>Открыть личность</button>}
    <Link className="btn secondary" to="/profile">Мой профиль</Link>
   </div>
   {confirm&&!room.revealed&&<div className="panel stack"><strong>Показать игровой никнейм участникам этой комнаты?</strong><p>Только никнейм, не телефон, ФИО, ID или ссылка на профиль. Можно снова скрыть, но участники могут запомнить увиденное.</p><button className="btn" disabled={busy} onClick={()=>void act('identity',{alias:room.alias,revealNickname:true})}>Показать никнейм</button><button className="btn secondary" onClick={()=>setConfirm(false)}>Отмена</button></div>}
   <div className="panel stack">
    <button className="btn secondary" onClick={()=>setShowScene(x=>!x)}>{showScene?'Свернуть сцену':'Войти в 3D-сцену разлома'}</button>
    {showScene&&<><DimensionScene peers={room.scene}/><small>До 8 отображаемых анонимных участников. Личные модели и имена не раскрываются.</small>
     {mine&&<><div className="row-actions">{[[-.6,0,'Влево'],[0,-.6,'Вперёд'],[0,.6,'Назад'],[.6,0,'Вправо']].map(([x,z,label])=><button className="btn secondary" key={label} disabled={busy} onClick={()=>move(Number(x),Number(z))}>{label}</button>)}<button className="btn secondary" disabled={busy} onClick={()=>move(0,0,true)}>Повернуться</button></div>
      <label>Палитра нейтрального VRM<select disabled={busy} value={mine.palette} onChange={e=>move(0,0,false,e.target.value as ScenePeer['palette'])}><option value="violet">Лавандовый</option><option value="scout">Эфирный</option><option value="amber">Янтарный</option></select></label></>}</>}
   </div>
   <div className="stack" aria-label="Сообщения">
    {room.messages.map(m=><article key={m.id} className="panel stack"><strong>{m.nickname||m.alias}</strong>{m.nickname&&<small>{m.alias}</small>}<p style={{overflowWrap:'anywhere',whiteSpace:'pre-wrap'}}>{m.text}</p><small>{new Date(m.at).toLocaleTimeString()}</small></article>)}
    {!room.messages.length&&<p>Пока нет сообщений.</p>}
   </div>
   <form className="stack" onSubmit={e=>{e.preventDefault();void act('message',{alias:room.alias,text})}}><label>Сообщение<input value={text} maxLength={500} onChange={e=>setText(e.target.value)}/></label><button className="btn" disabled={busy||!text.trim()}>Отправить</button></form>
  </Panel>:value?.enabled&&<Panel title="Ожидаем локальную сеть"><p><ShieldCheck size={18}/> Нет активной комнаты. На Android 12+ включите «Разлом» в нативном меню и разрешите участие здесь. Открытый Wi-Fi с интернетом не требует Local; защищённые комнаты требуют отдельной политики.</p></Panel>}
 </>;
}

export function NearbyNotice(){
 const {api,preferenceScope}=useApp();
 const remote=useRemote(()=>api.request<{room?:Pick<Room,'kind'|'label'|'expires'|'participants'>|null}>(root+'/notice'),[api,preferenceScope],5000,true);
 const room=remote.error?null:remote.value?.room;
 if(!room||Date.parse(room.expires)<=Date.now())return null;
 return <aside className="audit-call-notice" role="status"><Wifi size={22}/><div className="audit-call-notice-text"><strong>{room.label}</strong><span>{kinds[room.kind]} чат рядом · {room.participants} участников</span></div><Link to="/nearby" className="btn">Открыть чат</Link></aside>;
}

/** Native observation is intentionally untrusted, never an authorization credential. */
export function RiftWifiReceiver(){
 const {api,preferenceScope}=useApp();
 const status=useRemote(()=>api.request<Status>(root),[api,preferenceScope],15000,true);
 const enabled=!!status.value?.enabled&&!status.error;
 useEffect(()=>{
  if(!enabled)return;
  let last=0;
  const receive=(event:MessageEvent)=>{
   if(document.visibilityState!=='visible'||typeof event.data!=='string'||!/^mysticego-rift-v1:[0-9a-f]{64}$/.test(event.data))return;
   if(Date.now()-last<10000)return;last=Date.now();
   void api.request(root+'/wifi',{method:'POST',body:JSON.stringify({fingerprint:event.data.slice('mysticego-rift-v1:'.length)})}).catch(()=>{});
  };
  window.addEventListener('message',receive);return()=>window.removeEventListener('message',receive);
 },[api,preferenceScope,enabled]);
 return null;
}
