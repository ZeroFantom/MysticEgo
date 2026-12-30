import {useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import {Clock3,Phone,PhoneIncoming,PhoneOff,Sparkle,UserRound,Video} from 'lucide-react';
import {findEtherPortrait} from '../art/ether/catalog';
import {useApp} from './context';
import './audit-call-notice.css';

export type CallContact={status:string;person:{id:string;displayName?:string;nickname?:string;avatarUrl?:string}};
type Ring={id:string;peer:string;kind:'audio'|'video';expires:string};
type Player={id:string;allowed:boolean;displayName?:string;nickname?:string;rank?:string|null};
type Props={call:Ring;contacts:CallContact[]|null;busy:boolean;error?:string;accept?:()=>void;decline:()=>void};
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const ranks=new Set(['F','E','D','C','B','A','S','SS','SSS']);
function nameOf(...labels:unknown[]){
 for(const text of labels){
  if(typeof text!=='string'||text.length>80||/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(text))continue;
  const name=text.trim();
  if(name&&!uuid.test(name))return name;
 }
 return '';
}
function Caller({peer,contact,kind,expires}:{peer:string;contact?:CallContact['person'];kind:Ring['kind'];expires:string}){
 const {api}=useApp();
 const [player,setPlayer]=useState<Player|null>(null);
 const [failed,setFailed]=useState('');
 const accepted=!!contact;
 useEffect(()=>{
  if(!accepted)return;
  const controller=new AbortController(),{signal}=controller;
  const timer=window.setTimeout(()=>controller.abort(),8000);
  void api.request<Player>('/collective/players/'+peer,{cache:'no-store',redirect:'error',signal})
   .then(card=>{
    if(!signal.aborted&&card?.allowed===true&&typeof card.id==='string'&&card.id.toLowerCase()===peer)setPlayer(card);
   }).catch(()=>{/* A hidden or unavailable profile must not prevent answering. */})
   .finally(()=>window.clearTimeout(timer));
  return ()=>{controller.abort();window.clearTimeout(timer)};
 },[api,peer,accepted]);
 const name=player?nameOf(player.displayName,player.nickname,contact?.nickname):'';
 const initial=name.split(/\s+/).slice(0,2).map(word=>Array.from(word)[0]).join('').toLocaleUpperCase('ru-RU');
 const src=player?findEtherPortrait(contact?.avatarUrl)?.src:undefined;
 const rank=player?.rank;
 const Icon=kind==='video'?Video:PhoneIncoming;
 return <div className="audit-ringing-peer">
  <div className="audit-ringing-portrait" aria-hidden="true">
   {src&&src!==failed?<img src={src} alt="" onError={()=>setFailed(src)}/>:initial||<UserRound size={32}/>}
   <Sparkle size={16} fill="currentColor"/>
  </div>
  <div className="audit-ringing-label">
   <div role="status" aria-atomic="true">
    <span><Icon size={16} aria-hidden="true"/>{kind==='video'?'Входящий видеозвонок':'Входящий аудиозвонок'}</span>
    <strong dir="auto">{name||'Контакт Audit'}</strong>
   </div>
   <div className="audit-ringing-meta">
    {rank&&ranks.has(rank)&&<small><Sparkle size={13} aria-hidden="true"/>Ранг {rank}</small>}
    <Remaining expires={expires}/>
   </div>
  </div>
 </div>;
}
function Remaining({expires}:{expires:string}){
 const deadline=Date.parse(expires);
 const [now,setNow]=useState(Date.now);
 useEffect(()=>{
  if(!Number.isFinite(deadline))return;
  const timer=window.setInterval(()=>setNow(Date.now()),1000);
  return ()=>window.clearInterval(timer);
 },[deadline]);
 if(!Number.isFinite(deadline))return null;
 return <span className="audit-ringing-clock" role="timer" aria-label="Осталось до завершения вызова">
  <Clock3 size={14} aria-hidden="true"/>{Math.max(0,Math.ceil((deadline-now)/1000))} с
 </span>;
}
export function IncomingAuditCall({call,contacts,busy,error,accept,decline}:Props){
 const {personal,preferenceScope}=useApp();
 const peer=call.peer.toLowerCase();
 const contact=uuid.test(peer)&&peer!=='00000000-0000-0000-0000-000000000000'&&peer!==personal?.game?.id?.toLowerCase()
  ?contacts?.find(row=>row.status==='accepted'&&row.person?.id?.toLowerCase()===peer)?.person:undefined;
 // Replace only the identity on a call or permission change. Keep keyboard focus on the actions.
 return <aside className="audit-ringing" aria-label="Входящий звонок">
  <Caller key={JSON.stringify([preferenceScope,call.id,peer,!!contact])} peer={peer} contact={contact} kind={call.kind} expires={call.expires}/>
  <div className="audit-ringing-actions">
   {accept?<button type="button" className="btn audit-ring-primary" disabled={busy} onClick={accept}><Phone size={17} aria-hidden="true"/>Принять</button>:
    <Link className="btn audit-ring-primary" to="/calls"><Phone size={17} aria-hidden="true"/>Открыть вызов</Link>}
   <button type="button" className="btn secondary audit-ring-decline" disabled={busy} onClick={decline}><PhoneOff size={17} aria-hidden="true"/>Отклонить</button>
  </div>
  {error&&<span role="alert">{error}</span>}
 </aside>;
}
