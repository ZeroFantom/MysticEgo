import {Capacity} from '../pages/Capacity';
import {OrchestraFunding} from '../pages/OrchestraFunding';
import {InfrastructureBilling} from '../pages/InfrastructureBilling';
import {StudioRegistry} from '../pages/StudioRegistry';
import {DeviceActions} from './DeviceActions';
import {AuditPhoneCards} from './AuditPhoneCards';
import {browserKind} from './browserPolicy';
import {androidNoticeHost,messageNotices} from './auditMessageNotices';
import './mobile-immersive.css';
import {InterfaceControl} from './InterfaceControl';
import './panel-surface.css';
import {useAccountPresentation,useLocale,useRestoreLanguage} from './presentation';
import './typography.css';
import './cinematic.css';
import {SharePage} from '../pages/SharePage';
import {ServerUpdateProvider,useServerUpdate} from './serverUpdate';
import {BrowserPreferences,PrivacyLink} from './BrowserPreferences';
import {ReleaseHighlights} from './ReleaseHighlights';
import {CloudDeskDownloads,PublicDesktopDownloads} from '../pages/DesktopDownloads';
import {NoticeBell,NotificationProvider,useNotice} from './notifications';
import {MaintenanceNotices} from '../pages/MaintenanceStatus';
import {RuntimeTests} from '../pages/RuntimeTests';
import {ControlGraphs} from '../pages/ControlGraphs';
import {InfrastructureWorkspace,type InfrastructureSection} from '../pages/InfrastructureWorkspace';
import './workspace-rail.css';
import './navigation-groups.css';
import './workspace-polish.css';
import './motion.css';
import {ErrorBanner} from '../components/primitives';
import {accountScope,useBrowserSession} from './browserSession';
import {ReleaseStatus,ProjectBranches} from '../pages/ProjectConsole';
import {useEffect,useId,useLayoutEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {BrowserRouter,Link,NavLink,Navigate,Route,Routes,useLocation} from 'react-router-dom';
import {
  Activity,Bell,BookOpen,Boxes,ChevronDown,ChevronRight,Clapperboard,Cloud,Cog,
  HardDrive,House,LayoutDashboard,LogOut,Menu,Network,Rocket,ShieldCheck,Sparkles,UsersRound,
  UserRound,Clock3,Bot,ServerCog,X,Building2,Container,BrainCircuit,Database,Radio
} from 'lucide-react';
import {NodeApi,type NodeMode} from '@mysticego/sdk';
import {CTX,useApp,useRemote,type PersonalAccount} from './context';
import {ProfilePage,ProfileAvatar} from '../pages/Profile';
import {Collective} from '../pages/Collective';
import {CreatorHub} from '../pages/CreatorHub';
import {ParallelDimensions} from '../pages/ParallelDimensions';
import {Nearby,NearbyNotice,RiftWifiReceiver} from '../pages/Nearby';
import {PlayerCard} from '../pages/PlayerCard';
import {PlayerPrivacyPage,PlayerPrivacyNotice} from '../pages/PlayerPrivacy';
import {AuditCalls} from '../pages/AuditCalls';
import {AuditCallNotice} from './AuditCallNotice';
import {StreamDirectory} from '../pages/StreamDirectory';
import {GlobalSites} from '../pages/GlobalSites';
import {NetworkPage,OrchestraOverview} from '../pages/Network';
import {Deployment,OrganizationRequests} from '../pages/Deployment';
import {Overview} from '../pages/Overview';
import {AgentList,AgentDetails} from '../pages/Agents';
import {Audit} from '../pages/Audit';
import {AuditHome} from '../pages/AuditHome';
import {AgentSystem} from '../pages/AgentSystem';
import {AccountSecurity} from '../pages/AccountSecurity';
import {Settings,initPalette,ThemeToggle,applyAccountAppearance} from '../pages/Settings';
import {SignIn} from '../pages/SignIn';
import {MobileWorkplace} from '../pages/MobileWorkplace';
import {AgentDesktopEntry,PanelDirectory} from '../pages/PanelDirectory';
import {Identities} from '../pages/Identities';
import {Users} from '../pages/Users';
import {Diagnostics} from '../pages/Diagnostics';
import {CommandCenter} from '../pages/CommandCenter';
import {DevelopmentWorkspace} from '../pages/DevelopmentWorkspace';
import {DevelopmentTeam} from '../pages/DevelopmentTeam';
import {AgentUpdates} from '../pages/AgentUpdates';
import {AssistantPage} from '../pages/Assistant';
import {AutomationPage} from '../pages/Automation';
import {SoftwarePage} from '../pages/Software';
import {NotificationsPage} from '../pages/Notifications';
import {GuestPortal} from '../pages/GuestPortal';
import {AvatarStudio} from '../pages/AvatarStudio';
import {WebCompanion} from '../avatar/WebCompanion';
import {MobileCompanion} from '../avatar/MobileCompanion';
import {AssistantCompanion} from '../avatar/AssistantCompanion';
import {AuditSystem} from '../pages/AuditSystem';
import {Faq} from '../pages/Faq';
import {PublicProject} from '../pages/PublicProject';
import {DeveloperPage, LicenseLink, StudioPage} from '../pages/Studio';
import {LicensePage} from '../pages/LicensePage';

declare global {interface Window {__MYSTIC_CONFIG__?:{apiUrl?:string;authUrl?:string}}}
const modes={
  orchestra:{name:'Оркестр',subtitle:'Управление экосистемой',icon:ShieldCheck},
  global:{name:'Global',subtitle:'Управление организацией',icon:Cloud},
  local:{name:'Local',subtitle:'Управление площадкой',icon:ServerCog},
  agent:{name:'Agent',subtitle:'Рабочая станция',icon:HardDrive},
  audit:{name:'Audit',subtitle:'Личное пространство',icon:House}
};
type Navigation={to:string;label:string;icon:typeof Bell};
type Section={name:string;items:Navigation[]};

function navigation(mode:NodeMode,portal:boolean):Section[]{
  const device=mode==='agent'||mode==='audit'&&!portal;
  const manager=['orchestra','global','local'].includes(mode);
  return [
    {name:'Рабочая область',items:[
      {to:'/',label:mode==='audit'?'Главная':'Обзор',icon:LayoutDashboard},
      ...(manager?[{to:'/nodes',label:'Бизнес-граф',icon:Network}]:[]),
      ...(manager||device?[
        {to:'/commands',label:'Быстрые команды',icon:Sparkles},
        {to:'/automation',label:'Автоматизация',icon:Clapperboard}
      ]:[]),
      ...(manager?[{to:'/setup',label:mode==='local'?'Комплект Agent':'Развёртывание',icon:Rocket}]:[]),
      ...(['local','global'].includes(mode)?[{to:'/updates',label:'Обновления Agent',icon:Rocket}]:[]),
      ...(mode==='audit'?[{to:'/organizations',label:'Организации',icon:Building2}]:[]),
      ...(['audit','orchestra'].includes(mode)?[{to:'/development-team',label:'Команда разработки',icon:UsersRound}]:[])
    ]},
    {name:'Личное пространство',items:[
      {to:'/collective',label:'Коллектив',icon:UsersRound},
      ...(mode==='audit'?[{to:'/dimensions',label:'Параллельные измерения',icon:UsersRound},{to:'/nearby',label:'Пространственный разлом',icon:UsersRound}]:[]),
      ...(mode==='audit'?[{to:'/calls',label:'Звонки',icon:UsersRound},{to:'/streams',label:'Трансляции',icon:Radio},{to:'/creator-hub',label:'Кабинет автора',icon:Radio}]:[]),
      ...(device?[{to:'/system',label:'Мой компьютер',icon:HardDrive}]:[]),
      ...(device||mode==='audit'?[
        {to:'/assistant',label:'Ассистент',icon:Bot},
        {to:'/avatars',label:'Аватар VRM',icon:Boxes}
      ]:mode==='global'||mode==='local'?[{to:'/assistant',label:'Ассистент',icon:Bot},...(mode==='global'?[{to:'/avatars',label:'Тема VRM',icon:Boxes}]:[])]:[])
    ]},
    {name:'Система',items:[
      ...(manager?[{to:'/audit',label:'Журнал действий',icon:Clock3},{to:'/diagnostics',label:'Диагностика',icon:Activity}]:[]),
      {to:'/faq',label:'FAQ',icon:BookOpen},
      {to:'/settings',label:'Настройки',icon:Cog}
    ]}
  ];
}

function NavigationGroups({sections,pathname,onSelect}:{sections:Section[];pathname:string;onSelect:()=>void}){
  const t=useLocale();
  const id=useId();
  const contains=(section:Section)=>section.items.some(item=>
    item.to===pathname || item.to!=='/' && pathname.startsWith(item.to+'/') || item.to==='/infrastructure/graphs/macro' && pathname==='/infrastructure/graphs/micro');
  const active=sections.find(contains)?.name;
  const [expanded,setExpanded]=useState<string|null>(()=>active??null);
  useEffect(()=>setExpanded(active??null),[pathname,active]);

  return <nav data-interface-nav className="workspace-groups" aria-label={t('Главная навигация')}>
    {sections.map((section,index)=>{
      const open=expanded===section.name;
      const panel=id+'-'+index;
      return <div className="nav-section workspace-group" key={section.name} data-current={contains(section)}>
        <button type="button" className="workspace-group-trigger" data-interface-group
          aria-expanded={open} aria-controls={panel}
          onClick={()=>setExpanded(value=>value===section.name?null:section.name)}>
          <span>{t(section.name)}</span>
        </button>
        <div id={panel} className="workspace-group-body" data-open={open} hidden={!open} inert={!open}>
          {section.items.map(item=><NavLink key={item.to} to={item.to} data-interface-path={item.to}
            aria-label={t(item.label)} title={t(item.label)} end={item.to==='/'} onClick={onSelect}
            className={({isActive})=>'nav-link '+(isActive||item.to==='/infrastructure/graphs/macro'&&pathname==='/infrastructure/graphs/micro'?'active':'')}>
            <item.icon size={17} aria-hidden="true"/><span>{t(item.label)}</span>
          </NavLink>)}
        </div>
      </div>;
    })}
  </nav>;
}

function AccountMenu({logout}:{logout:()=>void}){
  const t=useLocale();
  const {personal,session,mode,preferenceScope}=useApp();
  const {pathname}=useLocation();
  const [open,setOpen]=useState(false);
  const box=useRef<HTMLDivElement>(null);
  const menuId=useId();
  useEffect(()=>setOpen(false),[pathname]);
  useEffect(()=>{
    if(!open)return;
    const outside=(event:PointerEvent)=>{if(event.target instanceof Node&&!box.current?.contains(event.target))setOpen(false)};
    const escape=(event:KeyboardEvent)=>{if(event.key==='Escape'){setOpen(false);box.current?.querySelector('button')?.focus()}};
    document.addEventListener('pointerdown',outside);
    document.addEventListener('keydown',escape);
    return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape)};
  },[open]);
  const name=personal?.profile.displayName||personal?.game.nickname||session.username||t('Аккаунт');
  return <div className="account-menu" ref={box}>
    <button className="account-trigger" type="button" aria-label={t('Меню аккаунта')+': '+name} aria-expanded={open} aria-controls={menuId} onClick={()=>setOpen(value=>!value)}>
      <ProfileAvatar url={personal?.profile.avatarUrl} name={name}/><span>{name}</span><ChevronDown size={15}/>
    </button>
    <div id={menuId} className="account-popover motion-disclosure" data-motion-open={open} inert={!open} aria-hidden={!open}>
      <Link to="/profile" onClick={()=>setOpen(false)}><UserRound size={17}/>{t("Мой профиль")}</Link>
      <Link to="/player-privacy" onClick={()=>setOpen(false)}>Приватность профиля</Link>
      <Link to="/account-security" onClick={()=>setOpen(false)}>{t("Безопасность аккаунта")}</Link>
      {browserKind()!=='android'&&['orchestra','global','local'].includes(mode)&&
        <WebCompanion key={preferenceScope} dismissMenu={()=>setOpen(false)}/>}
      <button type="button" onClick={logout}><LogOut size={17}/>{t("Выйти")}</button>
    </div>
  </div>;
}

