import {useLocale} from '../app/presentation';
import {useEffect,useState} from 'react';
import {ArrowDownToLine, ArrowUpRight, Braces, CalendarDays, GitBranch, GitPullRequest, RefreshCw, Search, ShieldCheck, Tag, X} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import './project-console.css';
import {useApp,useRemote} from '../app/context';
import {Header,Panel,ErrorBanner} from '../components/primitives';
import {useNotice} from '../app/notifications';
import {Link} from 'react-router-dom';

type Release={tag:string;publishedAt?:string;prerelease?:boolean};
type PublishedRelease=Release&{name:string;publishedAt:string;url:string;notes:string;installable:boolean};
type ReleaseInfo={installed?:string;releaseOrigin?:string};
export function ReleaseStatus(){
  const t=useLocale();
  const {session,mode,portal}=useApp();
  const [revision,setRevision]=useState(0);
  useEffect(()=>{const refresh=()=>setRevision(v=>v+1);window.addEventListener('project-github-changed',refresh);return()=>window.removeEventListener('project-github-changed',refresh);},[]);
  const [installed,setInstalled]=useState(''),[latest,setLatest]=useState<Release|null>(null),[failed,setFailed]=useState(false);
  useEffect(()=>{
    const lifecycle=new AbortController();
    let timer:number|undefined;
    let running=false;
    async function load(){
      if(running||lifecycle.signal.aborted)return;
      running=true;
      const signal=AbortSignal.any([lifecycle.signal,AbortSignal.timeout(12000)]);
      const settings={signal,cache:'no-store' as const};
      try{
        const info:ReleaseInfo=await fetch(portal?'/audit-portal/release-info.json':'/release-info.json',settings)
          .then(r=>r.ok&&r.headers.get('content-type')?.includes('json')?r.json():null).catch(()=>null)
          ?? await fetch('/release-info.json',settings).then(r=>r.ok?r.json():{}).catch(()=>({}));
        if(lifecycle.signal.aborted)return;
        setInstalled(info.installed??'');
        const origins=[mode==='orchestra'?session.url:session.authUrl,info.releaseOrigin].filter((x):x is string=>!!x);
        for(const origin of new Set(origins)){
          try{
            const url=new URL('/api/v1/public/project-release',origin);
            const response=await fetch(url,{...settings,credentials:'omit',redirect:'error'});
            if(!response.ok)continue;
            const data=await response.json() as {latest:Release|null};
            if(!lifecycle.signal.aborted){setLatest(data.latest);setFailed(false)}
            return;
          }catch{/* try the central release authority */}
        }
        if(!lifecycle.signal.aborted)setFailed(true);
      }finally{
        running=false;
        if(!lifecycle.signal.aborted)timer=window.setTimeout(()=>{if(document.hidden)timer=undefined;else void load()},15000);
      }
    }
    function refresh(){
      if(document.hidden)return;
      window.clearTimeout(timer);
      void load();
    }
    void load();
    document.addEventListener('visibilitychange',refresh);
    window.addEventListener('focus',refresh);
    return ()=>{lifecycle.abort();window.clearTimeout(timer);document.removeEventListener('visibilitychange',refresh);window.removeEventListener('focus',refresh)};
  },[session.url,session.authUrl,mode,portal,revision]);
  return <div className="release-status" aria-label={t('Версии MysticEgo')}
    title={`${t('Установлено')}: ${installed||'—'} · GitHub: ${latest?.tag??'—'}`}>
    <Tag className="release-status-icon" size={17} aria-hidden="true"/>
    <small>{t('Установлено')} <strong>{installed||t('не указано')}</strong></small>
    <small>GitHub <strong>{latest?.tag||(failed?t('недоступен'):'—')}</strong>{failed&&latest?' · '+t('данные устарели'):latest?.prerelease?' · '+t('предварительный'):''}</small>
  </div>;
}

