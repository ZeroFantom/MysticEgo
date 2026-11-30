import {useApp,useRemote} from '../app/context';
import {Panel,ErrorBanner} from '../components/primitives';
type VaultStatus={shopId:string;test:boolean;stored:boolean};
type Assignment={shopId:string;test:boolean;revoked:boolean;verified:boolean};
export function CreatorMerchants(){
 const {api,preferenceScope}=useApp();
 const data=useRemote(()=>api.request<Assignment[]>('/collective/creator-funding/merchants'),[api,preferenceScope]);
 const vault=useRemote(()=>api.request<VaultStatus[]>('/collective/creator-funding/merchants/vault-status'),[api,preferenceScope]);
 return <Panel title="Платёжные интеграции" aside={<button type="button" className="btn secondary" onClick={()=>{data.reload();vault.reload();}} disabled={data.loading||vault.loading}>Обновить</button>}>
 <p>ЮKassa: административная привязка магазина. Она не подтверждает владение магазином и не разрешает приём платежей.</p>
 <ErrorBanner text={data.error}/>
 {data.loading?<p role="status">Загрузка…</p>:data.error||!data.value?<p>Интеграция отключена или недоступна.</p>:<>
 {!data.value.length&&<p>Магазин не назначен. Обратитесь к владельцу Orchestra.</p>}
 {data.value.map(x=><article className="panel stack" key={x.shopId+String(x.test)}><strong>ЮKassa · {x.test?'Тестовый':'Рабочий'} магазин</strong><span>ID: {x.shopId}</span><span>{x.revoked?'Привязка отозвана':'Назначен, владение не проверено'}</span>{!x.revoked&&<span>{vault.loading?'Проверка хранилища…':vault.error||!vault.value?'Статус хранилища недоступен':vault.value.find(v=>v.shopId===x.shopId&&v.test===x.test)?.stored?'Секрет сохранён (не проверен)':'Секрет не сохранён'}</span>}</article>)}
 </>}
 <p>Не передавайте секретные ключи в чат, виджет или клиентское приложение.</p>
 </Panel>;
}