type Notification={id:string;text:string;read:boolean;at:string};
function NotificationsFloat(){
  const {api,mode,portal,personal}=useApp();
  const owner=personal?.game?.id;
  const monitor=useMemo(()=>mode==='audit'&&portal&&browserKind()==='android'
    ?messageNotices(owner,androidNoticeHost(api.baseUrl)):undefined,[api,mode,portal,owner]);
  const data=useRemote(()=>api.request<Notification[]>('/collective/notifications',
    {cache:'no-store',redirect:'error'}),[api],10000,true,!!monitor);
  useEffect(()=>()=>monitor?.reset(),[monitor]);
  useEffect(()=>{
    // useRemote clears the snapshot on 401/403. A temporary outage preserves it.
    if(data.value===null){if(data.error)monitor?.reset();return;}
    monitor?.snapshot(data.value,document.visibilityState==='hidden');
  },[monitor,data.value,data.error]);
  const [problem,setProblem]=useState('');
  const pending=useServerUpdate()?.pending;
  useNotice(problem?('Уведомления: '+problem):(!pending&&data.error?'Уведомления: '+data.error:''));
  async function read(id:string){
    try{await api.request('/collective/notifications/'+id+'/read',{method:'POST'});setProblem('');data.reload()}
    catch(error){setProblem(String(error))}
  }
  return <NoticeBell placement="header" server={data.value??[]} onRead={id=>void read(id)}/>;
}

