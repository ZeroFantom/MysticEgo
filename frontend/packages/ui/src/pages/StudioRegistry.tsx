import {useState,type FormEvent} from 'react';
import {useApp,useRemote} from '../app/context';
import {Header,Panel,ErrorBanner} from '../components/primitives';

type Entry={id:string;studioId:string;instanceId:string;kind:'replica'|'peer';name:string;fingerprint:string;status:string;challenge?:string;expiresAt:string;updatedAt:string};
type View={configured:boolean;entries:Entry[]};
type Topology={configured:boolean;studioId?:string;instanceId?:string;role:string};
const route='/orchestra/studio-registry';
const statusNames:Record<string,string>={pending:'Ожидает подписи',expired:'Срок проверки истёк','key-verified':'Владение ключом подтверждено',revoked:'Отозвано'};

export function StudioRegistry(){
 const {api}=useApp();
 const registry=useRemote(()=>api.request<View>(route),[api]);
 const topology=useRemote(()=>api.request<Topology>('/orchestra/studio-topology'),[api]);
 const [kind,setKind]=useState<'replica'|'peer'>('replica'),[studio,setStudio]=useState(''),[instance,setInstance]=useState(''),[name,setName]=useState(''),[key,setKey]=useState('');
 const [proofId,setProofId]=useState(''),[signature,setSignature]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const ready=registry.value?.configured===true&&topology.value?.configured===true;
 async function mutate(path:string,body?:unknown){
  setBusy(true);setError('');setNotice('');
  try{await api.request<Entry>(route+path,{method:'POST',...(body!==undefined?{body:JSON.stringify(body)}:{})});
   registry.reload();setNotice('Запись обновлена. Сетевой доступ и полномочия не выдаются.');return true;
  }catch(e){setError(String(e));return false}finally{setBusy(false)}
 }
 async function create(e:FormEvent){
  e.preventDefault();
  const studioId=kind==='replica'?topology.value?.studioId:studio.trim();
  if(!studioId||busy||!ready)return;
  if(await mutate('',{kind,studioId,instanceId:instance.trim(),name:name.trim(),publicKey:key.replace(/\s/g,'')})){
   setInstance('');setName('');setKey('');setStudio('');
  }
 }
 async function prove(e:FormEvent,id:string){
  e.preventDefault();if(busy)return;
  if(await mutate('/'+id+'/proof',{signature:signature.replace(/\s/g,'')})){setProofId('');setSignature('')}
 }
 return <>
  <Header title="Студии и клоны Orchestra" description="Реестр кандидатов на резервирование и федерацию. Только владелец студии."/>
  <ErrorBanner text={error||registry.error||topology.error||''}/>
  {notice&&<p role="status">{notice}</p>}
  <Panel title="Текущая студия">
   <p>{topology.value?.studioId??'StudioId не настроен'}</p>
   <p>Экземпляр: {topology.value?.instanceId??'—'} · {topology.value?.role??'—'}</p>
   <p className="footnote">Подтверждение владения ключом не является подключением узла. Репликация, повышение роли и сетевой обмен отключены.</p>
  </Panel>
  <Panel title="Добавить кандидата">
   {!ready?<p>Для управления требуется настроенная основная Orchestra и явный UUID владельца.</p>:<form className="stack" onSubmit={create}>
    <label>Тип<select value={kind} onChange={e=>setKind(e.target.value as 'replica'|'peer')}><option value="replica">Клон этой студии</option><option value="peer">Независимая студия</option></select></label>
    {kind==='peer'?<label>StudioId партнёра<input required value={studio} onChange={e=>setStudio(e.target.value)} maxLength={36}/></label>:<p>StudioId наследуется от основной Orchestra.</p>}
    <label>InstanceId кандидата<input required value={instance} maxLength={36} onChange={e=>setInstance(e.target.value)}/></label>
    <label>Название<input required value={name} maxLength={100} onChange={e=>setName(e.target.value)}/></label>
    <label>Публичный ключ RSA (SPKI DER, Base64)<textarea required rows={4} maxLength={2048} value={key} onChange={e=>setKey(e.target.value)}/></label>
    <p className="footnote">Сверьте отпечаток с владельцем узла по независимому каналу. Не вводите приватный ключ.</p>
    <button className="btn" disabled={busy}>Создать запрос на проверку</button>
   </form>}
  </Panel>
  {(['replica','peer'] as const).map(type=><Panel key={type} title={type==='replica'?'Клоны своей студии':'Независимые студии'} aside={<button className="btn secondary" onClick={registry.reload}>Обновить</button>}>
    <div className="stack">{(registry.value?.entries??[]).filter(row=>row.kind===type).map(row=><article className="panel stack" key={row.id}>
     <h3>{row.name}</h3><p>{statusNames[row.status]??row.status}</p><small>StudioId: {row.studioId} · InstanceId: {row.instanceId}</small>
     <p>SHA-256: <code style={{overflowWrap:'anywhere'}}>{row.fingerprint}</code></p>
     {row.status==='pending'&&row.challenge&&<>
      <label>Одноразовый challenge<textarea readOnly rows={7} value={row.challenge}/></label>
      <small>Действует до {new Date(row.expiresAt).toLocaleString()}. Подписать точные UTF-8 байты без добавления перевода строки.</small>
      {proofId===row.id?<form className="stack" onSubmit={e=>void prove(e,row.id)}>
       <label>Подпись Base64<textarea required rows={3} maxLength={1024} value={signature} onChange={e=>setSignature(e.target.value)}/></label>
       <button className="btn" disabled={busy}>Проверить подпись</button>
       <button type="button" className="btn secondary" disabled={busy} onClick={()=>{setProofId('');setSignature('')}}>Отмена</button>
      </form>:<button className="btn secondary" disabled={busy} onClick={()=>{setProofId(row.id);setSignature('')}}>Предоставить подпись</button>}
     </>}
     {(row.status==='pending'||row.status==='expired')&&<button className="btn secondary" disabled={busy} onClick={()=>void mutate('/'+row.id+'/renew')}>Выпустить новый challenge</button>}
     {row.status!=='revoked'&&<button className="btn secondary" disabled={busy} onClick={()=>{if(window.confirm('Отозвать регистрацию '+row.name+'?'))void mutate('/'+row.id+'/revoke')}}>Отозвать регистрацию</button>}
    </article>)}</div>
    {!registry.value?.entries.some(row=>row.kind===type)&&<p>Нет записей.</p>}
  </Panel>)}
 </>;
}
