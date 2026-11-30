import {useState,useEffect,useRef} from 'react';
import {useApp} from '../app/context';
import type {Library} from './PersonalAvatar';
const max=4*1024*1024;
export function RoomModelShare({room,active,credit,onChange}:{room:string;active:boolean;credit?:string|null;onChange:()=>void}){
 const {session,api}=useApp();
 const [file,setFile]=useState<File|null>(null),[consent,setConsent]=useState(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 const request=useRef<AbortController|null>(null);
 useEffect(()=>()=>request.current?.abort(),[]);
 const base=session.url.replace(/\/$/,'')+'/api/v1';
 const route=base+'/collective/dimensions/'+encodeURIComponent(room)+'/model';
 function choose(value:File|null){
  setConsent(false);setNotice('');
  if(value&&(!value.name.toLowerCase().endsWith('.vrm')||value.size>max||!value.size)){setFile(null);setNotice('Требуется VRM до 4 МиБ.');return}
  setFile(value);
 }
 async function library(){
  if(busy)return;setBusy(true);setNotice('');
  const controller=new AbortController();request.current=controller;
  try{
   const source=await api.request<Library>('/avatars/account/profile');
   const item=source.assets.find(a=>a.id===source.selection?.assetId&&a.extension.toLowerCase()==='.vrm'&&a.kind==='model');
   if(!item||item.size>max)throw Error('Выберите совместимую личную VRM в студии.');
   const response=await fetch(base+'/avatars/account/asset/'+encodeURIComponent(item.id),{headers:{Authorization:'Bearer '+session.token},signal:controller.signal,redirect:'error',cache:'no-store'});
   if(!response.ok)throw Error('Модель недоступна.');
   const blob=await response.blob();if(!controller.signal.aborted)choose(new File([blob],'my-avatar.vrm',{type:'application/octet-stream'}));
  }catch(e){if(!controller.signal.aborted)setNotice(String(e))}finally{if(!controller.signal.aborted)setBusy(false)}
 }
 async function act(revoke:boolean){
  if(busy||!revoke&&(!file||!consent))return;setBusy(true);setNotice('');
  const controller=new AbortController();request.current=controller;
  try{
   const response=await fetch(route,{method:revoke?'DELETE':'POST',headers:{Authorization:'Bearer '+session.token,...(revoke?{}:{'Content-Type':'application/octet-stream','X-MysticEgo-Model-Consent':'yes'})},body:revoke?undefined:file,cache:'no-store',redirect:'error',signal:controller.signal});
   if(!response.ok)throw Error('Не удалось выполнить действие. Проверьте формат, лицензию и лимит. HTTP '+response.status);
   if(!controller.signal.aborted){setFile(null);setConsent(false);setNotice(revoke?'Доступ к модели отозван.':'Модель передана комнате.');onChange()}
  }catch(e){if(!controller.signal.aborted)setNotice(String(e))}finally{if(!controller.signal.aborted)setBusy(false)}
 }
 return <div className="stack">
  <h3>Личный VRM</h3>
  <p>{active?'В комнате используется ваша модель.':'По умолчанию отображается Scout.'}</p>
  {credit&&<small>{credit}</small>}
  {active&&<button className="btn secondary" disabled={busy} onClick={()=>void act(true)}>Отозвать модель и вернуться к Scout</button>}
  <p>Эксперимент: только VRM 1.0 без текстур и внешних ресурсов, до 4 МиБ, с разрешением использования и распространения. Другие участники получают копию файла, включая его метаданные; отзыв не удаляет уже скачанные копии.</p>
  <button className="btn secondary" disabled={busy} onClick={()=>void library()}>Выбрать текущий VRM из моего профиля</button>
  <label>Или выбрать файл<input type="file" accept=".vrm" disabled={busy} onChange={e=>choose(e.target.files?.[0]??null)}/></label>
  {file&&<><small>Выбрано: {file.name} · {(file.size/1024).toFixed(0)} КиБ</small><label><input type="checkbox" checked={consent} disabled={busy} onChange={e=>setConsent(e.target.checked)}/> У меня есть право передать модель текущим и будущим участникам этой комнаты. Разрешаю передачу файла и его метаданных до отзыва или закрытия комнаты.</label><button className="btn" disabled={busy||!consent} onClick={()=>void act(false)}>Использовать личный VRM в измерении</button></>}
  {notice&&<p role="status">{notice}</p>}
 </div>;
}
