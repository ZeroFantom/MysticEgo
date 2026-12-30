import {useEffect,useRef,useState} from 'react';
import {Monitor} from 'lucide-react';
import type {Session} from './context';
import {useLocale} from './presentation';
import {browserKind,readConsent} from './browserPolicy';
type Product='AuditDesktop'|'AgentDesktop'|'LocalDesktop'|'CloudDesk';
const ports:Record<Product,number>={AuditDesktop:19471,AgentDesktop:19472,LocalDesktop:19473,CloudDesk:19474};
const products=Object.keys(ports) as Product[];
const hex=(bytes:Uint8Array)=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
const secret=/^[a-f0-9]{64}$/;
function localEndpoint(product:Product,path:string){return 'http://127.0.0.1:'+ports[product]+path}
export function DesktopSignIn({session,authUrl,onLogin,disabled,onBusy}:{session:Session;authUrl:string;onLogin:(s:Session)=>void;disabled:boolean;onBusy:(value:boolean)=>void}){
 const t=useLocale();
 const [checked,setChecked]=useState(false),[checking,setChecking]=useState(false);
 const discovery=useRef<AbortController|null>(null);
 const [offers,setOffers]=useState<Product[]>([]),[consent,setConsent]=useState(readConsent),[message,setMessage]=useState('');
 const [confirming,setConfirming]=useState<Product|null>(null);
 const [pending,setPending]=useState(false);
 const active=useRef<AbortController|null>(null);
 const eligible=consent?.desktopDiscovery===true&&location.protocol==='https:'&&browserKind()!=='desktop'&&browserKind()!=='unsupported'&&
  authUrl.replace(/\/$/,'')===location.origin&&session.url.replace(/\/$/,'')===location.origin;
 useEffect(()=>{const sync=()=>setConsent(readConsent());window.addEventListener('mystic-browser-consent',sync);window.addEventListener('storage',sync);return()=>{window.removeEventListener('mystic-browser-consent',sync);window.removeEventListener('storage',sync)}},[]);
 useEffect(()=>{
  setOffers([]);setMessage('');setChecked(false);setChecking(false);
  return()=>{discovery.current?.abort();discovery.current=null;active.current?.abort()};
 },[eligible]);
 async function discover(){
  if(!eligible||disabled||pending||discovery.current)return;
  const controller=new AbortController();discovery.current=controller;
  setChecking(true);setMessage('');
  try{
   const results=await Promise.all(products.map(async product=>{
    try{
     const r=await fetch(localEndpoint(product,'/availability'),{method:'GET',mode:'cors',credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(1800)])});
     if(!r.ok)return null;
     const data=await r.json();return data?.available===true&&data.product===product?product:null;
    }catch{return null}
   }));
   if(!controller.signal.aborted){setOffers(results.filter((p):p is Product=>p!==null));setChecked(true)}
  }finally{if(discovery.current===controller){discovery.current=null;setChecking(false)}}
 }
 async function pair(product:Product){
  if(disabled||pending||!eligible)return;
  const controller=new AbortController();active.current=controller;setPending(true);onBusy(true);setMessage('');setConfirming(product);
  try{
   const verifier=hex(crypto.getRandomValues(new Uint8Array(32)));
   const challenge=hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))));
   const response=await fetch(localEndpoint(product,'/approve'),{method:'POST',mode:'cors',credentials:'omit',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({challenge}),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(75000)])});
   if(!response.ok)throw Error('Подтверждение не получено.');
   const {code}=await response.json();
   if(typeof code!=='string'||!secret.test(code))throw Error('Некорректный ответ Desktop.');
   if(!readConsent()?.desktopDiscovery||controller.signal.aborted)return;
   const exchange=await fetch(location.origin+'/api/auth/desktop/redeem',{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({code,verifier}),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])});
   if(!exchange.ok)throw Error('Одноразовый вход истёк или сеанс Desktop изменился.');
   const result=await exchange.json();
   if(typeof result.accessToken!=='string'||!result.accessToken||typeof result.refreshToken!=='string'||!result.refreshToken||typeof result.user?.login!=='string'||!result.user.login)throw Error('Сервер вернул неполный сеанс.');
   if(controller.signal.aborted||!readConsent()?.desktopDiscovery||!window.confirm(t('Войти в браузере под аккаунтом {login}?').replace('{login}',()=>result.user.login))){
    void fetch(location.origin+'/api/auth/logout',{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({refreshToken:result.refreshToken}),signal:AbortSignal.timeout(5000)}).catch(()=>{});return;
   }
   onLogin({...session,authUrl:location.origin,token:result.accessToken,refreshToken:result.refreshToken,username:result.user.login});
  }catch(e){if(!controller.signal.aborted)setMessage(e instanceof Error?e.message:'Не удалось подтвердить вход.')}
  finally{if(active.current===controller){active.current=null;setConfirming(null);setPending(false);onBusy(false)}}
 }
 if(!eligible)return null;
 return <section className="auth-desktop" aria-label={t('Вход из Desktop')}>
  <button type="button" className="btn secondary" title={t('Найти приложения Desktop')} disabled={disabled||pending||checking} onClick={()=>void discover()}>
   <Monitor size={17} aria-hidden="true"/>{t(checking?'Проверяем…':'Продолжить из Desktop')}
  </button>
  {offers.map(p=><button type="button" className="btn secondary" key={p} disabled={disabled||pending||checking} onClick={()=>void pair(p)}>{t('Войти через')} {p}</button>)}
  <p role="status" className="footnote">{confirming?t('Подтвердите вход в {app}.').replace('{app}',confirming):t(message)||(!checking&&checked&&!offers.length?t('Нет доступных приложений Desktop. Запустите нужное приложение и повторите проверку.'):'')}</p>
 </section>;
}