function AnimatedArea({children}:{children:ReactNode}){
  const {pathname}=useLocation();
  return <div className="page-motion" key={pathname}>{children}</div>;
}

function Workspace({logout}:{logout:()=>void}){
  const t=useLocale();
  const {mode,portal,preferenceScope,api}=useApp();
  const developer=useRemote(()=>mode==='orchestra'?api.request<{owner:boolean;membership?:{status:string}}>('/managed/development-team'):Promise.resolve(null),[api,mode]);
  const cloudDownloads=mode==='orchestra'&&(developer.value?.owner||developer.value?.membership?.status==='approved');
  const {pathname}=useLocation();
  const nav=navigation(mode,portal);
  if(cloudDownloads)nav.splice(nav.length-1,0,{name:'Development',items:[
    {to:'/development-workspace',label:'Tasks & discussions',icon:UsersRound},
    {to:'/assistant',label:'Ассистент',icon:Bot}
  ]});
  const infrastructureOwner=mode==='orchestra'&&developer.value?.owner===true;
  if(infrastructureOwner)nav.splice(nav.length-1,0,{name:'Инфраструктура',items:[{to:'/infrastructure/services',label:'Сервисы',icon:Container},{to:'/infrastructure/ai',label:'AI и речь',icon:BrainCircuit},{to:'/infrastructure/database',label:'Базы данных',icon:Database},{to:'/infrastructure/metrics',label:'Мониторинг',icon:Radio},{to:'/infrastructure/graphs/macro',label:'Контрольные графы',icon:Network},{to:'/infrastructure/self-tests',label:'Автотесты',icon:Activity},{to:'/infrastructure/capacity',label:'Capacity & resilience',icon:Activity},{to:'/infrastructure/billing',label:'Timeweb · баланс',icon:Activity},{to:'/infrastructure/funding',label:'Финансы проекта',icon:Activity},{to:'/infrastructure/studios',label:'Студии и клоны',icon:Network}]});
  if(mode==='orchestra')nav[0].items.push({to:'/project-branches',label:'Ветки GitHub',icon:Network});
  if(cloudDownloads)nav[0].items.push({to:'/clouddesk-downloads',label:'Скачать CloudDesk',icon:Cloud});
  const accountTitles:Record<string,string>={'/profile':'Мой профиль','/account-security':'Безопасность аккаунта',
    '/player-privacy':'Приватность профиля','/notifications':'Уведомления'};
  const current=nav.flatMap(section=>section.items).find(item=>item.to===pathname||item.to==='/infrastructure/graphs/macro'&&pathname==='/infrastructure/graphs/micro')?.label??accountTitles[pathname]??modes[mode].name;
  const [mobile,setMobile]=useState(false);
  const [narrow,setNarrow]=useState(()=>matchMedia('(max-width:850px)').matches);
  const drawer=useRef<HTMLElement>(null);
  const menuTrigger=useRef<HTMLButtonElement>(null);
  const closeDrawer=useRef<HTMLButtonElement>(null);
  const drawerOpen=narrow&&mobile;
  useEffect(()=>{
    const media=matchMedia('(max-width:850px)');
    const sync=()=>{setNarrow(media.matches);if(!media.matches)setMobile(false)};
    sync();media.addEventListener('change',sync);
    return()=>media.removeEventListener('change',sync);
  },[]);
  useEffect(()=>setMobile(false),[pathname]);
  useEffect(()=>{
    if(!drawerOpen)return;
    const previousOverflow=document.body.style.overflow;
    document.body.style.overflow='hidden';
    closeDrawer.current?.focus();
    const onKey=(event:KeyboardEvent)=>{
      if(event.key==='Escape'){event.preventDefault();setMobile(false);return}
      if(event.key!=='Tab')return;
      const targets=Array.from(drawer.current?.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),[tabindex="0"]')??[]).filter(element=>element.getClientRects().length>0);
      const first=targets[0],last=targets[targets.length-1];
      if(!first||!last)return;
      if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus()}
      else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus()}
    };
    document.addEventListener('keydown',onKey);
    return()=>{
      document.body.style.overflow=previousOverflow;
      document.removeEventListener('keydown',onKey);
      if(menuTrigger.current?.getClientRects().length)menuTrigger.current.focus();
    };
  },[drawerOpen]);
  const android=browserKind()==='android';
  const compactToolbar=android&&narrow&&mode==='audit';
  const pageTitle=pathname==='/collective'?'Чаты':current;
  const emblem=modes[mode].icon;
  const ModeIcon=emblem;
  return <div className="app-shell mystic-workspace" data-workspace={mode} data-mobile-app={android?'true':undefined}
    data-compact-toolbar={compactToolbar?'true':undefined}
    data-drawer-open={drawerOpen}>
    <aside id="workspace-navigation" ref={drawer} className={'sidebar '+(drawerOpen?'open':'')} inert={narrow&&!drawerOpen} role={drawerOpen?'dialog':undefined} aria-modal={drawerOpen?true:undefined} aria-label={t("Навигация MysticEgo")}>
      <button ref={closeDrawer} className="icon-btn drawer-close" type="button" aria-label={t("Закрыть меню")} onClick={()=>setMobile(false)}><X size={20}/></button>
      <Link to="/" className="brand" aria-label="MysticEgo" onClick={()=>setMobile(false)}><div className="brand-mark"><img src={"/mystic-mark.png"} alt=""/></div><strong>MysticEgo</strong></Link>
      <div className="node-label"><span className="node-icon"><ModeIcon size={18}/></span><div><strong>{t(modes[mode].name)}</strong><small>{t(modes[mode].subtitle)}</small></div></div>
      <NavigationGroups sections={nav} pathname={pathname} onSelect={()=>setMobile(false)}/>
      <footer className="workspace-project">
        {mode === 'orchestra' && <a href="/studio">{t("Студия и команда")}</a>}
        <LicenseLink/>
        <PrivacyLink/>
      </footer>
      <ReleaseStatus/>
    </aside>
    {drawerOpen&&<div className="shade workspace-shade" aria-hidden="true" onClick={()=>setMobile(false)}/>}
    <div className="main" inert={drawerOpen}>
      <header className="topbar orchestral-topbar">
        {!compactToolbar&&<span className="topbar-light" aria-hidden="true"><span className="topbar-sweep"/></span>}
        <button ref={menuTrigger} type="button" className="icon-btn mobile-toggle" onClick={()=>setMobile(value=>!value)} aria-label={t("Открыть меню")} data-interface-menu aria-controls="workspace-navigation" aria-expanded={drawerOpen}><Menu size={22}/></button>
        {compactToolbar?<strong className="mobile-page-title" title={t(current)}>{t(pageTitle)}</strong>:
          <div className="breadcrumb"><span>{t(modes[mode].name)}</span><ChevronRight size={14}/><strong>{t(current)}</strong></div>}
        <div className="top-actions">
          <InterfaceControl/>
          <MaintenanceNotices enabled={mode==='orchestra'&&developer.value?.owner===true}/>
          {compactToolbar?<Link className="icon-btn chat-settings" to="/settings" aria-label={t('Настройки')}><Cog size={20} aria-hidden="true"/></Link>:
            <ThemeToggle scope={preferenceScope}/>}
          <AccountMenu logout={logout}/>
          <NotificationsFloat/>
        </div>
      </header>
      <main className="content">{mode==='audit'&&<AuditCallNotice key={preferenceScope}/>}<PlayerPrivacyNotice key={preferenceScope}/>{mode==='audit'&&<RiftWifiReceiver key={'rift-'+preferenceScope}/>}{mode==='audit'&&pathname!=='/nearby'&&<NearbyNotice key={preferenceScope}/>}<DeviceActions key={preferenceScope}/>{android&&mode==='audit'&&portal&&<AuditPhoneCards/>}{android&&mode!=='audit'&&pathname==='/'&&<section className="mobile-home-hero"><span>MYSTICEGO / MOBILE</span><h1>{t('Личное пространство')}</h1><p>{t('Ваши устройства, коллектив и персональный ассистент.')}</p><Link to="/assistant" className="btn"><Sparkles size={17}/>{t('Ассистент')}</Link></section>}<AnimatedArea><Routes>
        <Route path="/" element={mode==='global'?<GlobalSites key={preferenceScope}/>:mode==='orchestra'||mode==='local'?<OrchestraOverview/>:mode==='audit'?<AuditHome/>:<Overview/>}/>
        {['audit','orchestra'].includes(mode)&&<Route path="/development-team" element={<DevelopmentTeam/>}/>}
        {mode==='orchestra'&&<Route path="/development-workspace" element={cloudDownloads?<DevelopmentWorkspace/>:<p>{t('Development team access required.')}</p>}/>}
        {mode==='orchestra'&&<Route path="/model-workers" element={<Navigate to="/assistant?tab=models" replace/>}/>}
        {mode==='orchestra'&&<Route path="/clouddesk-downloads" element={cloudDownloads?<CloudDeskDownloads/>:
          <p role="status">{t(developer.loading?'Проверяем доступ…':'Скачивание CloudDesk доступно команде разработки.')}</p>}/>}
        {mode==='orchestra'&&<Route path="/panels" element={<PanelDirectory/>}/>}
        {mode==='orchestra'&&<Route path="/project-branches" element={<ProjectBranches/>}/>}
        {mode==='orchestra'&&<Route path="/developer-assistant" element={<Navigate to="/assistant?tab=developer" replace/>}/>}
        <Route path="/profile" element={<ProfilePage/>}/>
        <Route path="/account-security" element={<AccountSecurity/>}/>
        <Route path="/player-privacy" element={<PlayerPrivacyPage key={preferenceScope}/>}/>
        {mode==='orchestra'&&<Route path="/orchestra-update" element={<ProjectBranches/>}/>}
        <Route path="/collective" element={<Collective key={preferenceScope}/>}/>
        {mode==='audit'&&<Route path="/dimensions" element={<ParallelDimensions key={preferenceScope}/>}/>} 
        {mode==='audit'&&<Route path="/nearby" element={<Nearby key={preferenceScope}/>}/>}
        <Route path="/players/:id" element={<PlayerCard key={preferenceScope}/>}/>
        {mode==='audit'&&<Route path="/calls" element={<AuditCalls/>}/>}
        {mode==='audit'&&<Route path="/streams" element={<StreamDirectory/>}/>}
        {mode==='audit'&&<Route path="/creator-hub" element={<CreatorHub key={preferenceScope}/>}/>}
        {mode==='audit'&&<Route path="/organizations" element={<OrganizationRequests/>}/>}
        {mode==='audit'&&<Route path="/organizations/overview" element={<OrganizationRequests overview/>}/>}
        <Route path="/nodes" element={<NetworkPage/>}/>
        <Route path="/setup" element={<Deployment/>}/>
        <Route path="/commands" element={<CommandCenter/>}/>
        <Route path="/automation" element={<AutomationPage/>}/>
        <Route path="/faq" element={<Faq/>}/>
        <Route path="/audit" element={<Audit/>}/>
        <Route path="/diagnostics" element={<Diagnostics/>}/>
        {mode==='orchestra'&&(['macro','micro'] as const).map(kind=><Route key={kind} path={'/infrastructure/graphs/'+kind} element={infrastructureOwner?<ControlGraphs key={kind} kind={kind}/>:<p>Требуется доступ владельца.</p>}/>)}
        {mode==='orchestra'&&<Route path="/infrastructure/studios" element={infrastructureOwner?<StudioRegistry/>:<p>Требуется доступ владельца.</p>}/>}
        {mode==='orchestra'&&<Route path="/infrastructure/funding" element={infrastructureOwner?<OrchestraFunding key={preferenceScope}/>:<p>Требуется доступ владельца.</p>}/>}
        {mode==='orchestra'&&<Route path="/infrastructure/billing" element={infrastructureOwner?<InfrastructureBilling/>:<p>Требуется доступ владельца.</p>}/>}
        {mode==='orchestra'&&<Route path="/infrastructure/capacity" element={infrastructureOwner?<Capacity/>:<p>Требуется доступ владельца.</p>}/>}
        {mode==='orchestra'&&<Route path="/infrastructure/self-tests" element={infrastructureOwner?<RuntimeTests/>:<p>Требуется доступ владельца.</p>}/>}
        {mode==='orchestra'&&(['services','ai','database','metrics'] as InfrastructureSection[]).map(section=><Route key={section} path={'/infrastructure/'+section} element={infrastructureOwner?<InfrastructureWorkspace key={section} section={section}/>:<p role="status">{developer.loading?'Проверяем доступ…':'Управление инфраструктурой доступно владельцу Orchestra.'}</p>}/>)}
        <Route path="/settings" element={<Settings/>}/>
        <Route path="/notifications" element={<NotificationsPage/>}/>
        <Route path="/agents" element={<AgentList/>}/><Route path="/agents/:id" element={<AgentDetails/>}/>
        <Route path="/assistant" element={<AssistantPage/>}/>
        <Route path="/avatars" element={<AvatarStudio/>}/>
        <Route path="/system" element={mode==='audit'?<AuditSystem/>:<AgentSystem/>}/>
        <Route path="/software" element={<SoftwarePage/>}/>
        <Route path="/identities" element={<Identities/>}/><Route path="/users" element={<Users/>}/><Route path="/updates" element={<AgentUpdates/>}/>
        {['/social','/directory'].map(path=><Route key={path} path={path} element={<Navigate to="/collective" replace/>}/>)}
        <Route path="/presets" element={<Navigate to="/commands" replace/>}/>
        <Route path="/deploy-native" element={<Navigate to="/setup" replace/>}/>
        <Route path="*" element={<div className="empty"><p>{t("Страница не найдена")}</p><Link className="btn secondary" to="/">{t("К обзору")}</Link></div>}/>
      </Routes></AnimatedArea></main>
      {android&&mode==='audit'&&<MobileCompanion key={preferenceScope}/>}
      {!android&&(mode==='agent'||mode==='audit')&&pathname!=='/assistant'&&<AssistantCompanion/>}
    </div>
  </div>;
}

