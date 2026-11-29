import {useEffect,useRef,useState} from 'react';
import {useLocation} from 'react-router-dom';
import {MousePointer2,Square,BookOpen,ChevronLeft,ChevronRight,X} from 'lucide-react';
import {createPortal} from 'react-dom';
import {useLocale} from './presentation';
import {useApp} from './context';
import './interface-control.css';

type Target={path:string;label:string};
type Frame={path:string;targets:Target[]};
type Outcome={id:string;state:'done'|'failed';path:string};
type LessonStep={path:string;title:string;explanation:string};
type Lesson={id:string;title:string;steps:LessonStep[]};
type LessonPosition={lessonId:string;index:number;total:number;step:LessonStep};
type Session={id:string;expiresAt:string;pending?:{id:string;path:string;expiresAt:string;tutorial?:LessonPosition};last?:Outcome;tutorials?:Lesson[]};
const endpoint='/interface-control/sessions';
const routePattern=/^(?:\/(?:[a-z][a-z0-9-]*(?:\/[a-z][a-z0-9-]*){0,2})?|\/assistant\?tab=(?:chat|persona|models|developer))$/;
function observedPath(path:string,search:string){const candidate=path+search;return routePattern.test(candidate)?candidate:routePattern.test(path)?path:'/unlisted'}
const delay=(ms:number)=>new Promise<void>(resolve=>window.setTimeout(resolve,ms));
function navigationControls(){
  return Array.from(document.querySelectorAll<HTMLElement>('nav[data-interface-nav] a[data-interface-path],nav.assistant-workspace-nav button[data-interface-path]'));
}
function readFrame(path:string):Frame{
  return {path:routePattern.test(path)?path:'/unlisted',targets:navigationControls().flatMap(a=>{
    const target=a.dataset.interfacePath;
    const label=a.getAttribute('aria-label')??'';
    return target&&routePattern.test(target)&&label?[{path:target,label:label.slice(0,80)}]:[];
  })};
}
function isVisible(element:HTMLElement){
  const rect=element.getBoundingClientRect();
  return rect.width>0&&rect.height>0&&!element.closest('[inert],[hidden]')&&getComputedStyle(element).visibility!=='hidden';
}

/** Only an existing, explicitly marked navigation link may be activated. */
export async function visibleNavigation(path:string,allowed:()=>boolean){
  if(!routePattern.test(path)||!allowed()||document.visibilityState!=='visible')return false;
  const candidates=navigationControls().filter(a=>a.dataset.interfacePath===path);
  const link=candidates.find(isVisible)??candidates[0];
  if(!link)return false;
  if(!isVisible(link)){
    const nav=link.closest('nav[data-interface-nav]');
    if(nav?.closest('[inert]')){
      const menu=document.querySelector<HTMLButtonElement>('button[data-interface-menu]');
      if(!menu||!isVisible(menu)||!allowed())return false;
      menu.click();await delay(300);
    }
    if(!allowed())return false;
    const group=link.closest('.workspace-group');
    const toggle=group?.querySelector<HTMLButtonElement>('button[data-interface-group][aria-expanded="false"]');
    if(toggle && isVisible(toggle)){toggle.click();await delay(180);}
  }
  if(!allowed()||!isVisible(link))return false;
  const limitedMotion=matchMedia('(prefers-reduced-motion: reduce)').matches ||
    document.documentElement.dataset.uiMotion!=='normal';
  link.scrollIntoView({block:'nearest',behavior:limitedMotion?'instant':'smooth'});
  if(!limitedMotion)await delay(220);
  if(!allowed()||!isVisible(link))return false;
  const point=link.getBoundingClientRect();
  const cursor=document.createElement('div');
  cursor.className='interface-control-cursor';cursor.setAttribute('aria-hidden','true');
  cursor.textContent='➤';
  cursor.style.left=window.innerWidth/2+'px';cursor.style.top=window.innerHeight/2+'px';
  document.body.append(cursor);
  try{
    await delay(30);cursor.style.left=point.left+point.width/2+'px';cursor.style.top=point.top+point.height/2+'px';
    if(!limitedMotion)await delay(390);
    if(!allowed()||document.visibilityState!=='visible'||!link.isConnected||!isVisible(link))return false;
    const hit=document.elementFromPoint(point.left+point.width/2,point.top+point.height/2);
    if(!hit||!link.contains(hit))return false;
    link.focus({preventScroll:true});cursor.classList.add('clicked');link.click();
    await delay(220);return true;
  }finally{cursor.remove()}
}
let localAction:((path:string)=>Promise<boolean>)|null=null;
export function assistantNavigate(path:string){return localAction?.(path)??Promise.resolve(false)}