function GitHubConnection({onChange}:{onChange:()=>void}){
  const {api}=useApp();
  const path='/managed/project-github';
  const connection=useRemote(()=>api.request<{connected:boolean;source:string}>(path),[api]);
  const [token,setToken]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  async function update(method:'POST'|'DELETE'){
    setBusy(true);setError('');
    try{
      await api.request(path,{method,...(method==='POST'?{body:JSON.stringify({token})}:{})});
      setToken('');connection.reload();onChange();
    }catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{setBusy(false);}
  }
  if(!connection.value)return null;
  if(connection.value.source==='github-app-configured')return <details className="panel github-connection"><summary>GitHub App</summary><p>Служебная связь настроена на сервере. Краткоживущие учётные данные выпускаются автоматически для чтения репозитория; доступность проверяется при загрузке релизов.</p><p className="footnote">Личный GitHub подключается отдельно на странице команды разработки. Системный updater пока использует свой существующий канал.</p></details>;
  return <details className="panel github-connection" open={connection.value.connected?undefined:true}><summary>Доступ к GitHub</summary>
    <p>{connection.value.connected?'Токен подключён':'Токен не подключён'}</p>
    <form className="stack" onSubmit={e=>{e.preventDefault();void update('POST');}}>
      <label>Токен чтения Contents для ZeroFantom/MysticEgo<input type="password" autoComplete="off" value={token} onChange={e=>setToken(e.target.value)} required maxLength={300}/></label>
      <div className="row-actions">
        <button className="btn" disabled={busy||!token.trim()}>Проверить и подключить</button>
        {connection.value.source==='panel'&&<button type="button" className="btn secondary" disabled={busy} onClick={()=>void update('DELETE')}>Отключить</button>}
      </div>
    </form>
    <ErrorBanner text={error}/>
  </details>;
}

const repository='https://github.com/ZeroFantom/MysticEgo';
const formatDate=(value:string)=>new Date(value).toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric'});
type Branch={name:string;sha:string;isProtected:boolean};
type BranchDetail={sha:string;message:string;author?:string;committedAt?:string;baseSha?:string;status?:string;ahead?:number;behind?:number;commits?:number;changedFiles?:number;filesTruncated:boolean;additions?:number;deletions?:number;modules:string[];fetchedAt:string};
function BranchDetails({branch}:{branch:Branch}){
 const {api}=useApp(),t=useLocale();
 const remote=useRemote(()=>api.request<BranchDetail>('/managed/project-branch-detail?sha='+encodeURIComponent(branch.sha)),[api,branch.sha],0,true);
 const detail=remote.value;
 const number=(n?:number)=>n==null?'—':n.toLocaleString();
 return <div className="branch-detail">
  {remote.error&&<ErrorBanner text={remote.error}/>}
  {!detail&&<p role="status">{t(remote.loading?'Загрузка сведений о ветке…':'Нет сведений о ветке')}</p>}
  {detail&&<><p className="branch-message">{detail.message||t('Нет описания коммита')}</p><small>{detail.author||'—'} · {detail.committedAt?new Date(detail.committedAt).toLocaleString():'—'}</small>
   <div className="branch-metrics">{[[t('Впереди main'),number(detail.ahead)],[t('Позади main'),number(detail.behind)],[t('Коммиты в сравнении'),number(detail.commits)],[t('Изменённые файлы'),(detail.filesTruncated?'≥ ':'')+number(detail.changedFiles)],[t('Добавлено строк'),(detail.filesTruncated?'≥ ':'')+number(detail.additions)],[t('Удалено строк'),(detail.filesTruncated?'≥ ':'')+number(detail.deletions)]].map(([label,value])=><div key={label}><small>{label}</small><strong>{value}</strong></div>)}</div>
   {detail.filesTruncated&&<p className="footnote">{t('GitHub ограничивает список файлов; значения относятся к доступной части сравнения.')}</p>}
   {detail.modules.length>0&&<div className="branch-modules"><small>{t('Затронутые модули')}</small><div>{detail.modules.map(module=><code key={module}>{module}</code>)}</div></div>}
   <small>{t('База сравнения')}: <code>{detail.baseSha?.slice(0,8)||'—'}</code> · {t('Получено')}: {new Date(detail.fetchedAt).toLocaleString()}</small>
  </>}
  <div className="row-actions"><button type="button" className="btn secondary" disabled={remote.loading} onClick={remote.reload}><RefreshCw size={14}/>{t('Обновить')}</button><a href={repository+'/compare/main...'+encodeURIComponent(branch.sha)} target="_blank" rel="noreferrer">{t('Полное сравнение на GitHub')} <ArrowUpRight size={14}/></a></div>
 </div>;
}
const phases:Record<string,string>={ready:'Доступно обновление',current:'Установлены актуальные версии',
  downloading:'Скачиваем и проверяем релиз',switching:'Применяем обновление и проверяем панели',
  unavailable:'Связь службы обновления с GitHub недоступна',failed:'Обновление прервано'};



function ReleaseCard({release,latest=false}:{release:PublishedRelease;latest?:boolean}){
  return <article className={'github-release'+(latest?' github-release-latest':'')}>
    <div className="github-release-title">
      <div className="github-release-icon"><Tag size={20}/></div>
      <div><h3>{release.name||release.tag}</h3>
        <div className="github-release-meta"><code>{release.tag}</code>
          <span><CalendarDays size={14}/> {formatDate(release.publishedAt)}</span></div>
      </div>
    </div>
    <div className="github-release-badges">
      {latest&&<span>Последний релиз</span>}
      {release.prerelease&&<span>Предварительный</span>}
    </div>
    {release.notes&&<details className="github-release-notes" open={latest||undefined}>
      <summary>Что изменилось</summary><ReactMarkdown>{release.notes}</ReactMarkdown>
    </details>}
    <div className="github-release-footer">
      {release.installable&&<span><ShieldCheck size={15}/> Пакет для обновления сервера</span>}
      <a href={release.url} target="_blank" rel="noreferrer">Открыть на GitHub <ArrowUpRight size={15}/></a>
    </div>
  </article>;
}

