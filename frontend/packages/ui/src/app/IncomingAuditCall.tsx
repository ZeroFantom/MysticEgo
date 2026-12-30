import {useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import {Clock3,Phone,PhoneIncoming,Sparkle,UserRound,Video} from 'lucide-react';
import {findEtherPortrait} from '../art/ether/catalog';
import {useApp} from './context';
import {usePresentation,type Language} from './presentation';
import './audit-call-notice.css';

export type CallContact={status:string;person:{id:string;displayName?:string;nickname?:string;avatarUrl?:string}};
type Ring={id:string;peer:string;kind:'audio'|'video';expires:string};
type Player={id:string;allowed:boolean;displayName?:string;nickname?:string;rank?:string|null};
type Props={call:Ring;contacts:CallContact[]|null;busy:boolean;error?:string;accept?:()=>void;decline:()=>void};
const labels={
 ru:{call:'Входящий звонок',audio:'Входящий аудиозвонок',video:'Входящий видеозвонок',fallback:'Контакт Audit',
     rank:'Ранг',remaining:'До завершения вызова',seconds:'с',accept:'Принять',open:'Открыть вызов',decline:'Отклонить',
     failed:'Не удалось завершить вызов. Повторите попытку.'},
 en:{call:'Incoming call',audio:'Incoming audio call',video:'Incoming video call',fallback:'Audit contact',
     rank:'Rank',remaining:'Time left to answer',seconds:'s',accept:'Answer',open:'Open call',decline:'Decline',
     failed:'Could not end the call. Try again.'},
 'zh-CN':{call:'来电',audio:'语音来电',video:'视频来电',fallback:'Audit 联系人',
     rank:'等级',remaining:'剩余接听时间',seconds:'秒',accept:'接听',open:'查看来电',decline:'拒接',
     failed:'无法结束通话。请重试。'},
 ko:{call:'전화 수신',audio:'음성 전화 수신',video:'영상 전화 수신',fallback:'Audit 연락처',
     rank:'등급',remaining:'응답까지 남은 시간',seconds:'초',accept:'받기',open:'통화 열기',decline:'거절',
     failed:'통화를 종료할 수 없습니다. 다시 시도해 주세요.'},
} satisfies Record<Language,Record<string,string>>;
type Labels=typeof labels.ru;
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
function Caller({peer,contact,kind,expires,text}:{text:Labels;peer:string;contact?:CallContact['person'];kind:Ring['kind'];expires:string}){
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
 const initial=name.split(/\s+/).slice(0,2).map(word=>Array.from(word)[0]).join('').toUpperCase();
 const src=player?findEtherPortrait(contact?.avatarUrl)?.src:undefined;
 const rank=player?.rank;
 const Icon=kind==='video'?Video:PhoneIncoming;
 return <div className="audit-ringing-peer">
  <div className="audit-ringing-sky" aria-hidden="true">
   <svg className="audit-ringing-orbit" viewBox="0 0 220 140" fill="none">
    <g transform="rotate(-16 110 70)">
     <ellipse cx="110" cy="70" rx="104" ry="25"/>
     <ellipse className="audit-ring-comet" cx="110" cy="70" rx="104" ry="25" pathLength="100"/>
    </g>
    <ellipse cx="110" cy="70" rx="88" ry="37" transform="rotate(23 110 70)"/>
    <path d="M22 18l2 6 6 2-6 2-2 6-2-6-6-2 6-2zM184 99l1.5 4.5 4.5 1.5-4.5 1.5-1.5 4.5-1.5-4.5-4.5-1.5 4.5-1.5z"/>
    <circle cx="168" cy="18" r="2"/><circle cx="40" cy="106" r="2"/>
   </svg>
   <div className="audit-ringing-portrait">
    {src&&src!==failed?<img src={src} alt="" onError={()=>setFailed(src)}/>:initial||<UserRound size={36}/>}
    <Sparkle size={18} fill="currentColor"/>
   </div>
  </div>
  <div className="audit-ringing-label">
   <div role="status" aria-atomic="true">
    <span><Icon size={18} aria-hidden="true"/>{text[kind]}</span>
    <strong dir="auto">{name||text.fallback}</strong>
   </div>
   <div className="audit-ringing-meta">
    {rank&&ranks.has(rank)&&<small><Sparkle size={13} aria-hidden="true"/>{text.rank} {rank}</small>}
    <Remaining expires={expires} text={text}/>
   </div>
  </div>
 </div>;
}
function Remaining({expires,text}:{expires:string;text:Labels}){
 const deadline=Date.parse(expires);
 const [now,setNow]=useState(Date.now);
 useEffect(()=>{
  if(!Number.isFinite(deadline))return;
  const timer=window.setInterval(()=>setNow(Date.now()),1000);
  return ()=>window.clearInterval(timer);
 },[deadline]);
 if(!Number.isFinite(deadline))return null;
 const remaining=Math.max(0,Math.ceil((deadline-now)/1000));
 return <span className="audit-ringing-clock" role="timer" aria-label={text.remaining} aria-live="off">
  <Clock3 size={15} aria-hidden="true"/>{remaining} {text.seconds}
 </span>;
}
export function IncomingAuditCall({call,contacts,busy,error,accept,decline}:Props){
 const {personal,preferenceScope}=useApp();
 const text=labels[usePresentation().value.language];
 const peer=call.peer.toLowerCase();
 const contact=uuid.test(peer)&&peer!=='00000000-0000-0000-0000-000000000000'&&peer!==personal?.game?.id?.toLowerCase()
  ?contacts?.find(row=>row.status==='accepted'&&row.person?.id?.toLowerCase()===peer)?.person:undefined;
 // Replace only the identity on a call or permission change. Keep keyboard focus on the actions.
 return <aside className="audit-ringing" aria-label={text.call}>
  <div className="audit-ringing-stage">
   <Caller key={JSON.stringify([preferenceScope,call.id,peer,!!contact])}
    peer={peer} contact={contact} kind={call.kind} expires={call.expires} text={text}/>
   <div className="audit-ringing-actions" aria-busy={busy}>
    {accept?<button type="button" className="audit-ring-primary" disabled={busy} onClick={accept}>
     <Phone size={21} aria-hidden="true"/>{text.accept}
    </button>:<Link className="audit-ring-primary" to="/calls">
     <Phone size={21} aria-hidden="true"/>{text.open}
    </Link>}
    <button type="button" className="audit-ring-decline" disabled={busy} onClick={decline}>
     <Phone size={21} aria-hidden="true"/>{text.decline}
    </button>
   </div>
  </div>
  {error&&<span role="alert">{error===labels.ru.failed?text.failed:error}</span>}
 </aside>;
}
