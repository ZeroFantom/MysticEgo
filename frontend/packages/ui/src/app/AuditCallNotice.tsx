import {useEffect,useState} from 'react';
import {Link,useLocation} from 'react-router-dom';
import {Phone,PhoneOff,Video} from 'lucide-react';
import {useApp,useRemote} from './context';
import {IncomingAuditCall,type CallContact} from './IncomingAuditCall';
import './audit-call-notice.css';

type Notice={id:string;peer:string;incoming:boolean;kind:'audio'|'video';phase:'ringing'|'accepted';expires:string};
type NoticeResponse={enabled:boolean;call:Notice|null};
const route='/collective/calls';
export function AuditCallNotice(){
 const {api,preferenceScope}=useApp();
 const {pathname}=useLocation();
 const notices=useRemote(()=>api.request<NoticeResponse>(route+'/notice'),[api,preferenceScope],3000,true);
 const [now,setNow]=useState(Date.now);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const [dismissed,setDismissed]=useState<string|null>(null);
 const raw=notices.value?.enabled&&!notices.error?notices.value.call:null;
 const call=raw&&Date.parse(raw.expires)>now?raw:null;
 const peerId=pathname!=='/calls'&&dismissed!==call?.id?call?.peer:undefined;
 const contacts=useRemote(()=>peerId?api.request<CallContact[]>('/collective/contacts',{cache:'no-store',redirect:'error'}):Promise.resolve([]),[api,preferenceScope,peerId]);
 useEffect(()=>{const timer=window.setInterval(()=>setNow(Date.now()),1000);return()=>window.clearInterval(timer)},[]);
 useEffect(()=>{setError('');setDismissed(null)},[call?.id,preferenceScope]);
 if(!call||pathname==='/calls'||dismissed===call.id)return null;
 const peer=contacts.value?.find(x=>x.person.id===call.peer&&x.status==='accepted')?.person;
 const name=peer?.displayName||peer?.nickname||'Контакт MysticEgo';
 const ringing=call.phase==='ringing',incoming=ringing&&call.incoming;
 const Icon=call.kind==='video'?Video:Phone;
 async function decline(){
  if(!call||busy)return;
  setBusy(true);setError('');
  try{await api.request(route+'/'+call.id+'/end',{method:'POST'});setDismissed(call.id);notices.reload()}
  catch{setError('Не удалось завершить вызов. Повторите попытку.');notices.reload()}
  finally{setBusy(false)}
 }
 if(incoming)return <IncomingAuditCall call={call} contacts={contacts.error?null:contacts.value}
  busy={busy} error={error} decline={()=>void decline()}/>;
 return <aside className="audit-call-notice" aria-label="Состояние звонка">
  <div className="audit-call-notice-icon"><Icon size={24} aria-hidden="true"/></div>
  <div className="audit-call-notice-text" role="status" aria-live="polite">
   <strong>{ringing?'Исходящий':'Принятый'} {call.kind==='video'?'видеозвонок':'аудиозвонок'}</strong>
   <span>{name}</span>
   {ringing&&<small>Ожидает ответа · {Math.max(0,Math.ceil((Date.parse(call.expires)-now)/1000))} с</small>}
   {error&&<small role="alert">{error}</small>}
  </div>
  <div className="audit-call-notice-actions">
   <Link className="btn" to="/calls">К звонку</Link>
   <button type="button" className="btn secondary" disabled={busy} onClick={()=>void decline()}><PhoneOff size={16} aria-hidden="true"/>Завершить</button>
  </div>
 </aside>;
}
