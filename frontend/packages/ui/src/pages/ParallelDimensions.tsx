import {useState,useEffect,useCallback} from 'react';
import {useApp,useRemote} from '../app/context';
import {Header,Panel,ErrorBanner} from '../components/primitives';
import {DimensionScene,type ScenePeer} from '../avatar/DimensionScene';
import {DimensionMediaPanel} from '../avatar/DimensionMediaPanel';
import {RoomModelShare} from '../avatar/RoomModelShare';
import {SceneStudio} from '../avatar/SceneStudio';
import {defaultEnvironment,themeNames,objectNames,type Environment} from '../avatar/dimensionEnvironment';
import {Link} from 'react-router-dom';
type Summary={id:string;name:string;invitation:boolean;members:number;expires:string;permanent?:boolean};
type Room={id:string;name:string;owner:boolean;expires:string;permanent?:boolean;environment?:Environment;mediaEpoch?:string;members:ScenePeer[];messages:{id:string;sender:string;text:string;at:string}[]};
type Contact={status:string;person:{id:string;nickname:string}};
const root='/collective/dimensions';
export function ParallelDimensions(){
 const {api,preferenceScope,session}=useApp();
 const list=useRemote(()=>api.request<{enabled:boolean;permanentAvailable?:boolean;sceneStudioAvailable?:boolean;interactionsAvailable?:boolean;personalModelsAvailable?:boolean;mediaAvailable?:boolean;rooms:Summary[]}>(root),[api,preferenceScope],3000,true);
 const contacts=useRemote(()=>api.request<Contact[]>('/collective/contacts'),[api,preferenceScope]);
 const me=useRemote(()=>api.request<{game:{id:string}}>('/collective/me'),[api,preferenceScope]);
 const [selected,setSelected]=useState(''),[name,setName]=useState(''),[friends,setFriends]=useState<string[]>([]),[text,setText]=useState('');
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const [scene,setScene]=useState(false),[invite,setInvite]=useState(''),[permanent,setPermanent]=useState(false),[editing,setEditing]=useState(false);
 const room=useRemote(()=>selected?api.request<Room>(root+'/'+selected):Promise.resolve(null),[api,preferenceScope,selected],1200,true);
 const active=!room.error&&room.value?.id===selected&&Date.parse(room.value.expires)>Date.now()?room.value:null;
 const mine=active?.members.find(p=>p.id===me.value?.game.id);
 const roomId=active?.id;
 const fetchModel=useCallback(async(id:string,signal:AbortSignal)=>{
  if(!roomId)throw Error('No room');
  const response=await fetch(session.url.replace(/\/$/,'')+'/api/v1'+root+'/'+roomId+'/model/'+encodeURIComponent(id),{headers:{Authorization:'Bearer '+session.token},cache:'no-store',redirect:'error',signal});
  if(!response.ok)throw Error('Model unavailable');
  const bytes=await response.arrayBuffer();
  if(bytes.byteLength>4*1024*1024)throw Error('Model exceeds limit');
  return bytes;
 },[roomId,session.url,session.token]);
 useEffect(()=>{setText('');setScene(false);setInvite('');setEditing(false)},[selected,preferenceScope]);
 async function act(path:string,body?:unknown,after?:(data:unknown)=>void){
  if(busy)return;setBusy(true);setError('');
  try{const result=await api.request(root+path,{method:'POST',...(body===undefined?{}:{body:JSON.stringify(body)})});after?.(result);list.reload();room.reload()}
  catch(e){setError(String(e))}finally{setBusy(false)}
 }
 function move(dx:number,dz:number,yaw?:number,palette?:ScenePeer['palette']){
  if(!mine||!active||mine.seatId)return;
  void act('/'+active.id+'/pose',{x:Math.max(-5,Math.min(5,mine.x+dx)),z:Math.max(-5,Math.min(5,mine.z+dz)),yaw:yaw??mine.yaw,palette:palette??mine.palette});
 }
 return <>
 <Header title="Параллельные измерения" description="Личные комнаты друзей: чат и совместное пространство."/>
 <ErrorBanner text={error||list.error||room.error}/>
 {!list.value?.enabled?<Panel title="Недоступно"><p>Служба пока отключена или недоступна.</p></Panel>:<>
 <Panel title="Создать измерение">
  <form className="stack" onSubmit={e=>{e.preventDefault();void act('',{name,friends,permanent:permanent&&!!list.value?.permanentAvailable},result=>{const id=(result as {id?:string})?.id;if(id)setSelected(id);setName('');setFriends([])})}}>
   <label>Название<input value={name} maxLength={80} required onChange={e=>setName(e.target.value)}/></label>
   {list.value.permanentAvailable?<label>Срок существования<select value={permanent?'permanent':'temporary'} onChange={e=>setPermanent(e.target.value==='permanent')}><option value="temporary">Временное · 12 часов</option><option value="permanent">Постоянное · до закрытия владельцем</option></select></label>:<p className="footnote">Временная комната на 12 часов. Постоянные комнаты пока отключены.</p>}
   {permanent&&list.value.permanentAvailable&&<p>Состав, приглашения, последние 100 сообщений и позиции аватаров будут сохранены на сервере до закрытия комнаты. Не отправляйте чувствительные данные.</p>}
   <p>Выберите до семи друзей. Они должны принять приглашение; при вступлении участники увидят игровой никнейм и ID аккаунта.</p>
   {(contacts.value??[]).filter(x=>x.status==='accepted').map(x=><label key={x.person.id}><input type="checkbox" checked={friends.includes(x.person.id)} disabled={busy||friends.length>=7&&!friends.includes(x.person.id)} onChange={e=>setFriends(old=>e.target.checked?[...old,x.person.id]:old.filter(id=>id!==x.person.id))}/> {x.person.nickname}</label>)}
   <button className="btn" disabled={busy||!name.trim()||!friends.length}>Создать комнату</button>
  </form>
 </Panel>
 <Panel title="Мои измерения">
  {list.value.rooms.map(r=><article className="panel stack" key={r.id}><strong>{r.name}</strong><small>{r.members} участников · {r.permanent?'Постоянное измерение':'до '+new Date(r.expires).toLocaleString()}</small>
  {r.invitation?<><p>Вас пригласили. Вступление открывает ваш игровой никнейм и ID участникам.</p><div className="row-actions"><button className="btn" disabled={busy} onClick={()=>void act('/'+r.id+'/accept',undefined,()=>setSelected(r.id))}>Вступить</button><button className="btn secondary" disabled={busy} onClick={()=>void act('/'+r.id+'/leave')}>Отклонить</button></div></>:<button className="btn secondary" onClick={()=>setSelected(r.id)}>Открыть</button>}</article>)}
  {!list.value.rooms.length&&<p>Нет комнат или приглашений.</p>}
 </Panel>
 {active&&<>
  <Panel title={active.name} aside={<button className="btn secondary" disabled={busy} onClick={()=>{if(window.confirm(active.owner?'Закрыть комнату для всех?':'Покинуть комнату?'))void act('/'+active.id+'/leave',undefined,()=>setSelected(''))}}>{active.owner?'Закрыть измерение':'Выйти'}</button>}>
   <p className="footnote">{active.permanent?'Постоянное измерение · история сохраняется на сервере':'Временное измерение · история исчезает при закрытии'}</p>
   <div className="stack">{active.members.map(p=><div key={p.id} className="row-actions"><Link to={'/players/'+p.id}>{p.name}</Link>{active.owner&&mine&&p.id!==mine.id&&<button className="btn secondary" disabled={busy} onClick={()=>{if(window.confirm('Удалить участника из измерения?'))void act('/'+active.id+'/remove/'+p.id)}}>Удалить</button>}</div>)}</div>
   {active.owner&&<form className="stack" onSubmit={e=>{e.preventDefault();if(invite)void act('/'+active.id+'/invite',{friend:invite},()=>setInvite(''))}}>
    <label>Пригласить ещё друга<select value={invite} onChange={e=>setInvite(e.target.value)}><option value="">Выберите друга</option>{(contacts.value??[]).filter(x=>x.status==='accepted'&&!active.members.some(p=>p.id===x.person.id)).map(x=><option key={x.person.id} value={x.person.id}>{x.person.nickname}</option>)}</select></label>
    <button className="btn secondary" disabled={busy||!invite||active.members.length>=8}>Отправить приглашение</button>
   </form>}
   {mine&&active.mediaEpoch&&list.value.mediaAvailable&&!list.error?<DimensionMediaPanel key={preferenceScope+':'+active.id+':'+active.mediaEpoch} admit={(camera,screen)=>api.request<{serverUrl:string;participantToken:string;expiresAt:string}>(root+'/'+active.id+'/media',{method:'POST',body:JSON.stringify({consent:true,camera,screen})})}/>:<p className="footnote">Групповая медиасвязь недоступна. Личные звонки — <Link to="/calls">Звонки</Link>.</p>}
   {active.messages.map(m=><article key={m.id} className="panel stack"><strong>{active.members.find(p=>p.id===m.sender)?.name??'Покинувший участник'}</strong><p style={{overflowWrap:'anywhere'}}>{m.text}</p><small>{new Date(m.at).toLocaleTimeString()}</small></article>)}
   <form className="stack" onSubmit={e=>{e.preventDefault();void act('/'+active.id+'/message',{text},()=>setText(''))}}><label>Сообщение<input value={text} maxLength={500} onChange={e=>setText(e.target.value)}/></label><button className="btn" disabled={busy||!text.trim()}>Отправить</button></form>
  </Panel>
  <Panel title="Сцена измерения" aside={<button className="btn secondary" onClick={()=>setScene(x=>!x)}>{scene?'Свернуть':'Открыть 3D'}</button>}>
   <p>{themeNames[(active.environment??defaultEnvironment).theme]}</p>
   {active.owner&&list.value.sceneStudioAvailable&&<button className="btn secondary" disabled={busy} onClick={()=>{setScene(false);setEditing(x=>!x)}}>{editing?'Закрыть редактор':'Scene Studio · Настроить окружение'}</button>}
   {editing&&active.owner&&list.value.sceneStudioAvailable?<SceneStudio key={active.id} environment={active.environment??defaultEnvironment} peers={active.members} busy={busy} onCancel={()=>setEditing(false)} onSave={draft=>void act('/'+active.id+'/environment',draft,()=>{setEditing(false);setScene(true)})}/>:scene&&<DimensionScene key={active.id} peers={active.members} environment={active.environment} fetchModel={list.value.personalModelsAvailable?fetchModel:undefined}/>} 
   {mine&&<div className="stack">
    <div className="row-actions">{[[-.6,0,'Влево'],[0,-.6,'Вперёд'],[0,.6,'Назад'],[.6,0,'Вправо']].map(([x,z,label])=><button key={label} className="btn secondary" disabled={busy||!!mine.seatId} onClick={()=>move(Number(x),Number(z))}>{label}</button>)}<button className="btn secondary" disabled={busy} onClick={()=>move(0,0,(mine.yaw+45)%360)}>Повернуться</button></div>
    <label>VRM Scout<select value={mine.palette} disabled={busy||!!mine.seatId} onChange={e=>move(0,0,undefined,e.target.value as ScenePeer['palette'])}><option value="violet">Лавандовый</option><option value="scout">Эфирный</option><option value="amber">Янтарный</option></select></label>
   </div>}
   {scene&&!editing&&mine&&list.value.interactionsAvailable&&<div className="stack">
    <h3>Взаимодействие с окружением</h3>
    {mine.seatId?<button className="btn" disabled={busy} onClick={()=>void act('/'+active.id+'/interact',{objectId:mine.seatId,action:'stand',revision:active.environment?.revision??0})}>Встать</button>:<>
     <p>Подойдите к предмету, чтобы взаимодействовать.</p>
     {(active.environment?.objects??[]).filter(o=>['bench','lantern','crystal'].includes(o.kind)).map(o=>{
      const near=Math.hypot(o.x-mine.x,o.z-mine.z)<=1.5;
      const occupied=active.members.some(p=>p.seatId===o.id);
      const action=o.kind==='bench'?'sit':o.active===false?'activate':'deactivate';
      return <div className="row-actions" key={o.id}><span>{objectNames[o.kind]} · {o.kind==='bench'?(occupied?'Занято':'Свободно'):o.active===false?'Выключено':'Включено'}</span><button className="btn secondary" disabled={busy||!near||o.kind==='bench'&&occupied} onClick={()=>void act('/'+active.id+'/interact',{objectId:o.id,action,revision:active.environment?.revision??0})}>{!near?'Подойдите ближе':o.kind==='bench'?'Сесть':action==='activate'?'Включить':'Выключить'}</button></div>
     })}
    </>}
   </div>}
   {mine&&list.value.personalModelsAvailable&&<RoomModelShare key={active.id} room={active.id} active={!!mine.personalModelId} credit={mine.modelCredit} onChange={()=>room.reload()}/>}
   {scene&&active.members.filter(p=>p.personalModelId&&p.modelCredit).map(p=><small key={p.id}>{p.name} · {p.modelCredit}</small>)}
   <p>Позиции синхронизируются между участниками комнаты; личные VRM передаются только с отдельного согласия.</p>
  </Panel>
 </>}
 </>}
 </>;
}