export function ProjectBranches(){
  const {api}=useApp(),t=useLocale();
  const releases=useRemote(()=>api.request<{releases:PublishedRelease[];canUpdate:boolean}>('/managed/project-releases'),[api],0,true);
  const data=useRemote(()=>api.request<{branches:Branch[];truncated:boolean}>('/managed/project-branches'),[api],0,true);
  const [filter,setFilter]=useState(''),[selected,setSelected]=useState('');
  const branches=data.value?.branches.filter(branch=>[branch.name,branch.sha].join(' ').toLowerCase().includes(filter.toLowerCase().trim()))??[];
  const [latest,...history]=releases.value?.releases??[];
  const refresh=()=>{releases.reload();data.reload();window.dispatchEvent(new Event('project-github-changed'));};
  return <div className="github-console">
    <Header title="Ветки GitHub" description="Релизы и ветки исходного кода MysticEgo"
      action={<button className="btn secondary" onClick={refresh}><RefreshCw size={16}/> Обновить данные</button>}/>
    <div className="github-repo">
      <GitPullRequest size={21}/><strong>ZeroFantom / MysticEgo</strong>
      <a href={repository} target="_blank" rel="noreferrer">Репозиторий <ArrowUpRight size={15}/></a>
    </div>
    <GitHubConnection onChange={refresh}/>
    {releases.value?.canUpdate&&<Link className="btn secondary" to="/infrastructure/services">Обслуживание Orchestra <ArrowUpRight size={16}/></Link>}
    <section className="github-releases" aria-label="Релизы GitHub">
      <div className="github-section-head"><Tag size={21}/><h2>Релизы</h2></div>
      {releases.error&&<div className="github-recovery"><ErrorBanner text={releases.error}/>
        <a href={repository+'/releases'} target="_blank" rel="noreferrer">Релизы на GitHub <ArrowUpRight size={14}/></a>
      </div>}
      {latest&&<ReleaseCard release={latest} latest/>}
      {history.length>0&&<details className="panel github-history"><summary>Предыдущие релизы · {history.length}</summary>
        {history.map(release=><ReleaseCard key={release.tag} release={release}/>)}</details>}
      {releases.value&&!latest&&<p>Опубликованных релизов пока нет.</p>}
    </section>
    <section className="panel github-branches">
      <div className="github-section-head"><GitBranch size={21}/><h2>Ветки проекта</h2></div>
      <div className="mystic-search"><Search size={18} aria-hidden="true"/>
        <input type="search" aria-label="Найти ветку" value={filter} placeholder="Найти ветку" onChange={event=>setFilter(event.target.value)}/>
        {filter&&<button type="button" aria-label="Очистить поиск" onClick={()=>setFilter('')}><X size={17}/></button>}
      </div>
      {data.error&&<div className="github-recovery"><ErrorBanner text={data.error}/>
        <a href={repository+'/branches'} target="_blank" rel="noreferrer">Ветки на GitHub <ArrowUpRight size={14}/></a>
      </div>}
      <p className="footnote">{t("Подробности загружаются только для выбранной ветки и кэшируются на сервере.")}</p><ul className="github-branch-list branch-explorer">{branches.map(branch=><li key={branch.name}><div className="branch-row">
        <a href={repository+'/tree/'+encodeURIComponent(branch.name)} target="_blank" rel="noreferrer">
          <GitBranch size={16}/> {branch.name} <ArrowUpRight size={14}/></a>
        <a className="github-commit" href={repository+'/commit/'+encodeURIComponent(branch.sha)} target="_blank" rel="noreferrer">
          <Braces size={14}/><code>{branch.sha.slice(0,8)}</code></a>
        {branch.isProtected&&<span><ShieldCheck size={15}/> {t("Защищена")}</span>}<button type="button" className="btn secondary" aria-expanded={selected===branch.name} onClick={()=>setSelected(selected===branch.name?'':branch.name)}>{t(selected===branch.name?'Свернуть':'Подробнее')}</button></div>{selected===branch.name&&<BranchDetails key={branch.sha} branch={branch}/>}
      </li>)}</ul>
      {data.value?.truncated&&<p>Показаны первые 100 веток.</p>}
      {data.value&&!branches.length&&<p>Ветки не найдены.</p>}
    </section>
  </div>;
}