export function InterfaceControl(){
  const {api}=useApp(),t=useLocale();
  const {pathname,search}=useLocation();
  const current=useRef(observedPath(pathname,search));current.current=observedPath(pathname,search);
  const [session,setSession]=useState<Session|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const active=useRef<Session|null>(null),running=useRef(false),epoch=useRef(0);
  const [lessons,setLessons]=useState<Lesson[]>([]),[guide,setGuide]=useState<LessonPosition|null>(null),[chooser,setChooser]=useState(false),[requesting,setRequesting]=useState(false);
  const requested=useRef(false),starting=useRef(false);
  function stopLocal(){
    const previous=active.current;active.current=null;epoch.current++;
    setSession(null);setGuide(null);setLessons([]);setChooser(false);setRequesting(false);requested.current=false;
    if(previous)void api.request(endpoint+'/'+previous.id,{method:'DELETE',signal:AbortSignal.timeout(3000)}).catch(()=>{});
  }
  useEffect(()=>{
    return()=>{const previous=active.current;active.current=null;epoch.current++;if(previous)void api.request(endpoint+'/'+previous.id,{method:'DELETE',signal:AbortSignal.timeout(3000)}).catch(()=>{});};
  },[api]);
  useEffect(()=>{
    const key=(event:KeyboardEvent)=>{if(event.key==='Escape'&&(active.current||starting.current)){stopLocal();setMessage('Управление остановлено.')}};
    const visibility=()=>{if(document.visibilityState!=='visible'&&(active.current||starting.current)){stopLocal();setMessage('Управление остановлено: окно скрыто.')}};
    window.addEventListener('keydown',key);document.addEventListener('visibilitychange',visibility);
    return()=>{window.removeEventListener('keydown',key);document.removeEventListener('visibilitychange',visibility)};
  },[api]);
  useEffect(()=>{
    localAction=async path=>{
      const version=epoch.current;
      if(!active.current||running.current||Date.now()>=Date.parse(active.current.expiresAt))return false;
      running.current=true;
      try{
        const clicked=await visibleNavigation(path,()=>!!active.current&&version===epoch.current&&Date.now()<Date.parse(active.current.expiresAt));
        return clicked&&current.current===path;
      }finally{running.current=false}
    };
    return()=>{localAction=null};
  },[api]);
  useEffect(()=>{
    if(!session)return;
    const expiry=window.setTimeout(()=>{stopLocal();setMessage('Срок разрешения истёк.');},Math.max(0,Date.parse(session.expiresAt)-Date.now()));
    let stopped=false,timer:number|undefined,result:Outcome|undefined;
    const id=session.id,version=epoch.current;
    async function tick(){
      if(stopped||!active.current||version!==epoch.current)return;
      try{
        const data=await api.request<Session>(endpoint+'/'+id+'/poll',{method:'POST',body:JSON.stringify({frame:readFrame(current.current),result}),signal:AbortSignal.timeout(4000)});
        result=undefined;
        if(stopped||!active.current||version!==epoch.current)return;
        setLessons(data.tutorials??[]);

        if(data.pending&&!running.current){
          running.current=true;
          try{
            const pending=data.pending;
            setGuide(null);setChooser(false);
            const allowed=()=>!!active.current&&version===epoch.current&&Date.now()<Math.min(Date.parse(pending.expiresAt),Date.parse(active.current.expiresAt))&&document.visibilityState==='visible';
            const clicked=allowed()&&readFrame(current.current).targets.some(target=>target.path===pending.path)&&(current.current===pending.path||await visibleNavigation(pending.path,allowed));
            if(stopped||!active.current||version!==epoch.current)return;
            result={id:pending.id,state:allowed()&&clicked&&current.current===pending.path?'done':'failed',path:current.current};
            if(result.state==='done'&&pending.tutorial?.step.path===current.current)setGuide(pending.tutorial);
            else if(pending.tutorial)setChooser(true);
            requested.current=false;setRequesting(false);
            setMessage(result.state==='done'?'Переход выполнен: '+pending.path:'Переход не выполнен.');
          }finally{running.current=false}
        }
      }catch{
        if(!stopped&&version===epoch.current){stopLocal();setMessage('Сессия завершена или сервер недоступен.');}
        return;
      }
      if(!stopped)timer=window.setTimeout(tick,900);
    }
    void tick();
    return()=>{stopped=true;window.clearTimeout(timer);window.clearTimeout(expiry)};
  },[session?.id,api]);
  async function start(openGuide=false){
    if(starting.current||active.current)return;
    if(!window.confirm(t('Разрешить ассистенту и MCP управлять навигацией этого видимого окна на 10 минут? Нажмите Escape, чтобы остановить.')))return;
    starting.current=true;setBusy(true);setMessage('');
    const version=epoch.current;
    try{
      const data=await api.request<Session>(endpoint,{method:'POST',body:JSON.stringify(readFrame(current.current)),signal:AbortSignal.timeout(5000)});
      if(version!==epoch.current||document.visibilityState!=='visible'){void api.request(endpoint+'/'+data.id,{method:'DELETE'}).catch(()=>{});return;}
      active.current=data;setSession(data);setLessons(data.tutorials??[]);setChooser(openGuide);setMessage('Разрешена навигация в этом окне.');
    }catch(error){setMessage(error instanceof Error?error.message:String(error))}
    finally{starting.current=false;setBusy(false)}
  }
  async function requestStep(lessonId:string,index:number){
    const currentSession=active.current;
    if(!currentSession||running.current||requested.current||document.visibilityState!=='visible'||Date.now()>=Date.parse(currentSession.expiresAt))return;
    const lesson=lessons.find(l=>l.id===lessonId);
    if(!lesson||index<0||index>=lesson.steps.length)return;
    requested.current=true;setRequesting(true);const generation=epoch.current;
    try{await api.request(endpoint+'/'+currentSession.id+'/tutorial',{method:'POST',body:JSON.stringify({lessonId,index}),signal:AbortSignal.timeout(4000)});if(generation===epoch.current){requested.current=false;setRequesting(false)}}
    catch(error){if(generation===epoch.current){requested.current=false;setRequesting(false);setMessage(String(error))}}
  }
  useEffect(()=>{
    const open=()=>{if(active.current)setChooser(true);else void start(true)};
    window.addEventListener('mystic:tutorial-open',open);return()=>window.removeEventListener('mystic:tutorial-open',open);
  },[api,t]);
  useEffect(()=>{
    if(!guide||guide.step.path!==current.current){if(guide)setGuide(null);return}
    let target:HTMLElement|null=null;
    const frame=window.requestAnimationFrame(()=>{target=document.querySelector<HTMLElement>('main.content .page-header')??document.querySelector<HTMLElement>('main.content');if(target){target.dataset.tutorialHighlight='true';target.scrollIntoView({block:'start',behavior:'instant'})}});
    return()=>{window.cancelAnimationFrame(frame);if(target)delete target.dataset.tutorialHighlight};
  },[guide,pathname,search]);
  return <div className="interface-control" data-enabled={!!session}>
    <button type="button" className="btn secondary" disabled={busy} onClick={()=>session?stopLocal():void start()} aria-label={t(session?'Остановить MCP':'Управление MCP')} title={t('Управление интерфейсом через ассистента и MCP')}>
      {session?<Square size={15}/>:<MousePointer2 size={15}/>} <span className="interface-control-label">{t(session?'Остановить MCP':'Управление MCP')}</span>
    </button>
    <button type="button" className="icon-btn" aria-label={t('Интерактивное обучение')} title={t('Интерактивное обучение')} disabled={busy} onClick={()=>session?setChooser(v=>!v):void start(true)}><BookOpen size={18}/></button>
    {session&&(chooser||guide)&&createPortal(<aside className="tutorial-overlay" aria-label={t('Интерактивное обучение')}>
      <div className="tutorial-heading"><BookOpen size={18}/><strong>{t('Интерактивное обучение')}</strong><button className="icon-btn" type="button" aria-label={t('Закрыть')} onClick={()=>{stopLocal();}}><X size={17}/></button></div>
      {chooser?<div className="tutorial-choices">{lessons.map(lesson=><button type="button" key={lesson.id} className="btn secondary" disabled={requesting} onClick={()=>void requestStep(lesson.id,0)}>{t(lesson.title)} · {lesson.steps.length}</button>)}{!lessons.length&&<p>{t('Нет доступных уроков для этой панели.')}</p>}</div>:guide&&<><small>{guide.index+1} / {guide.total}</small><progress value={guide.index+1} max={guide.total}/><h3>{t(guide.step.title)}</h3><p>{t(guide.step.explanation)}</p><div className="row-actions"><button type="button" className="btn secondary" disabled={requesting||guide.index===0} onClick={()=>void requestStep(guide.lessonId,guide.index-1)}><ChevronLeft size={15}/>{t('Назад')}</button>{guide.index+1<guide.total?<button type="button" className="btn" disabled={requesting} onClick={()=>void requestStep(guide.lessonId,guide.index+1)}>{t('Далее')}<ChevronRight size={15}/></button>:<button type="button" className="btn" onClick={()=>{stopLocal();setMessage('Урок завершён.')}}>{t('Завершить урок')}</button>}</div></>}
      <small>{t('Только навигация и пояснения. Esc — остановить управление.')}</small><button className="btn secondary" type="button" onClick={stopLocal}>{t('Остановить MCP')}</button>
    </aside>,document.body)}
    {session&&<span className="interface-control-active" role="status">{t('ИИ управляет навигацией · Esc')}</span>}
    {message&&<span className="interface-control-message" role="status">{t(message)}</span>}
  </div>;
}
