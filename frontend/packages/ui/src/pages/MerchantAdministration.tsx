import {useRef,useState} from 'react';
import {useApp} from '../app/context';
import {Panel,ErrorBanner} from '../components/primitives';
export function MerchantAdministration(){
 const {api}=useApp();
 const [owner,setOwner]=useState(''),[shop,setShop]=useState(''),[test,setTest]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const flight=useRef(false);
 const valid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(owner.trim())&&/^\d{1,32}$/.test(shop.trim());
 async function act(action:'assign'|'revoke'){
  if(!valid||flight.current||!window.confirm(action==='assign'?'Назначить магазин аккаунту без подтверждения владения? Приём оплаты не включается.':'Отозвать административную привязку?'))return;
  flight.current=true;setBusy(true);setError('');setNotice('');
  try{const r=await api.request<{status:string}>('/funding/merchants/'+action,{method:'POST',body:JSON.stringify({owner:owner.trim(),shopId:shop.trim(),test})});setNotice(r.status==='Duplicate'?'Операция уже учтена.':'Изменение записано.')}
  catch{setError('Операция не подтверждена. Проверьте доступность пилота и параметры.')}
  finally{flight.current=false;setBusy(false)}
 }
 return <Panel title="Назначение платёжного магазина">
 <p>Административная запись без ключей и без права принимать оплату. Не подтверждает владельца магазина.</p>
 <ErrorBanner text={error}/>
 <form className="stack" onSubmit={e=>{e.preventDefault();void act('assign')}}>
 <label>UUID аккаунта автора<input value={owner} maxLength={36} disabled={busy} onChange={e=>setOwner(e.target.value)} required/></label>
 <label>Shop ID ЮKassa<input value={shop} inputMode="numeric" maxLength={32} disabled={busy} onChange={e=>setShop(e.target.value)} required/></label>
 <label><input type="checkbox" checked={test} disabled={busy} onChange={e=>setTest(e.target.checked)}/> Тестовый магазин</label>
 <button className="btn" disabled={!valid||busy}>Назначить</button>
 <button className="btn secondary" type="button" disabled={!valid||busy} onClick={()=>void act('revoke')}>Отозвать</button>
 <p role="status">{notice}</p>
 </form>
 </Panel>;
}
