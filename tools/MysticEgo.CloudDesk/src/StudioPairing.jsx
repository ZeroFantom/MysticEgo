import React,{useState} from 'react';

export default function StudioPairing({api}){
 const [kind,setKind]=useState('replica'),[studio,setStudio]=useState(''),[instance,setInstance]=useState('');
 const [initiatorStudio,setInitiatorStudio]=useState(''),[initiatorPrimary,setInitiatorPrimary]=useState('');
 const [identity,setIdentity]=useState(null),[challenge,setChallenge]=useState(''),[signature,setSignature]=useState(''),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const invalidate=()=>{setIdentity(null);setSignature('');setConfirmed(false);setChallenge('')};
 const resetProof=()=>{setSignature('');setConfirmed(false)};
 async function generate(e){
  e.preventDefault();setBusy(true);setError('');invalidate();
  try{setIdentity(await api.rpc('studio.identity',{studioId:studio.trim(),instanceId:instance.trim()}));}
  catch(err){setError(err.message||String(err))}finally{setBusy(false)}
 }
 async function sign(e){
  e.preventDefault();if(!confirmed||!identity)return;setBusy(true);setError('');setSignature('');
  try{const result=await api.rpc('studio.proof',{studioId:identity.studioId,instanceId:identity.instanceId,kind,initiatorStudioId:initiatorStudio.trim(),initiatorPrimaryId:initiatorPrimary.trim(),challenge,confirmed:true});setSignature(result.signature)}
  catch(err){setError(err.message||String(err))}finally{setBusy(false);setConfirmed(false)}
 }
 return <>
  <section><h2>Идентичность студии и клонов</h2><p>Локальная подготовка криптографического подтверждения для реестра Orchestra. Не развёртывает сервер, не подключает базы и не выдаёт полномочия.</p>
   <label>Назначение<select disabled={busy} value={kind} onChange={e=>{setKind(e.target.value);invalidate()}}><option value="replica">Клон существующей студии</option><option value="peer">Независимая студия — федерация</option></select></label>
   <p>{kind==='replica'?'Используйте StudioId основной Orchestra и уникальный InstanceId будущего клона.':'Используйте StudioId своей независимой студии и InstanceId её основной Orchestra.'}</p>
   <form onSubmit={generate}>
    <label>StudioId<input required disabled={busy} value={studio} maxLength={36} onChange={e=>{setStudio(e.target.value);invalidate()}}/></label>
    <label>InstanceId<input required disabled={busy} value={instance} maxLength={36} onChange={e=>{setInstance(e.target.value);invalidate()}}/></label>
    <button className="primary" disabled={busy}>Создать или открыть локальный ключ</button>
   </form>
   {identity&&<><label>Публичный ключ RSA (SPKI DER, Base64)<textarea readOnly rows={5} value={identity.publicKey}/></label><label>SHA-256 отпечаток<input readOnly value={identity.fingerprint}/></label><p>Передайте только публичный ключ и отпечаток владельцу инициирующей Orchestra. Сверьте отпечаток по независимому каналу. Приватный ключ остаётся в CloudDesk на этом компьютере.</p></>}
  </section>
  {identity&&<section><h2>Подтверждение запроса Orchestra</h2><form onSubmit={sign}>
   <label>StudioId инициатора<input required disabled={busy} maxLength={36} value={initiatorStudio} onChange={e=>{setInitiatorStudio(e.target.value);resetProof()}}/></label>
   <label>InstanceId основной Orchestra инициатора<input required disabled={busy} maxLength={36} value={initiatorPrimary} onChange={e=>{setInitiatorPrimary(e.target.value);resetProof()}}/></label>
   <label>Точный challenge из реестра<textarea required disabled={busy} rows={10} maxLength={2048} value={challenge} onChange={e=>{setChallenge(e.target.value);resetProof()}}/></label>
   <label><input type="checkbox" disabled={busy} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> Я проверил инициатора, назначение запроса и идентификаторы по независимому каналу и подтверждаю подпись.</label>
   <button className="primary" disabled={busy||!confirmed}>Подписать запрос</button>
  </form>{signature&&<><label>Подпись Base64<textarea readOnly rows={4} value={signature}/></label><p>Передайте подпись инициирующей Orchestra для проверки. Подпись не предоставляет доступ к инфраструктуре.</p></>}</section>}
  {error&&<section className="warning" role="alert">{error}</section>}
 </>;
}