export function MysticApp(props:{mode:NodeMode;title:string;defaultApi:string}){
 const path=location.pathname.replace(/\/+$/,'');
 if (props.mode==='local' && path==='/mobile-workplace') return <MobileWorkplace/>;
 const publicPage=path==='/share'||path==='/audit-portal/share'||props.mode==='orchestra'&&['/studio','/developer','/game','/finance','/investors','/desktop-downloads','/license'].includes(path);
 return <BrowserPreferences publicPage={publicPage}><MysticAppContent {...props} publicPath={path}/>{!publicPage&&<ReleaseHighlights mode={props.mode} portal={path==='/audit-portal'||path.startsWith('/audit-portal/')}/>}</BrowserPreferences>;
}
function MysticAppContent({mode,defaultApi,publicPath}:{mode:NodeMode;title:string;defaultApi:string;publicPath:string}){
  const t=useLocale();
  const runtime=window.__MYSTIC_CONFIG__??{};
  const portal=location.pathname==='/audit-portal'||location.pathname.startsWith('/audit-portal/');
  const storageKey='mysticego.session.v1.'+mode+(portal?'.portal':'');
  const {session,setSession,logout,restoring,restoreError,retryRestore,cancelRestore,retrying}=useBrowserSession(storageKey,{
    url:runtime.apiUrl||(import.meta.env.DEV?defaultApi:location.origin),token:'',
    authUrl:runtime.authUrl||(import.meta.env.DEV?(import.meta.env.VITE_AUTH_URL||'http://127.0.0.1:5400'):location.origin)
  });
  const [guestToken,setGuestToken]=useState('');
  const scope=accountScope(session,mode,portal);
  // Keep polling subscriptions stable across token rotation, but never share an API client between accounts.
  const connection=useMemo(()=>{const credentials={token:session.token};return {credentials,api:new NodeApi(session.url,()=>credentials.token)}},[session.url,session.authUrl,scope||session.token]);
  connection.credentials.token=session.token;
  const api=connection.api;
  const profile=useRemote(async()=>session.token?{scope,account:await api.request<PersonalAccount>('/collective/me')}:null,[api,scope]);
  useLayoutEffect(()=>initPalette(scope),[scope]);
  useAccountPresentation(session.authUrl,session.token,scope,value=>applyAccountAppearance(scope,value));
  const restoreLanguage=useRestoreLanguage(storageKey,restoring,!!scope);
  // Public pages work with or without a session, including during service recovery.
  if (publicPath === '/share' || (portal && publicPath === '/audit-portal/share')) return <SharePage mode={portal?'audit':mode} portal={portal} scope={scope}/>;
  if (mode === 'orchestra') {
    if (publicPath === '/license') return <LicensePage scope={scope}/>;
    if (publicPath === '/studio') return <StudioPage scope={scope}/>;
    for (const page of ['game','finance','investors'] as const) if (publicPath === '/'+page) return <PublicProject page={page} scope={scope}/>;
    if (publicPath === '/developer') return <DeveloperPage scope={scope}/>;
    if (publicPath === '/desktop-downloads') return <PublicDesktopDownloads scope={scope}/>;
  }
  if(mode==='orchestra'&&location.pathname==='/agent-desktop')return <AgentDesktopEntry scope={scope}/>;
  if(restoring)return <main className="auth-experience auth-recovery" lang={restoreLanguage}><section className="auth-form-side">
    <div className="auth-form-card">
      <h2>{t("Восстановление входа",restoreLanguage)}</h2>
      {restoreError?<p role="alert">{t(restoreError,restoreLanguage)}</p>:
       <p role="status">{t(retrying?"Сервер входа пока не отвечает. Повторим проверку автоматически.":"Проверяем сохранённую сессию. Если сервер ещё запускается, вход восстановится автоматически.",restoreLanguage)}</p>}
      {restoreError&&<button className="btn" onClick={retryRestore}>{t("Повторить",restoreLanguage)}</button>}
      <button className="btn secondary" onClick={cancelRestore}>{t("Войти заново",restoreLanguage)}</button>
    </div>
  </section></main>;
  if(!session.token){
    if(mode==='agent'&&guestToken)return <NotificationProvider><GuestPortal apiUrl={session.url} token={guestToken} onExit={()=>setGuestToken('')}/><NoticeBell/></NotificationProvider>;
    return <NotificationProvider><ErrorBanner text={t(restoreError)}/><SignIn mode={mode} session={session} onLogin={setSession} onGuest={setGuestToken}/></NotificationProvider>;
  }
  return <CTX.Provider value={{mode,session,setSession,api,portal,preferenceScope:scope,personal:profile.value?.scope===scope?profile.value.account:null,profileError:profile.error,reloadProfile:profile.reload}}>
    <BrowserRouter basename={portal?'/audit-portal':undefined}><NotificationProvider key={scope}><ServerUpdateProvider><Workspace logout={logout}/></ServerUpdateProvider></NotificationProvider></BrowserRouter>
  </CTX.Provider>;
}

