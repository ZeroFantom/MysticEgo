import {useApp,useRemote} from '../app/context';
import {Panel,ErrorBanner} from '../components/primitives';
type Assignment={shopId:string;test:boolean;revoked:boolean;verified:boolean};
export function CreatorMerchants(){
 const {api,preferenceScope}=useApp();
 const data=useRemote(()=>api.request<Assignment[]>('/collective/creator-funding/merchants'),[api,preferenceScope]);
 return <Panel title="Платёжные интеграции" aside={<button type="button" className="btn secondary" onClick={data.reload} disabled={data.loading}>Обновить</button>}>
 <p>ЮKassa: административная привязка магазина. Она не подтверждает владение магазином и не разрешает приём платежей.</p>
 <ErrorBanner text={data.error}/>
 {data.loading?<p role="status">Загрузка…</p>:data.error||!data.value?<p>Интеграция отключена или недоступна.</p>:<>
 {!data.value.length&&<p>Магазин не назначен. Обратитесь к владельцу Orchestra.</p>}
 {data.value.map(x=><article className="panel stack" key={x.shopId+String(x.test)}><strong>ЮKassa · {x.test?'Тестовый':'Рабочий'} магазин</strong><span>ID: {x.shopId}</span><span>{x.revoked?'Привязка отозвана':'Назначен, владение не проверено'}</span></article>)}
 </>}
 <p>Не передавайте секретные ключи в чат, виджет или клиентское приложение.</p>
 </Panel>;
}
