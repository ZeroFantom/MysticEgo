import {mountDesktopUpdate} from '../../../desktop/control/desktop-update-view.js';
import '../../../desktop/control/desktop-update.css';
import MaintenanceReports from './MaintenanceReports.jsx';
import React,{useState,useEffect,useRef,useMemo} from 'react';
import {createRoot} from 'react-dom/client';
import './style.css';
import {floatingIpStatus} from './floating-ip-status.mjs';
import {AppearanceControls} from './Appearance.jsx';
import LocalCenter from './LocalCenter.jsx';
import Infrastructure,{useInfrastructure} from './Infrastructure.jsx';
import Provision from './Provision.jsx';
import DomainPicker from './DomainPicker.jsx';
import DnsCleanup from './DnsCleanup.jsx';
import InfrastructureSetup from './InfrastructureSetup.jsx';
import RemoteScripts from './RemoteScripts.jsx';
import LabPresets from './LabPresets.jsx';
import StudioPairing from './StudioPairing.jsx';
const api=window.desk;
const names={local:'Локальный центр',home:'Обзор',monitor:'Инфраструктура',servers:'Облачные серверы',lab:'Тестовые стенды',studio:'Студии и клоны',ssh:'SSH-консоль',deploy:'Обновление узлов',journal:'Журнал',dns:'Домены и DNS'};
const icons={local:'◈',home:'◫',monitor:'⟷',servers:'▤',lab:'⟐',studio:'⛓',ssh:'›_',deploy:'◇',journal:'≡',dns:'◎'};
const fmt=(v,d=2)=>v==null?'—':Number.isFinite(Number(v))?Number(v).toLocaleString('ru-RU',{maximumFractionDigits:d}):String(v);
const stamp=t=>t?new Date(t).toLocaleTimeString('ru-RU'):'—';
const blank=()=>({data:null,at:0,error:''});
const planKey=p=>`${p.zone}:${p.id}`;
const publicIp=(s,type)=>(s.networks??[]).filter(n=>n.type==='public').flatMap(n=>n.ips??[]).find(i=>i.type===type&&i.ip)?.ip??'';
const serverIp=s=>publicIp(s,'ipv4');
const serverIp6=s=>publicIp(s,'ipv6');
const publicV4=ip=>{if(!/^(?:\d{1,3}\.){3}\d{1,3}$/.test(ip))return false;const [a,b,c,d]=ip.split('.').map(Number);return [a,b,c,d].every(x=>x<=255)&&a>0&&a<224&&a!==10&&a!==127&&!(a===100&&b>=64&&b<=127)&&!(a===169&&b===254)&&!(a===172&&b>=16&&b<=31)&&!(a===192&&(b===168||b===0&&(c===0||c===2)))&&!(a===198&&(b===18||b===19||b===51&&c===100))&&!(a===203&&b===0&&c===113);};
const gb=v=>fmt(Number(v)/1024,1)+' ГБ';
const hourPrice=p=>p.hourly!=null?Number(p.hourly):Number(p.price)/730;
const hourLabel=p=>`${p.hourly==null?'≈ ':''}${fmt(hourPrice(p),4)} ₽/ч`;
const stockText=p=>p?.availability==='confirmed'?'Наличие подтверждено API':'Наличие проверяется при заказе';
const stockNotice=p=>p?.availability==='confirmed'?'Наличие подтверждено API.':'API не сообщает остаток мощностей. Выполняется обычное создание VPS, без отдельного предзаказа. При отказе автоматического повтора нет.';
const planText=p=>`${p.cpu} vCPU · ${gb(p.ram)} RAM · ${gb(p.disk)} ${p.disk_type||'диск'}`;
function usePoll(action,enabled,interval,epoch){
 const [state,set]=useState(blank); const ref=useRef(0);
 useEffect(()=>{let stopped=false,timer,fail=0,nextDelay=interval; const gen=++ref.current;
  set(blank()); if(!enabled)return;
  async function tick(){try{const data=await api.rpc(action);if(stopped||gen!==ref.current)return;fail=data?.online===false&&data?.connected?fail+1:0;set({data,at:Date.now(),error:''});nextDelay=Math.max(Number(data?.retryAfterMs)||0,Math.min(interval*2**Math.min(fail,3),120000));}catch(e){if(stopped||gen!==ref.current)return;fail++;nextDelay=Math.min(interval*2**Math.min(fail,3),120000);set(s=>({...s,error:e.message||String(e)}));}finally{if(!stopped)timer=setTimeout(tick,nextDelay);}}
  tick();return()=>{stopped=true;clearTimeout(timer)};
 },[action,enabled,interval,epoch]);return state;
}
const jobStorage='mysticego.clouddesk.deploy.pending.v1';
function readJob(){try{const j=JSON.parse(localStorage.getItem(jobStorage)||'null');return j&&j.id&&j.f?.serverId&&['reserve','dns','dns-error','waiting','ssh'].includes(j.phase)?j:null}catch{return null}}
function DesktopUpdate(){const host=useRef(null);useEffect(()=>mountDesktopUpdate(host.current,api.updates),[]);return <div ref={host} className="clouddesk-update-host"/>}
function IdentityOperationsHandoff(){
 const [available,setAvailable]=useState(false),[error,setError]=useState('');
 useEffect(()=>{let active=true;api.identityOperationsAvailable?.().then(v=>{if(active)setAvailable(v===true)}).catch(()=>{});return()=>{active=false}},[]);
 if(!available)return null;
 return <><button className="subtle" onClick={()=>{setError('');api.identityOperations().catch(()=>setError('Не удалось открыть локальную диагностику.'))}}>Identity Operations · браузер</button>{error&&<span role="alert">{error}</span>}</>;
}
function App(){
 const [navigationOpen,setNavigationOpen]=useState(false);
 const navigationToggle=useRef(null);
 function closeNavigation(){
   setNavigationOpen(false);
   if(navigationToggle.current?.getClientRects().length)navigationToggle.current.focus();
 }
 const [tab,T]=useState(()=>readJob()?'monitor':'local'),[busy,B]=useState(''),[log,L]=useState([]),[token,K]=useState(''),[remember,R]=useState(true),[ready,Q]=useState(false),[authEpoch,E]=useState(0),[authChanging,AC]=useState(false),[operationError,OE]=useState(''),[now,N]=useState(Date.now());
 const [form,H]=useState({name:'mysticego-orchestra',role:'Orchestra',deploymentMethod:'native',databaseMode:'sqlite',network:'ipv4',zone:'',plan:'',os:'',host:'',port:'22',user:'root',domain:'',dnsZone:'',orchestra:'',script:'',command:'uptime'});
 const [installedTarget,setInstalledTarget]=useState(null);
 const [snapshot,setSnapshot]=useState(null);
 const [resetPreview,setResetPreview]=useState(null),[resetPhrase,setResetPhrase]=useState('');
 useEffect(()=>{setResetPreview(null);setResetPhrase('')},[installedTarget?.host,installedTarget?.node]);
 const [maintenanceFormat,setMaintenanceFormat]=useState('xlsx'),[maintenanceExport,setMaintenanceExport]=useState(false),[maintenanceError,setMaintenanceError]=useState('');
 async function serviceReport(scope){if(!installedTarget||maintenanceExport)return;setMaintenanceExport(true);setMaintenanceError('');
  try{const report=await api.rpc('deploy.maintenanceReport',{domain:installedTarget.domain,node:installedTarget.node,scope,format:maintenanceFormat});
    const bytes=Uint8Array.from(atob(report.content),c=>c.charCodeAt(0)),url=URL.createObjectURL(new Blob([bytes]));
    const link=document.createElement('a');link.href=url;link.download='MysticEgo-'+scope+'-'+new Date().toISOString().replace(/[:.]/g,'-')+'.'+maintenanceFormat;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }catch(e){setMaintenanceError(String(e.message||e))}finally{setMaintenanceExport(false)}
 }

 const [deployment,setDeployment]=useState(null),[notice,setNotice]=useState(null);
 useEffect(()=>{if(!notice)return;const timer=setTimeout(()=>setNotice(null),6500);return()=>clearTimeout(timer);},[notice]);
 useEffect(()=>api.onDeployProgress?.(message=>{
   const at=Date.now();
   setDeployment(current=>current?.status==='running'&&current.steps.at(-1)?.message!==message?{...current,steps:[...current.steps.slice(-199),{at,message}]}:current);
 }),[]);
 const [createUnknown,U]=useState(false),[capacityBlocks,CB]=useState({}),[catalogEpoch,CE]=useState(0);
 const [dnsSuggestion,DS]=useState({key:'',at:0,error:''}),[preferredDns,PD]=useState('');
 const [quickMode,QM]=useState('existing'),[quickJob,J]=useState(readJob); const quickLock=useRef(false),quickStarted=useRef(''),dnsStarted=useRef(''),reserveStarted=useRef(''),dnsAuto=useRef(false);
 const [wizard,W]=useState(null),[sshState,SS]=useState(null),[verified,VF]=useState(''),[password,PW]=useState(''),[wizBusy,WB]=useState(false),[wizError,WE]=useState(''),[sshEpoch,SE]=useState(0);
 useEffect(()=>{if(quickJob?.id&&quickJob?.f?.serverId)localStorage.setItem(jobStorage,JSON.stringify(quickJob));else localStorage.removeItem(jobStorage);},[quickJob]);
 const wizardLock=useRef(false), targetRef=useRef(''), wizardGen=useRef(0);
 const targetKey=f=>`${f.user}@${f.host}:${f.port}`;
 targetRef.current=targetKey(form);
 const validTarget=f=>/^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$/.test(f.host)&&/^[a-z_][a-z0-9_-]{0,31}$/.test(f.user)&&Number.isInteger(Number(f.port))&&Number(f.port)>0&&Number(f.port)<=65535;
 const set=(k,v)=>{H(f=>({...f,[k]:v}));};
 const changeRole=v=>{if(!['Orchestra','Global'].includes(v))return;H(f=>({...f,role:v,orchestra:v==='Global'?monitor.origin:'',domain:f.dnsZone?'':f.domain,name:`mysticego-${v.toLowerCase()}`}));};
 const add=(level,action,message)=>L(s=>[{level,action,message,at:Date.now()},...s].slice(0,100));
 async function run(action,args={},after){if(busy)return;B(action);OE('');if(['deploy','deploy.factoryReset','deploy.executeMaintenance','deploy.restoreOrchestra','deploy.recoverMaintenance','deploy.infrastructure'].includes(action))setDeployment({status:'running',domain:args.domain,host:args.host,steps:[{at:Date.now(),message:'SSH подтверждён. Начинаем развёртывание.'}]});add('wait',action,'Выполняется');try{const r=await api.rpc(action,args);if(action==='server.create'&&r?.orderState==='not_sent'){const message=`Заказ VPS не отправлен. ${r.error||'Ошибка подготовки.'}`;OE(message);add('error',action,message);U(false);return;}if(action==='server.create'&&['capacity_rejected','preset_rejected','location_rejected'].includes(r?.orderState)){CB(old=>({...old,[r.blockKey]:r.until}));H(f=>({...f,zone:'',plan:'',os:''}));CE(n=>n+1);const reason=r.orderState==='preset_rejected'?`Timeweb не нашёл тариф ${r.blockKey.slice(7)}.`:r.orderState==='location_rejected'?`Timeweb не принимает заказы в ${r.blockKey}.`:`Нет свободных мощностей: ${r.blockKey.includes(':')?'конфигурация '+r.blockKey:'локация '+r.blockKey}.`;const message=`${reason} Заказ отклонён. Вариант исключён на 15 минут; каталог синхронизируется, затем будет выбран следующий подходящий тариф, если он есть. Подтверди новый заказ. ${r.error||''}`;OE(message);add('error',action,message);U(false);return;}after?.(r);if(action==='deploy.inspectOrchestra')setInstalledTarget(r);if(r?.recovered)setInstalledTarget(current=>current?{...current,serviceState:'ready'}:current);if(['deploy','deploy.factoryReset','deploy.executeMaintenance','deploy.restoreOrchestra','deploy.recoverMaintenance','deploy.infrastructure'].includes(action))setDeployment(current=>({...current,resetNode:r?.reset?r.node:null,status:r?.queued?'queued':r?.maintenancePending?'maintenance-pending':r?.maintenanceScheduled?'maintenance-scheduled':r?.reset?'maintenance-unknown':'done'}));if(action==='deploy'){monitor.registerDeploy(args,r);if(args.serverId)J(null);}if(action==='dns.reconcile'){DS(x=>({...x,duplicates:[],at:0}));}if(action==='deploy.reserve'){J(x=>x&&String(x.id)===String(args.serverId)&&x.phase==='reserve'?{...x,phase:x.f.dnsZone?'dns':'waiting',message:'Роль и DNS-имя закреплены за VPS.'}:x);}if(r?.storageWarning||r?.warning&&action==='timeweb.disconnect')OE(r.storageWarning||r.warning);add('ok',action,action.startsWith('timeweb.')||action.startsWith('github.')?'Готово':typeof r==='string'?r:JSON.stringify(r,null,2));return r;}catch(e){
   const message=friendly(e);
   if(['deploy','deploy.reserve'].includes(action)&&message.includes('На VPS уже завершено развёртывание. Повторная установка запрещена.')){
     setDeployment(null);
     setNotice({message});
     add('ok',action,message);
     J(current=>current&&String(current.id)===String(args.serverId)?null:current);
     if(args.role==='Orchestra'&&args.domain&&!monitor.origin)monitor.selectSource('https://'+args.domain);
     return;
   }
   if(['deploy','deploy.factoryReset','deploy.executeMaintenance','deploy.restoreOrchestra','deploy.recoverMaintenance','deploy.infrastructure'].includes(action))setDeployment(current=>({...current,status:'failed',error:message}));OE(friendly(e));add('error',action,friendly(e));if(action==='server.create')U(true);if(action==='deploy.reserve')J(x=>x&&String(x.id)===String(args.serverId)?{...x,phase:'dns-error',message:friendly(e)}:x);}finally{B('');}}
 useEffect(()=>{let active=true;api.rpc('timeweb.restore').catch(e=>active&&OE(e.message)).finally(()=>active&&Q(true));const i=setInterval(()=>N(Date.now()),1000);return()=>{active=false;clearInterval(i)}},[]);
 const gh=usePoll('github.status',ready&&!authChanging,15000,authEpoch),tw=usePoll('timeweb.status',ready&&!authChanging,15000,authEpoch);
 const connected=gh.data?.connected===true&&tw.data?.connected===true;
 const monitor=useInfrastructure(connected);
 useEffect(()=>{if(monitor.registry.authenticated&&monitor.nodes.some(n=>n.role==='Orchestra')&&!quickJob)H(f=>f.role==='Orchestra'?{...f,role:'Global',domain:f.dnsZone?'':f.domain,name:'mysticego-global',orchestra:monitor.origin}:f.role==='Global'&&f.orchestra!==monitor.origin?{...f,orchestra:monitor.origin}:f);},[monitor.registry.authenticated,monitor.origin,!!quickJob]);
 const servers=usePoll('servers',connected,5000,authEpoch),catalog=usePoll('catalog',connected,30000,`${authEpoch}:${catalogEpoch}`);
 const domains=usePoll('domains.list',connected,30000,authEpoch);
 const dnsFresh=!!domains.at&&!domains.error&&now-domains.at<90000;
 const usableZones=(domains.data?.domains??[]).filter(d=>d.usable);
 const setDns=patch=>{dnsAuto.current=true;H(f=>({...f,...patch}));};
 useEffect(()=>{if(!dnsFresh||dnsAuto.current||quickJob||!usableZones.length)return;const rootHost=monitor.origin?new URL(monitor.origin).hostname:'';const sorted=[...usableZones].sort((a,b)=>a.fqdn.localeCompare(b.fqdn));const preferred=sorted.filter(d=>rootHost===d.fqdn||rootHost.endsWith('.'+d.fqdn)).sort((a,b)=>b.fqdn.length-a.fqdn.length)[0]||sorted.find(d=>d.fqdn.includes('mysticego'))||sorted[0];H(f=>f.dnsZone||f.domain?f:{...f,dnsZone:preferred.fqdn,domain:''});},[dnsFresh,domains.data,monitor.origin,quickJob]);
 const authLoading=!ready||authChanging||(!gh.data&&!gh.error)||(!tw.data&&!tw.error);
 const bothHealthy=connected&&gh.data?.online===true&&gh.data?.repoReady===true&&!gh.error&&!tw.error&&now-gh.at<45000&&now-tw.at<45000;
 const ipStatus=floatingIpStatus(tw,now);
 const ipReminder=ipStatus.warning?'\n\n'+ipStatus.message:'';
 const finance=tw.data?.finances??{},account=tw.data?.profile??{},github=gh.data?.profile??{},repo=gh.data?.repo;
 const blocked=Object.entries({...Object.fromEntries((catalog.data?.capacityBlocks??[]).map(b=>[b.key,b.until])),...capacityBlocks}).filter(([,until])=>until>now).map(([location])=>location);
 const blockKey=blocked.sort().join('|');
 const plans=useMemo(()=>(catalog.data?.plans??[]).filter(p=>(form.network==='ipv4'||p.dualStack===true)&&!blocked.includes(p.zone)&&!blocked.includes(p.location)&&!blocked.includes(planKey(p))&&!blocked.includes(`preset:${p.id}`)),[catalog.data,form.network,blockKey]),systems=catalog.data?.systems??[];
 const zones=useMemo(()=>[...new Set(plans.map(p=>p.zone))].sort(),[plans]);
 const cost=p=>hourPrice(p);
 const rank=(a,b)=>{const good=p=>Number(p.cpu)>=2&&Number(p.ram)>=4096&&Number(p.disk)>=40960;return Number(good(b))-Number(good(a))||Number(b.availability==='confirmed')-Number(a.availability==='confirmed')||cost(a)-cost(b)||Number(a.id)-Number(b.id)};
 // Keep an existing valid selection; never silently substitute a different paid product after initial choice.
 useEffect(()=>{if(!plans.length||!systems.length)return;H(f=>{const current=plans.find(p=>p.zone===f.zone&&planKey(p)===f.plan);const os=systems.some(s=>String(s.id)===f.os)?f.os:String(systems[0].id);if(current&&os===f.os)return f;const p=current||[...plans].sort(rank)[0];return {...f,zone:p.zone,plan:planKey(p),os};});},[catalog.data,form.network,blockKey,form.plan,form.zone,form.os]);
 const regionPlans=plans.filter(p=>p.zone===form.zone).sort(rank);
 const selected=regionPlans.find(p=>planKey(p)===form.plan);
 const catalogFresh=!!catalog.at&&!catalog.error&&now-catalog.at<75000;
 const canCreate=!quickJob&&bothHealthy&&catalogFresh&&!!selected&&systems.some(s=>String(s.id)===form.os)&&!busy&&!createUnknown;
 const items=servers.data?.servers??[];
 const serverFresh=!!servers.at&&!servers.error&&now-servers.at<20000;
 const availableCloud=serverFresh?items.filter(s=>s.status==='on'&&publicV4(serverIp(s))):[];
 const dnsTarget=tab==='monitor'&&quickMode==='new'?null:availableCloud.find(s=>serverIp(s)===form.host);
 const dnsKey=[form.dnsZone,form.role,form.network,dnsTarget?.id??'new',dnsTarget?serverIp(dnsTarget):''].join('|');
 useEffect(()=>{if(!connected||!form.dnsZone||!dnsFresh||quickJob||busy||wizBusy||!['monitor','deploy'].includes(tab))return;let stop=false,timer;const key=dnsKey;async function tick(){try{const result=await api.rpc('dns.suggest',{zone:form.dnsZone,role:form.role,network:form.network,host:dnsTarget?serverIp(dnsTarget):'',serverId:dnsTarget?String(dnsTarget.id):'',preferred:preferredDns});if(stop)return;H(f=>({...f,domain:result.domain,name:'mysticego-'+result.label}));DS({...result,key,at:Date.now(),error:''});}catch(e){if(!stop)DS({key,at:0,error:String(e.message||e)});}finally{if(!stop)timer=setTimeout(tick,30000)}}tick();return()=>{stop=true;clearTimeout(timer)}},[connected,form.dnsZone,dnsKey,dnsFresh,!!quickJob,!!busy,wizBusy,tab,preferredDns]);
 const managedDnsOk=!form.dnsZone||(dnsFresh&&dnsSuggestion.key===dnsKey&&!!dnsSuggestion.at&&now-dnsSuggestion.at<90000&&!dnsSuggestion.error&&!dnsSuggestion.duplicates?.length&&!dnsSuggestion.installed&&form.domain.endsWith('.'+form.dnsZone));
 const quickPlan=[...plans].sort(rank)[0];
 const quickCanCreate=bothHealthy&&catalogFresh&&!!quickPlan&&systems.length>0&&!busy&&!createUnknown;
 const updateAuth=async(action,args={})=>{if(busy||authChanging)return;AC(true);await run(action,args);E(x=>x+1);AC(false);};
 const login=async()=>{if(busy||authChanging)return;AC(true);try{await api.rpc('github.enable');await api.login();add('ok','GitHub','Открыта авторизация; состояние проверяется автоматически.');}catch(e){OE(e.message);}finally{E(x=>x+1);AC(false);}};
 const status=(state)=>state.error?'Ошибка связи':state.data?.connected&&state.data?.online===false?'Сессия сохранена · сеть недоступна':state.data?.connected?'Подключён':state.data?'Не подключён':'Проверка…';
 const live=(state,interval)=>{const age=Math.max(0,Math.floor((now-state.at)/1000));return <span className={'sync '+(state.error||state.data?.online===false||state.data?.repoReady===false||!state.at||age>interval?'stale':'')}><i/>{state.error||state.data?.online===false?'Связь потеряна':state.data?.repoReady===false?'Репозиторий не подтверждён':!state.at?'Синхронизация…':age>interval?'Данные устарели':`Получено ${age} с назад`}</span>};
 const field=(k,label,placeholder='',type='text')=><label>{label}<input type={type} value={form[k]} placeholder={placeholder} onChange={e=>set(k,e.target.value)}/></label>;
 const role=<label>Роль<select value={form.role} onChange={e=>changeRole(e.target.value)}><option>Orchestra</option><option>Global</option></select></label>;
 const button=(s,fn,kind='',disabled=false)=><button className={kind} disabled={!!busy||disabled} onClick={fn}>{s}</button>;
 const sshArgs=f=>({host:f.host,user:f.user,port:String(f.port)});
 const cloudId=f=>items.find(s=>serverIp(s)===f.host)?.id;
 const friendly=e=>String(e?.message??e).replace(/^Error invoking remote method 'rpc': Error: /,'');
 const selectedTarget=installedTarget && installedTarget.host===form.host &&
   String(installedTarget.serverId)===String(cloudId(form));
 const reportTarget=selectedTarget && tab==='deploy' && monitor.registry.authenticated &&
   monitor.origin==='https://'+installedTarget.domain &&
   monitor.nodes.some(node=>node.role==='Orchestra' && node.id===installedTarget.node) ? installedTarget : null;
 const maintenancePlan=reportTarget && snapshot?.target===reportTarget ? snapshot.plan : null;
 useEffect(()=>{
   setSnapshot(null);
   if(!reportTarget)return;
   let stopped=false,timer;
   async function poll(){
     let plan;
     try{plan=await api.rpc('deploy.maintenancePlan',{domain:reportTarget.domain,node:reportTarget.node});}
     catch(error){plan={action:'unknown',reason:friendly(error)};}
     if(stopped)return;
     setSnapshot({target:reportTarget,plan});
     timer=setTimeout(poll,5000);
   }
   void poll();
   return ()=>{stopped=true;clearTimeout(timer);};
 },[reportTarget]);

 function trackReset(result){
   setInstalledTarget({host:result.host,serverId:result.serverId,domain:result.domain,node:result.node,
     current:result.release,serviceState:result.maintenancePending?'missing':'unknown'});
   // TopologyPoll verifies the live node ID before reusing a session on the same domain.
   monitor.registerDeploy(null,result);
 }
 const closeWizard=()=>{if(wizardLock.current)return;wizardGen.current++;W(null);PW('');VF('');WE('');};
 function saveStatus(f,r){if(targetRef.current===targetKey(f))SS({...r,target:targetKey(f),at:Date.now()});}
 async function wizardStep(action,f,pending=null,extra={}){
  if(wizardLock.current||busy)return;
  if(!validTarget(f)){OE('Укажи корректные IP/DNS, пользователя и SSH-порт.');return;}
  wizardLock.current=true;WB(true);WE(''); const gen=++wizardGen.current;
  W({f,pending,state:'checking',stage:'identity',message:action==='ssh.cloudKey'?'Timeweb применяет публичный ключ…':action==='ssh.passwordKey'?'Вход и установка ключа…':'Проверяем защищённое SSH-подключение…'});
  let shown='identity',chain=Promise.resolve(),stageStarted=Date.now();
  const advance=stage=>{if(!['identity','access','ready'].includes(stage))return;chain=chain.then(async()=>{
    if(gen!==wizardGen.current||['identity','access','ready'].indexOf(stage)<=['identity','access','ready'].indexOf(shown))return;
    await new Promise(resolve=>setTimeout(resolve,Math.max(0,320-(Date.now()-stageStarted))));
    if(gen!==wizardGen.current)return;shown=stage;stageStarted=Date.now();
    W(w=>w?{...w,stage,message:stage==='access'?'Отпечаток совпал. Проверяем доступ по SSH-ключу…':stage==='ready'?'SSH-доступ подтверждён. Подключение готово.':w.message}:w);
  });};
  const unsubscribe=api.onSshProgress?.(event=>{if(event.flowId===String(gen))advance(event.stage);});
  try{
   const r=await api.rpc(action,{...sshArgs(f),...extra,flowId:String(gen)});if(gen!==wizardGen.current)return;
   await chain;if(gen!==wizardGen.current)return;
   saveStatus(f,r);
   if(r.state==='ready'){advance('access');advance('ready');await chain;if(gen!==wizardGen.current)return;W(w=>({...w,state:'ready',stage:'ready',message:r.message}));await new Promise(resolve=>setTimeout(resolve,650));if(gen!==wizardGen.current)return;SE(x=>x+1);W(null);VF('');PW('');add('ok','SSH',`${targetKey(f)} · ключ принят`);if(pending)await run(pending.action,pending.args,pending.after);}
   else W({f,pending,...r,stage:r.state==='auth'?'access':['trust','changed','setup'].includes(r.state)?'identity':shown});
  }catch(e){await chain;if(gen!==wizardGen.current)return;WE(friendly(e));W(w=>({...w,stage:action==='ssh.cloudKey'||action==='ssh.passwordKey'?'access':action==='ssh.trust'?'identity':shown,state:action==='ssh.cloudKey'||action==='ssh.passwordKey'?'auth':action==='ssh.trust'?(extra.replace==='REPLACE'?'changed':'trust'):'error',fingerprint:extra.displayFingerprint??w?.fingerprint??'',message:'Операция не завершена. Выбери способ подключения.'}));}
  finally{unsubscribe?.();wizardLock.current=false;WB(false);PW('');VF('');}
 }
 const beginSSH=(f,pending=null)=>wizardStep('ssh.prepare',f,pending);
 const runSSH=(action,args,after)=>beginSSH(args,{action,args,after});
 const go=(s,dest)=>{if(busy||wizardLock.current)return;const f={...form,serverId:'',requireDual:'',host:serverIp(s),user:'root',port:'22'};H(f);T(dest);targetRef.current=targetKey(f);beginSSH(f);};
 // A single read-only poll for the selected host; stop on rejected authentication to avoid repeated failed logins.
 useEffect(()=>{if(!connected||!validTarget(form)||!['ssh','deploy'].includes(tab))return;let stopped=false,timer;
  const f={...form};async function tick(){if(stopped)return;if(wizardLock.current){timer=setTimeout(tick,3000);return;}try{const r=await api.rpc('ssh.status',sshArgs(f));if(stopped)return;saveStatus(f,r);if(r.state==='ready'||r.state==='offline')timer=setTimeout(tick,15000);}catch(e){if(!stopped){saveStatus(f,{state:'offline',message:friendly(e)});timer=setTimeout(tick,30000);}}}timer=setTimeout(tick,800);return()=>{stopped=true;clearTimeout(timer)};
 },[connected,tab,form.host,form.user,form.port,sshEpoch]);
 useEffect(()=>{if(!connected){wizardGen.current++;W(null);PW('');VF('');}},[connected]);
 const currentSSH=sshState?.target===targetKey(form)?sshState:null;
 const sshLabels={ready:'Доступ подтверждён',auth:'Требуется ключ',trust:'Нужен fingerprint',changed:'Ключ изменился',offline:'Недоступен',setup:'Не настроен'};
 const wizardView=wizard&&<div className="ssh-overlay"><div className="ssh-modal" data-mcp-ssh-stage={wizard.stage??'identity'} data-mcp-ssh-state={wizard.state} role="dialog" aria-modal="true" aria-label="Настройка SSH"><div className="sectiontop"><div><div className="eyebrow">SECURE CONNECTION / SSH</div><h2>Подключение к серверу</h2></div><button disabled={wizBusy} onClick={closeWizard} aria-label="Закрыть">×</button></div><p className="ssh-target">{targetKey(wizard.f)}</p><div className="ssh-steps" aria-label="Этапы подключения">{[['identity','Подлинность'],['access','Доступ'],['ready','Готово']].map(([stage,label],index)=>{const current=['identity','access','ready'].indexOf(wizard.stage??'identity'),done=index<current||stage==='ready'&&wizard.stage==='ready';return <span key={stage} className={done?'done':index===current?'on':''} aria-current={index===current?'step':undefined}><b>{done?'✓':String(index+1).padStart(2,'0')}</b><span>{label}</span><small>{done?'Подтверждено':index===current?(wizBusy?'Проверяется':'Требуется действие'):'Ожидает'}</small></span>})}</div><p>{wizard.message}</p>{wizError&&<div className="warning">{wizError}</div>}
 {wizBusy?<div className="ssh-progress" role="status">{wizard.stage==='ready'?'✓ Подключение установлено':<><i/> {wizard.stage==='access'?'Проверка доступа…':'Проверка подлинности…'}</>}</div>:<>
 {['trust','changed'].includes(wizard.state)&&<><div className={wizard.state==='changed'?'warning':'notice'}><b>{wizard.state==='changed'?'Внимание: ключ хоста изменился':'Отпечаток, полученный по сети'}</b><pre className="fingerprint">{wizard.fingerprint||'Не удалось получить'}</pre></div><p>Для защиты от подмены сервера сверь отпечаток с независимым доверенным источником. В консоли VPS: <code>ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub</code>.</p><button onClick={()=>api.cloudConsole()}>Timeweb в браузере</button><label>Проверенный SHA256 fingerprint<input value={verified} onChange={e=>VF(e.target.value)} placeholder="SHA256:…" autoComplete="off"/></label><button className="primary" disabled={!wizard.fingerprint||verified.trim()!==wizard.fingerprint} onClick={()=>wizardStep('ssh.trust',wizard.f,wizard.pending,{fingerprint:verified.trim(),displayFingerprint:wizard.fingerprint,replace:wizard.state==='changed'?'REPLACE':''})}>{wizard.state==='changed'?'Заменить проверенный ключ хоста':'Подтвердить и продолжить'}</button></>}
 {wizard.state==='auth'&&<>{cloudId(wizard.f)&&wizard.f.user==='root'&&String(wizard.f.port)==='22'&&<div className="ssh-method"><h3>Timeweb Cloud <span className="pill green">Рекомендуется</span></h3><p>CloudDesk передаст только публичный ключ в API Timeweb и проверит, что сервер его принимает. Без ввода пароля.</p><button className="primary" onClick={()=>wizardStep('ssh.cloudKey',wizard.f,wizard.pending,{serverId:String(cloudId(wizard.f)),confirm:'ADD_KEY'})}>Добавить ключ через Timeweb</button></div>}<div className="ssh-method"><h3>Вход по паролю</h3><p>Однократный вход под {wizard.f.user}; публичный ключ будет добавлен в authorized_keys без удаления существующих записей. Пароль не сохраняется.</p><form onSubmit={e=>{e.preventDefault();const value=password;PW('');wizardStep('ssh.passwordKey',wizard.f,wizard.pending,{password:value,confirm:'ADD_KEY'});}}><label>Пароль SSH<input type="password" autoComplete="off" value={password} onChange={e=>PW(e.target.value)} placeholder="Пароль пользователя"/></label><button type="submit" disabled={!password}>Войти и установить ключ</button></form></div><p className="muted">Если API и парольный вход запрещены, используй консоль восстановления Timeweb. CloudDesk не сбрасывает пароль и не меняет настройки sshd.</p></>}
 <div className="actions"><button onClick={()=>beginSSH(wizard.f,wizard.pending)}>Повторить подключение</button><button onClick={closeWizard}>Отмена</button></div></> }</div></div>;
 const create=()=>{if(!canCreate)return;const price=`${hourLabel(selected)}${selected.hourly==null?` (оценка по цене тарифа ${fmt(selected.price)} ₽/мес ÷ 730 ч)`:""}`;if(!confirm(`Создать платный VPS ${form.name}?\n${selected.zone} · ${planText(selected)}\n${price}\nОбязательно: 1 публичный IPv4 (платный, сверх тарифа)${form.network==='dual'?' и IPv6 по условиям Timeweb':''}.\nБез резервного копирования и DDoS-защиты.\n${stockNotice(selected)}${ipReminder}`))return;run('server.create',{...form,preset:String(selected.id),price:String(selected.price??''),hourly:String(selected.hourly??''),capacityConsent:'STANDARD_ONLY',confirm:'CREATE'},r=>{T('servers');OE('');add('ok','Публичная сеть',`VPS #${r.serverId}: IPv4 ${r.ipv4} · IPv6 ${r.ipv6||'не запрошен'}`);});};
 const chooseQuickIp=ip=>{PD('');const server=availableCloud.find(s=>serverIp(s)===ip);H(f=>({...f,host:server?ip:'',user:'root',port:'22'}));};
 const startQuick=async({rootUrl,plan,target})=>{
  if(quickLock.current||quickJob||busy||wizBusy||!bothHealthy||!managedDnsOk)return;
  const f={...form,name:form.name,deploymentMethod:form.role==='Orchestra'?form.deploymentMethod:'native',databaseMode:form.role==='Orchestra'?(form.databaseMode??'sqlite'):'sqlite',orchestra:form.role==='Global'?rootUrl:'',user:'root',port:'22',confirm:'DEPLOY'};
  if(quickMode==='existing'&&(!target||!availableCloud.some(s=>String(s.id)===String(target.id)&&serverIp(s)===target.ip)))return;
  if(quickMode==='new'&&(!quickCanCreate||!plan))return;
  if(form.role==='Orchestra'&&(monitor.origin||monitor.nodes.some(n=>n.role==='Orchestra')||!monitor.discovery.at||Date.now()-monitor.discovery.at>=150000||monitor.discovery.error||monitor.discovery.candidates.length||!monitor.auto||monitor.discovery.truncated))return;
  if(form.role==='Global'&&(!rootUrl||!form.script||!monitor.registry.authenticated||Date.now()-monitor.registry.at>=30000))return;
  if(!confirm(quickMode==='new'?`Создать платный VPS и развернуть ${f.role}?\n${plan.zone} · ${planText(plan)} · ${hourLabel(plan)}\nПубличный IPv4 оплачивается отдельно. Хранилище: ${f.databaseMode}\nDNS: ${f.domain}${f.dnsZone?' · CloudDesk добавит A/AAAA при необходимости':''}\nБез бэкапов. ${stockNotice(plan)}\nVPS продолжит тарифицироваться при ожидании DNS или SSH.${ipReminder}`:`Развернуть ${f.role} на ${target.ip}?\nХранилище: ${f.databaseMode}\nDNS: ${f.domain}${f.dnsZone?' · CloudDesk добавит A/AAAA при необходимости':''}\nИспользуется существующий VPS. Установка изменит его конфигурацию.`))return;
  quickLock.current=true;quickStarted.current='';dnsStarted.current='';reserveStarted.current='';
  try{
   if(f.dnsZone){B('dns.check');J({phase:'checking-dns',f,message:'Проверяем домен и конфликты DNS до заказа.'});const args=quickMode==='existing'?{...f,host:target.ip,serverId:String(target.id)}:{...f,serverId:''};try{await api.rpc('dns.check',args);}catch(e){OE(friendly(e));J(null);return;}finally{B('');}}
   if(quickMode==='existing'){J({phase:'reserve',id:target.id,host:target.ip,f:{...f,host:target.ip,serverId:String(target.id),requireDual:String(f.network==='dual')},message:'Проверяем состояние VPS и DNS.'});return;}
   J({phase:'creating',f,message:'Timeweb создаёт VPS и публичную сеть…'});
   const r=await run('server.create',{...f,zone:plan.zone,preset:String(plan.id),os:String(systems[0].id),price:String(plan.price??''),hourly:String(plan.hourly??''),capacityConsent:'STANDARD_ONLY',confirm:'CREATE'});
   if(!r?.serverId||!r.ipv4){J(null);return;}
   const next={...f,host:r.ipv4,serverId:String(r.serverId),requireDual:String(f.network==='dual')};H({...next,serverId:'',requireDual:''});targetRef.current=targetKey(next);J({phase:'reserve',id:r.serverId,host:r.ipv4,f:next,message:'VPS создан. Настраиваем DNS.'});
  }finally{quickLock.current=false;}
 };
 useEffect(()=>{if(!connected||quickJob?.phase!=='reserve'||busy||wizBusy||wizard||wizardLock.current)return;const j=quickJob,key=String(j.id)+':'+j.f.domain;if(reserveStarted.current===key)return;reserveStarted.current=key;H({...j.f,serverId:'',requireDual:''});targetRef.current=targetKey(j.f);runSSH('deploy.reserve',j.f);},[connected,quickJob?.id,quickJob?.phase,busy,wizBusy,wizard]);
 const reconcileDns=()=>{const d=dnsSuggestion;if(!dnsTarget||!d.duplicates?.length||!d.deleteRecords?.length||!d.at||d.key!==dnsKey||preferredDns&&preferredDns!==d.domain||busy||quickJob||wizard||wizBusy)return;if(!confirm(`Сохранить ${form.domain} и удалить только проектные A/AAAA-записи этих имён на VPS #${dnsTarget.id}?\n${d.deleteRecords.map(r=>`${r.name} · ${r.type} → ${r.value} (#${r.id})`).join('\n')}\nОстальные DNS-записи сохранятся. Сначала будет проверена существующая установка через доверенный SSH.`))return;runSSH('dns.reconcile',{...form,host:serverIp(dnsTarget),serverId:String(dnsTarget.id),user:'root',port:'22',aliases:d.duplicates,records:d.deleteRecords,confirm:'REMOVE_ALIAS'});};
 useEffect(()=>{if(!connected||quickJob?.phase!=='dns'||busy||wizBusy)return;const j=quickJob,key=String(j.id)+':'+j.f.domain;if(dnsStarted.current===key)return;dnsStarted.current=key;B('dns.prepare');(async()=>{try{const r=await api.rpc('dns.prepare',j.f);add('ok','DNS',`${r.domain} → ${r.ipv4}${r.ipv6?' / '+r.ipv6:''}`);J(x=>x&&x.id===j.id&&x.phase==='dns'?{...x,phase:'waiting',message:'DNS-записи добавлены. Ожидаем публичного разрешения имени.'}:x);}catch(e){add('error','DNS',friendly(e));J(x=>x&&x.id===j.id&&x.phase==='dns'?{...x,phase:'dns-error',message:friendly(e)}:x);}finally{B('');}})();},[connected,quickJob?.id,quickJob?.phase,busy,wizBusy]);
 const retryDns=()=>{if(quickJob?.phase!=='dns-error'||busy)return;dnsStarted.current='';reserveStarted.current='';J(j=>({...j,phase:'reserve',message:'Повторная проверка привязки и DNS.'}));};
 useEffect(()=>{if(!connected||!quickJob||quickJob.phase!=='waiting')return;let stop=false,timer;const j=quickJob;async function tick(){try{const check=await api.rpc('deploy.preflight',j.f);if(stop)return;if(check.ready){J(x=>x&&x.id===j.id&&x.phase==='waiting'?{...x,phase:'ssh',message:'VPS и DNS готовы. Продолжаем через SSH.'}:x);stop=true;return;}J(x=>x&&x.id===j.id&&x.phase==='waiting'?{...x,message:check.message}:x);}catch(e){if(!stop)J(x=>x&&x.id===j.id&&x.phase==='waiting'?{...x,message:friendly(e)}:x);}finally{if(!stop)timer=setTimeout(tick,5000);}}tick();return()=>{stop=true;clearTimeout(timer)}},[connected,quickJob?.id,quickJob?.phase]);
 useEffect(()=>{if(!connected||quickJob?.phase!=='ssh'||busy||wizBusy||wizardLock.current||wizard)return;const key=String(quickJob.id)+':'+quickJob.f.domain;if(quickStarted.current===key)return;quickStarted.current=key;const f=quickJob.f;H({...f,serverId:'',requireDual:''});targetRef.current=targetKey(f);runSSH('deploy',f);},[connected,quickJob?.id,quickJob?.phase,busy,wizBusy,wizard]);
 const resumeQuick=()=>{if(!['reserve','ssh'].includes(quickJob?.phase)||busy||wizBusy||wizard)return;const f=quickJob.f;H({...f,serverId:'',requireDual:''});targetRef.current=targetKey(f);runSSH(quickJob.phase==='reserve'?'deploy.reserve':'deploy',f);};
 const cancelQuick=()=>{if(busy||wizBusy||wizardLock.current||quickLock.current)return;if(!confirm('Остановить ожидание? VPS и закреплённое имя сохранятся. Новый запуск на том же VPS продолжит с этим именем.'))return;closeWizard();J(null);};
 const authScreen=<div className="auth-wrap"><div className="auth-intro"><DesktopUpdate/><AppearanceControls/><div className="eyebrow">MYSTICEGO / CONTROL PLANE</div><div className="auth-logo">◈</div><h1>Твоя инфраструктура.<br/>Под твоим контролем.</h1><p>Подключи GitHub и Timeweb Cloud для удалённого управления. Локальный центр доступен без облачной авторизации.</p><button className="subtle" onClick={()=>T('local')}>Открыть локальный центр</button><div className="auth-progress"><span className={gh.data?.connected?'filled':''}/><span className={tw.data?.connected?'filled':''}/><small>{Number(!!gh.data?.connected)+Number(!!tw.data?.connected)} / 2 сервиса</small></div></div><div className="auth-cards"><section><div className="sectiontop"><div className="provider github">GH</div><span className={'pill '+(gh.data?.connected?'green':'')}>{status(gh)}</span></div><h2>GitHub</h2><p>{gh.data?.connected?`@${github.login??'—'} · ${repo?.nameWithOwner??'ZeroFantom/MysticEgo'}`:'Вход через официальный GitHub CLI и браузер.'}</p>{gh.error&&<p className="warning">{gh.error}</p>}{gh.data?.warning&&<p className="warning">{gh.data.warning}</p>}{gh.data?.connected?button('Отключить CloudDesk',()=>updateAuth('github.disconnect')):button('Войти через GitHub CLI',login,'primary',authChanging)}</section><section><div className="sectiontop"><div className="provider timeweb">TW</div><span className={'pill '+(tw.data?.connected?'green':'')}>{status(tw)}</span></div><h2>Timeweb Cloud</h2>{tw.data?.connected?<p>{account.login??'Аккаунт подключён'} · {fmt(finance.balance)} {finance.currency??''}</p>:<><label>API-токен<input type="password" autoComplete="off" value={token} placeholder="Вставь токен Timeweb" onChange={e=>K(e.target.value)}/></label><label className="check"><input type="checkbox" checked={remember} onChange={e=>R(e.target.checked)}/>Запомнить в системном хранилище</label></>}{tw.error&&<p className="warning">{tw.error}</p>}{tw.data?.connected?button('Отключить',()=>updateAuth('timeweb.disconnect')):<div className="actions">{button('Подключить',()=>{const value=token;K('');updateAuth('timeweb.connect',{token:value,remember});},'primary',!token.trim()||authChanging)}{button('Получить токен в браузере',()=>api.portal())}</div>}</section>{operationError&&<p className="warning">{operationError}</p>}{authLoading&&<p className="muted">Проверяем сессии…</p>}</div></div>;
 if(tab==='local')return <div className="layout desk-local-layout"><aside><div className="brand"><span className="mark">◈</span><div><b>MYSTICEGO</b><small>CLOUDDESK</small></div></div><div className="nav-label">РАБОЧЕЕ ПРОСТРАНСТВО</div><button className="nav active" aria-current="page"><span>◈</span>Локальный центр</button><button className="nav" onClick={()=>T('home')}><span>⟷</span>Облачная инфраструктура</button><div className="bottom"><AppearanceControls/><div className="version">WINDOWS / LINUX</div></div></aside><main><header><div><div className="eyebrow">LOCAL CONTROL PLANE</div><h1>Локальный центр</h1></div><button onClick={()=>T('home')}>Облачное управление</button></header><DesktopUpdate/>{quickJob&&<div className="notice">Сохранённое облачное развёртывание продолжает обслуживаться при наличии подключения. <button onClick={()=>T('monitor')}>Открыть</button></div>}<LocalCenter/></main></div>;
 if(!connected)return authScreen;
 return <div className="layout"><aside><div className="brand"><span className="mark">◈</span><div><b>MYSTICEGO</b><small>CLOUDDESK / 0.5.0</small></div></div><div className="nav-label">РАБОЧЕЕ ПРОСТРАНСТВО</div><button ref={navigationToggle} className="desk-nav-toggle" type="button" aria-controls="desk-navigation desk-preferences" aria-expanded={navigationOpen} onClick={()=>setNavigationOpen(open=>!open)}>Разделы CloudDesk <span aria-hidden="true">{navigationOpen?'−':'+'}</span></button>
 <nav className="desk-navigation" id="desk-navigation" data-open={navigationOpen} aria-label="Разделы CloudDesk" onKeyDown={event=>{if(event.key==='Escape'&&navigationOpen)closeNavigation();}}>
   {Object.entries(names).map(([id,label])=><button key={id} data-interface-id={id} aria-current={tab===id?'page':undefined} className={'nav '+(tab===id?'active':'')} onClick={()=>{T(id);closeNavigation();}}><span aria-hidden="true">{icons[id]}</span>{label}</button>)}
 </nav><div className="bottom" id="desk-preferences"><AppearanceControls/><div className="nav-label">ПОДКЛЮЧЕНИЯ</div><div className="sideaccount"><i className={gh.error||gh.data?.online===false||gh.data?.repoReady===false?'dot bad':'dot'}/><span>GitHub<small>@{github.login??'—'}</small></span></div><div className="sideaccount"><i className={tw.error?'dot bad':'dot'}/><span>Timeweb<small>{account.login??'Подключён'}</small></span></div><div className="version">LOCAL CONTROL PLANE<br/>Windows / Linux · v0.5.0</div></div></aside><main><header><div><div className="eyebrow">INFRASTRUCTURE / MYSTICEGO</div><h1>{names[tab]}</h1></div><div className="header-right"><span className={'pill '+(bothHealthy?'green':'')}>{bothHealthy?'● LIVE':'● DEGRADED'}</span><button className="subtle" onClick={()=>api.orchestraPanel().catch(e=>setNotice({message:friendly(e)}))}>Orchestra в браузере</button><button className="subtle" onClick={()=>api.accountSecurity().catch(e=>setNotice({message:friendly(e)}))}>Безопасность аккаунта в браузере</button><IdentityOperationsHandoff/><span className="clock">{stamp(now)}</span></div></header><DesktopUpdate/><span hidden data-mcp-ssh-status={currentSSH?.state??''}/>{(!gh.data?.repoReady||gh.data?.online===false)&&<div className="warning notice">GitHub: {gh.data?.warning||'Ожидаем подтверждения репозитория.'} Мониторинг продолжается; создание и развёртывание приостановлены.{gh.data?.verifiedAt?` Последняя успешная проверка: ${stamp(gh.data.verifiedAt)}.`:''}</div>}{busy&&<div className="notice">Выполняется: {busy} · автоматическая синхронизация продолжается</div>}{operationError&&<div className="warning notice">{operationError}</div>}
 {notice&&<div className="cloud-toast" role="status"><span>{notice.message}</span><button className="subtle" aria-label="Закрыть уведомление" onClick={()=>setNotice(null)}>×</button></div>}
 {deployment&&<section className="deployment-progress" aria-label="Ход развёртывания">
   <div className="sectiontop"><h2>Ход развёртывания</h2><span className={'pill '+(deployment.status==='done'?'green':'')}>{deployment.status==='running'?'Выполняется':deployment.status==='queued'?'Ожидает установки':deployment.status==='maintenance-pending'?'Установлено · нужен ремонт':deployment.status==='maintenance-scheduled'?'Установлено · фоновые проверки':deployment.status==='maintenance-unknown'?'Установлено · ожидается отчёт':deployment.status==='done'?'Завершено':'Ошибка'}</span></div>
   <p>{deployment.domain} · <code>{deployment.host}</code></p>
   <p role="status"><b>{deployment.steps.at(-1).message}</b>{deployment.status==='running'&&<> · {Math.max(0,Math.floor((now-deployment.steps.at(-1).at)/1000))} с на этапе</>}</p>
   {selectedTarget && tab==='deploy' && deployment.resetNode===installedTarget.node &&
     <p role="status"><b>Текущее состояние служб</b><br/>{maintenancePlan?.reason??(reportTarget?'Получаем отчёт нового узла…':'Ожидаем подключения developer к новому узлу в разделе «Инфраструктура».')}</p>}
   <details open><summary>Журнал этапов</summary><ol>{deployment.steps.map(({at,message},i)=><li key={i}><time>{stamp(at)}</time> · {message}</li>)}</ol></details>
   {deployment.error&&<pre className="warning">{deployment.error}</pre>}
   {deployment.status!=='running'&&button('Скрыть журнал',()=>setDeployment(null),'subtle')}
 </section>}
 <div className="page-enter" key={tab}>
 {(['home','servers'].includes(tab)||tab==='monitor'&&ipStatus.warning)&&
   <div role="status" className={ipStatus.warning?'notice warning':'notice'}>{ipStatus.message}</div>}
 {['monitor','servers'].includes(tab)&&blocked.length>0&&<div className="notice warning">Исключены после отказа Timeweb: {blocked.join(', ')}. Локации, конфигурации (локация:ID) или отсутствующие тарифы (preset:ID) исключены на 15 минут. Новые заказы требуют подтверждения.</div>}
 {tab==='home'&&<><div className="stats"><section className="balance"><div className="sectiontop"><small>БАЛАНС TIMEWEB</small>{live(tw,40)}</div><strong>{fmt(finance.balance)} <em>{finance.currency??''}</em></strong><div className="statfoot">{finance.total_balance!=null?`Общий баланс: ${fmt(finance.total_balance)} ${finance.currency??''}`:'Баланс из API'}</div></section><section><small>ТЕКУЩИЕ СПИСАНИЯ</small><strong>{fmt(finance.hourly_fee??finance.hourly_cost,4)} <em>{finance.currency??''}/ч</em></strong><div className="statfoot">{finance.hours_left!=null?`Осталось ≈ ${fmt(finance.hours_left,1)} ч по данным Timeweb`:'По данным аккаунта'}</div></section><section><small>ОБЛАЧНЫЕ СЕРВЕРЫ</small><strong>{servers.at?items.length:'—'}</strong><div className="statfoot">{live(servers,20)}</div></section></div><div className="section-grid"><section><div className="sectiontop"><div className="provider github">GH</div>{live(gh,40)}</div><h2>{github.name||github.login||'GitHub'}</h2><p>@{github.login??'—'} · ID {github.id??'—'}</p><dl><dt>Репозиторий</dt><dd>{repo?.nameWithOwner??'Недоступен'}</dd><dt>Доступ</dt><dd>{repo?.visibility??'—'}</dd><dt>Основная ветка</dt><dd>{repo?.defaultBranchRef?.name??'—'}</dd><dt>Публичные репозитории</dt><dd>{github.public_repos??'—'}</dd><dt>Подписчики</dt><dd>{github.followers??'—'}</dd></dl>{gh.data.warning&&<p className="warning">{gh.data.warning}</p>}{button('Отключить GitHub',()=>updateAuth('github.disconnect'),'subtle')}</section><section><div className="sectiontop"><div className="provider timeweb">TW</div>{live(tw,40)}</div><h2>{account.login??'Timeweb Cloud'}</h2><p>Управление аккаунтом и биллингом</p><dl><dt>Статус аккаунта</dt><dd>{account.is_blocked===true||account.is_permanent_blocked===true?'Заблокирован':account.is_blocked===false?'Активен':'—'}</dd><dt>Валюта</dt><dd>{finance.currency??'—'}</dd><dt>Расход в месяц</dt><dd>{fmt(finance.monthly_fee)} {finance.currency??''}</dd></dl>{tw.data.warning&&<p className="warning">{tw.data.warning}</p>}{button('Отключить Timeweb',()=>updateAuth('timeweb.disconnect'),'subtle')}</section></div><section><div className="sectiontop"><h2>Топология MysticEgo</h2><span className="pill">R3</span></div><p>{monitor.registry.authenticated&&now-monitor.registry.at<30000?`Зарегистрировано узлов: ${monitor.nodes.length}`:"Для просмотра реальных связей подключись к Orchestra в разделе «Инфраструктура»."}</p>{button('Карта инфраструктуры',()=>T('monitor'),'primary')}</section></>}
 {tab==='dns'&&<DnsCleanup domains={domains} busy={!!busy||!!quickJob||wizBusy} now={now}/>}
 {tab==='monitor'&&<>{createUnknown&&<div className="warning notice">Предыдущий заказ не подтверждён. Проверь список VPS в разделе «Облачные серверы», прежде чем разрешить новый заказ. {button('Разрешить новый заказ',()=>{if(confirm('Ты проверил список VPS и убедился, что повторный заказ не создаст дубликат?'))U(false)})}</div>}<Provision dnsSuggestion={dnsSuggestion} chooseKeep={v=>{PD(v);DS(x=>({...x,at:0}))}} reconcileDns={reconcileDns} domains={domains} setDns={setDns} managedDnsOk={managedDnsOk} retryDns={retryDns} servers={availableCloud.map(s=>({id:s.id,name:s.name,ip:serverIp(s),status:s.status}))} form={form} set={(k,v)=>k==='network'?H(f=>({...f,network:v,plan:'',zone:'',os:''})):set(k,v)} changeRole={changeRole} monitor={monitor} now={now} plan={quickPlan} planDescription={quickPlan?`${quickPlan.zone} · ${planText(quickPlan)} · ${hourLabel(quickPlan)} · ${stockText(quickPlan)}`:''} systems={systems} catalogFresh={catalogFresh} canCreate={quickCanCreate} busy={busy} wizardBusy={wizBusy||!!wizard} connected={bothHealthy} mode={quickMode} setMode={QM} job={quickJob} start={startQuick} resume={resumeQuick} cancel={cancelQuick} chooseScript={async()=>{const p=await api.script();if(p)set('script',p)}} chooseIp={chooseQuickIp} serverFresh={serverFresh}/><Infrastructure monitor={monitor} now={now} servers={availableCloud.map(s=>({id:s.id,name:s.name,ip:serverIp(s)}))} onSSH={n=>{const f={...form,host:n.sshHost,user:n.sshUser,port:String(n.sshPort)};beginSSH(f)}}/></>}
 {tab==='servers'&&<><section><div className="sectiontop"><h2>Инфраструктура <small>({items.length})</small></h2>{live(servers,20)}</div>{servers.error&&<p className="warning">{servers.error} · показываются последние полученные данные.</p>}{!items.length&&<div className="empty">{servers.at?'Серверы не найдены':'Получаем список серверов…'}</div>}<div className="serverlist">{items.map(s=><div className="server" key={s.id}><div className="servericon">▤</div><div className="serverinfo"><b>{s.name}</b><small>#{s.id} · {s.availability_zone??s.location??''}</small><small>IPv4: {serverIp(s)||'не назначен'} · IPv6: {serverIp6(s)||'не назначен'}</small></div><span className={'pill '+(serverIp(s)&&serverIp6(s)?'green':'')}>{serverIp(s)&&serverIp6(s)?'Dual-stack':serverIp(s)?'IPv4':'Нет IPv4'}</span><span className="pill">{s.status??'—'}</span><button disabled={!serverIp(s)} onClick={()=>go(s,'ssh')}>SSH</button><button disabled={!!quickJob||!serverIp(s)} onClick={()=>{chooseQuickIp(serverIp(s));QM('existing');T('monitor')}}>Deploy</button></div>)}</div></section><section><div className="sectiontop"><h2>Новый VPS</h2>{live(catalog,75)}</div><div className="notice"><b>Почасовая оплата</b> · Ubuntu 24.04 LTS · SSH-ключ создаётся автоматически · Обычный заказ, наличие проверяет Timeweb</div><div className="network-policy"><span>✓ Публичный IPv4 <small>оплачивается отдельно</small></span><span>{form.network==='dual'?'✓':'—'} Публичный IPv6 <small>{form.network==='dual'?'по условиям Timeweb':'не заказывается'}</small></span><span>— Бэкапы <small>не заказываются</small></span></div>{catalog.error&&<p className="warning">{catalog.error}</p>}{catalog.data&&!plans.length&&<div className="empty"><b>Нет подходящих тарифов</b><p>Получено {catalog.data.totalPresets} конфигураций, но после фильтрации нет подходящих тарифов {form.network==='dual'?'в зоне с IPv6':'для IPv4'}. Каталог проверяется автоматически.</p><details><summary>Поля ответа API (диагностика)</summary><pre>{catalog.data.sampleFields?.join(', ')}</pre><p>Исключено при сверке локаций: {catalog.data.locationFiltered??0}</p><pre>{(catalog.data.locations??[]).map(l=>`${l.location}: ${l.zones.join(', ')}`).join('\n')}</pre></details></div>}<div className="fields"><label>Публичная сеть<select value={form.network} onChange={e=>H(f=>({...f,network:e.target.value,plan:'',zone:'',os:''}))}><option value="ipv4">IPv4 (по умолчанию)</option><option value="dual">IPv4 + IPv6</option></select></label>{role}{field('name','Имя сервера')}<label>Локация<select value={form.zone} onChange={e=>{const zone=e.target.value;const p=plans.filter(x=>x.zone===zone).sort(rank)[0];H(f=>({...f,zone,plan:p?planKey(p):''}));}}><option value="">Выбрать локацию</option>{zones.map(z=><option key={z}>{z}</option>)}</select></label><label>Операционная система<select value={form.os} onChange={e=>set('os',e.target.value)}><option value="">Ubuntu 24.04</option>{systems.map(s=><option key={s.id} value={s.id}>{s.name} {s.version}</option>)}</select></label></div><div className="plan-grid">{regionPlans.map(p=><button key={planKey(p)} className={'plan '+(planKey(p)===form.plan?'chosen':'')} onClick={()=>set('plan',planKey(p))}><span className="plan-title">{p.cpu} vCPU <span>{planKey(p)===form.plan?'●':'○'}</span></span><span>{gb(p.ram)} RAM · {gb(p.disk)} {p.disk_type||''}</span><strong>{hourLabel(p)}</strong><small>{stockText(p)}</small><small>{p.hourly!=null?'Почасовая ставка API':`${fmt(p.price)} ₽/мес · оценка ÷ 730 ч`}</small></button>)}</div>{createUnknown&&<p className="warning">Создание завершилось ошибкой или неопределённым результатом. Проверь список серверов; повторный заказ заблокирован до явного подтверждения. {button('Разрешить новый заказ',()=>{if(confirm('Ты проверил список серверов и уверен, что новый заказ не создаст дубликат?'))U(false);})}</p>}<div className="sectiontop createbar"><div><b>{selected?planText(selected):'Выбери тариф из каталога'}</b><small>Стоимость тарифа не включает платный IPv4. Наличие проверяет Timeweb при создании. Платная операция требует подтверждения.</small></div>{button('Создать VPS',create,'primary',!canCreate)}</div></section></>}
 {tab==='ssh'&&<section><div className="sectiontop"><h2>Целевой сервер</h2>{live(servers,20)}</div><label>Выбрать из Timeweb<select value={items.some(s=>serverIp(s)===form.host)?form.host:''} onChange={e=>{const s=items.find(s=>serverIp(s)===e.target.value);if(s)go(s,tab);else set('host','');}}><option value="">Вручную / внешний сервер</option>{items.filter(s=>serverIp(s)).map(s=><option key={s.id} value={serverIp(s)}>{s.name} · {serverIp(s)}</option>)}</select></label><div className="fields">{field('host','IP или DNS')}{field('port','SSH-порт')}{field('user','Пользователь')}</div><div className="ssh-status"><span className={'pill '+(currentSSH?.state==='ready'?'green':'')}>{currentSSH?sshLabels[currentSSH.state]??'Проверка':'Ожидание проверки'}</span><small>{currentSSH?.message??'Выбери сервер для автоматической проверки.'}{currentSSH?.at?` · ${stamp(currentSSH.at)}`:''}</small></div><div className="actions">{button('Подключить SSH',()=>beginSSH(form),'primary',!validTarget(form)||wizBusy)}{button('Открыть терминал',()=>runSSH('ssh.terminal',form),'',!validTarget(form)||wizBusy)}</div></section>}
 {tab==='studio'&&<StudioPairing api={api}/>}
 {tab==='lab'&&<LabPresets api={api} connected={connected} busy={!!busy||wizBusy||!!quickJob}/>}
 {tab==='ssh'&&<RemoteScripts target={sshArgs(form)} ready={validTarget(form)&&currentSSH?.state==='ready'} busy={!!busy||wizBusy||!!wizard||!!quickJob}/>}
 {tab==='ssh'&&<section><h2>Удалённая команда</h2>{field('command','Shell command')}{button('Выполнить',()=>runSSH('ssh.command',form),'primary',!validTarget(form)||wizBusy)}<p>Результат команды будет в журнале после завершения.</p></section>}
 {tab==='deploy'&&<section><div className="sectiontop"><h2>Обновить существующий узел</h2>{live(servers,20)}</div>
   <label>Сервер Timeweb<select value={items.some(s=>serverIp(s)===form.host)?form.host:''} onChange={e=>{
     const host=e.target.value;setInstalledTarget(null);H(f=>({...f,host,user:'root',port:'22',serverId:''}));
   }}><option value="">Выбери VPS</option>{items.filter(s=>serverIp(s)).map(s=><option key={s.id} value={serverIp(s)}>{s.name} · {serverIp(s)}</option>)}</select></label>
   <h3>Orchestra</h3>
   <p>Восстановление службы обслуживания работает отдельно от обновления приложения, через доверенный SSH, без переустановки базы и без команд в терминале.</p>
   <div className="actions">
   {button('Определить установленную Orchestra',()=>{setInstalledTarget(null);runSSH('deploy.inspectOrchestra',{...form,user:'root',serverId:cloudId(form)});},'',!cloudId(form)||wizBusy)}
   {installedTarget?.host===form.host&&String(installedTarget.serverId)===String(cloudId(form))&&<>
     <code>{installedTarget.domain}</code>
     <p>Установлена: {installedTarget.current||'не определена'} · {maintenancePlan?.update?.phase||installedTarget.updatePhase||'нет сведений'}{installedTarget.candidateTag?` · Доступна ${installedTarget.candidateTag}`:''}</p>
     <p role="status">{maintenancePlan?.reason??(reportTarget?'Проверяем состояние служб…':'Для отчёта подключите выбранную Orchestra в разделе «Инфраструктура».')}</p>
     {button('Обновить / восстановить',()=>{
       const action=maintenancePlan?.action,candidate=maintenancePlan?.update?.candidate;
       if(!['update','repair','legacy-repair','unavailable'].includes(action)||!confirm(action==='update'?'Установить '+candidate?.tag+'?':'Восстановить обслуживание? Данные сохранятся.'))return;
       runSSH('deploy.executeMaintenance',{...form,user:'root',domain:installedTarget.domain,node:installedTarget.node,serverId:installedTarget.serverId,planAction:action,candidateTag:candidate?.tag??'',candidateDigest:candidate?.digest??'',confirm:'MAINTENANCE_PLAN'});
     },'primary',wizBusy||!!busy||!['update','repair','legacy-repair','unavailable'].includes(maintenancePlan?.action))}
     {installedTarget.serviceState==='missing'&&maintenancePlan?.action!=='busy'&&maintenancePlan?.action!=='healthy'&&button('Восстановить службы через SSH',()=>{
       if(!confirm('Восстановить локальные службы из установленного доверенного релиза? Приложение и данные не заменяются.'))return;
       runSSH('deploy.recoverMaintenance',{...form,user:'root',domain:installedTarget.domain,node:installedTarget.node,serverId:installedTarget.serverId,confirm:'RECOVER_MAINTENANCE'});
     },'subtle',wizBusy||!!busy)}
     <div className="factory-reset-box">
       <h4>Полная переустановка · удаление данных</h4>
       <p>Только для стандартной локальной SQLite Orchestra. Удаляются аккаунты, базы, история, конфигурация, локальные модели и предыдущие версии. Другие VPS, DNS и SSH не затрагиваются.</p>
       {button('Проверить возможность полного сброса',()=>{setResetPreview(null);setResetPhrase('');runSSH('deploy.resetPreview',{...form,user:'root',domain:installedTarget.domain,node:installedTarget.node,serverId:installedTarget.serverId},setResetPreview)},'subtle',wizBusy||maintenancePlan?.action==='busy')}
       {resetPreview?.node===installedTarget.node&&resetPreview?.host===form.host&&<div className="factory-reset-confirm">
         <strong>Будет установлена версия {resetPreview.tag}</strong>
         <p>Для необратимого удаления введи <code>DELETE {resetPreview.domain}</code>. Предварительно сделай отдельную резервную копию, если данные могут понадобиться.</p>
         <label>Подтверждение<input value={resetPhrase} onChange={e=>setResetPhrase(e.target.value)} autoComplete="off" spellCheck={false}/></label>
         {button('Удалить всё и установить заново',()=>{const preview=resetPreview;setResetPreview(null);setResetPhrase('');runSSH('deploy.factoryReset',{...form,user:'root',domain:preview.domain,node:preview.node,serverId:preview.serverId,nonce:preview.nonce,releaseTag:preview.tag,confirmation:resetPhrase,confirm:'RESET_ORCHESTRA'},trackReset)},'factory-reset-danger',wizBusy||maintenancePlan?.action==='busy'||resetPhrase!=='DELETE '+resetPreview.domain)}
         {button('Отмена',()=>{setResetPreview(null);setResetPhrase('')},'subtle')}
       </div>}
     </div>
     {maintenancePlan?.automaticAvailable&&<p>Автоматическое обновление Orchestra: {maintenancePlan.automaticEnabled?'включено':'ожидается переход на обязательную политику'}</p>}

   </>}
   </div>
   <h3>Global</h3>
   {monitor.nodes.filter(n=>n.role==='Global').map(n=><div className="actions" key={n.id}>
     <span>{n.name}</span>
     {button('Обновить Global',()=>{
       if(confirm('Обновить '+n.name+' на '+form.host+'?'))void run('deploy.reuploadGlobal',{...form,serverId:cloudId(form),origin:monitor.origin,nodeId:n.id,confirm:'REUPLOAD_GLOBAL'});
     },'',!cloudId(form)||!monitor.registry.authenticated||wizBusy)}
   </div>)}
   {!monitor.nodes.some(n=>n.role==='Global')&&<p>Подключи Orchestra, чтобы выбрать зарегистрированный Global.</p>}
   <div className="actions">{button('Открыть журнал',()=>T('journal'),'subtle')}{button('Развернуть новый узел',()=>{QM('existing');T('monitor')},'subtle')}</div>
 </section>}
 {tab==='deploy'&&installedTarget?.host===form.host&&String(installedTarget.serverId)===String(cloudId(form))&&<MaintenanceReports plan={maintenancePlan} format={maintenanceFormat} onFormat={setMaintenanceFormat} exporting={maintenanceExport} error={maintenanceError} onReport={serviceReport}/>}
 {tab==='deploy'&&<InfrastructureSetup servers={availableCloud.map(s=>({id:s.id,name:s.name,ip:serverIp(s)}))}
    validTarget={validTarget} runSSH={runSSH} busy={!!busy||wizBusy||!!wizard}/>}
 {(tab==='journal'||tab==='ssh')&&<section><div className="sectiontop"><h2>Журнал операций</h2>{button('Очистить журнал',()=>L([]),'subtle')}</div>{!log.length&&<div className="empty">Ожидание операций</div>}{log.map((entry,i)=><details key={i} className={'entry '+entry.level} open={i===0}><summary>{stamp(entry.at)} · {entry.action} · {entry.level==='ok'?'Готово':entry.level==='error'?'Ошибка':'Выполняется'}</summary><pre>{entry.message}</pre></details>)}</section>}
 </div></main>{wizardView}</div>;
}

function WindowBar({controls}){
  const [maximized,setMaximized]=useState(false);
  useEffect(()=>{
    let pending=true;
    const unsubscribe=controls.onChange(value=>{pending=false;setMaximized(value)});
    controls.isMaximized().then(value=>{if(pending)setMaximized(value)});
    return ()=>{pending=false;unsubscribe()};
  },[controls]);
  const restore=maximized?'Восстановить':'Развернуть';
  return <div className="desk-window-bar">
    <div className="desk-window-title" onDoubleClick={()=>controls.toggleMaximize()}>
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 1 19 10 10 19 1 10Z" fill="none" stroke="currentColor" strokeWidth="1.5"/><path d="M10 5 15 10 10 15 5 10Z" fill="currentColor"/></svg>
      <span>MysticEgo CloudDesk</span>
    </div>
    <button className="desk-window-mcp" type="button" aria-haspopup="menu" aria-label="Меню MCP" title="Управление интерфейсом через MCP" onClick={()=>controls.menu()}>MCP</button>
    <div className="desk-window-actions" role="group" aria-label="Управление окном">
      <button type="button" aria-label="Свернуть" title="Свернуть" onClick={()=>controls.minimize()}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8.5h12"/></svg>
      </button>
      <button type="button" aria-label={restore} title={restore} onClick={()=>controls.toggleMaximize()}>
        <svg viewBox="0 0 16 16" aria-hidden="true">{maximized?
          <path d="M5.5 5.5v-3h8v8h-3 M2.5 5.5h8v8h-8Z"/>:<rect x="2.5" y="2.5" width="11" height="11" rx="1"/>}</svg>
      </button>
      <button type="button" aria-label="Закрыть" title="Закрыть" onClick={()=>controls.close()}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 3 10 10M13 3 3 13"/></svg>
      </button>
    </div>
  </div>;
}

createRoot(document.getElementById('root')).render(<>
  {window.deskWindow&&<WindowBar controls={window.deskWindow}/>}
  <App/>
</>);
