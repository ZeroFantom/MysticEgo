import {useState} from 'react';
import {GitPullRequest,MessageSquare,Plus,RefreshCw,Search,LayoutGrid,List} from 'lucide-react';
import {useLocale} from '../app/presentation';
import './development-workspace.css';
import {useApp,useRemote} from '../app/context';
import {Header,Panel,ErrorBanner} from '../components/primitives';
type Item={id:string;kind:'issue'|'discussion';title:string;body:string;status:string;assignee?:string;remoteAssignees?:string[];creator:string;githubNumber?:number;syncState:string;updatedAt:string};
type View={owner?:boolean;items:Item[];connected:boolean;writesEnabled:boolean;lastSync:string;syncError?:string};
type Comment={id:string;parentId?:string;author:string;body:string;at:string;syncState:string};
type Thread={comments:Comment[];syncedAt?:string;remoteUnavailable:boolean;truncated:boolean};
const statuses:Record<string,string>={open:'Открыта','in-progress':'В работе',closed:'Завершена'};
const syncLabels:Record<string,string>={local:'Локальная',synced:'GitHub',publishing:'Ожидает сверки'};
const statusLabel=(s:string)=>Object.hasOwn(statuses,s)?statuses[s]:s;
const syncLabel=(s:string)=>Object.hasOwn(syncLabels,s)?syncLabels[s]:s;
function DiscussionThread({item,writes}:{item:Item;writes:boolean}){
 const {api}=useApp(),t=useLocale();
 const path='/managed/development-workspace/'+item.id+'/comments';
 const remote=useRemote(()=>api.request<Thread>(path),[api,path],15000,true);
 const [text,setText]=useState(''),[parent,setParent]=useState<string|undefined>(),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [confirm,setConfirm]=useState<string|null>(null);
 async function send(suffix:string,data:unknown){if(busy||remote.error||!remote.value||suffix.endsWith('/publish')&&!writes)return false;setBusy(true);setError('');try{await api.request(path+suffix,{method:'POST',body:JSON.stringify(data)});remote.reload();return true}catch(e){setError(String(e));return false}finally{setBusy(false);setConfirm(null)}}
 return <section className="stack workspace-thread">
  <ErrorBanner text={error||remote.error}/>
  {remote.value?.remoteUnavailable&&<p>{t("GitHub unavailable · showing saved comments")}</p>}
  {remote.value?.truncated&&<p>{t("Thread exceeds import limit. Open GitHub for full history.")}</p>}
  {remote.value?.comments.map(c=><article key={c.id} className={'workspace-comment '+(c.parentId?'reply':'')}>
   <strong>{c.author}</strong> <small>{new Date(c.at).toLocaleString()} · {t(syncLabel(c.syncState))}</small>
   {c.parentId&&<small>{t('Ответ на')}: {remote.value?.comments.find(p=>p.id===c.parentId)?.author??'comment'}</small>}
   <p>{c.body}</p><button className="btn secondary" onClick={()=>setParent(c.id)}>{t("Reply")}</button>
   {writes&&item.syncState==='synced'&&c.syncState==='local'&&<button className="btn secondary" onClick={()=>setConfirm(c.id)}>{t("Publish comment")}</button>}
   {confirm===c.id&&<div className="workspace-confirm" role="alert">{t('Send this comment to GitHub?')} <button className="btn" disabled={busy||!writes||!!remote.error} onClick={()=>void send('/'+c.id+'/publish',{})}>{t("Confirm")}</button> <button className="btn secondary" onClick={()=>setConfirm(null)}>{t("Cancel")}</button></div>}
  </article>)}
  <form className="stack" onSubmit={async e=>{e.preventDefault();if(await send('',{body:text,parentId:parent})){setText('');setParent(undefined)}}}>
   {parent&&<p>{t('Ответ на')}: {remote.value?.comments.find(c=>c.id===parent)?.author} <button type="button" className="btn secondary" onClick={()=>setParent(undefined)}>{t("Cancel reply")}</button></p>}
   <label>{t("Internal comment")}<textarea required maxLength={8000} value={text} onChange={e=>setText(e.target.value)}/></label>
   <button className="btn" disabled={busy||!!remote.error||!remote.value||!text.trim()}>{t("Add comment")}</button>
  </form>
 </section>;
}
export function DevelopmentWorkspace(){
 const {api}=useApp(),t=useLocale();
 const remote=useRemote(()=>api.request<View>('/managed/development-workspace'),[api],10000,true);
 const [kind,setKind]=useState<'issue'|'discussion'>('issue'),[title,setTitle]=useState(''),[body,setBody]=useState('');
 const [search,setSearch]=useState(''),[filter,setFilter]=useState('all'),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [expanded,setExpanded]=useState<string|null>(null),[board,setBoard]=useState(true),[creating,setCreating]=useState(false),[source,setSource]=useState('all'),[assignee,setAssignee]=useState('all');
 const [publish,setPublish]=useState<string|null>(null);
 const [category,setCategory]=useState(''),[number,setNumber]=useState(''),[reconcile,setReconcile]=useState<string|null>(null);
 const categories=useRemote(()=>remote.value?.writesEnabled&&kind==='discussion'?api.request<{id:string;name:string}[]>('/managed/development-workspace/categories'):Promise.resolve([]),[api,kind,remote.value?.writesEnabled]);
 async function action(path:string,data:unknown={}){
  if(busy||remote.error||!remote.value)return false;
  if((path.endsWith('/publish')||path.endsWith('/reconcile'))&&!remote.value.writesEnabled)return false;
  setBusy(true);setError('');
  try{await api.request('/managed/development-workspace'+path,{method:'POST',body:JSON.stringify(data)});remote.reload();return true}
  catch(e){setError(String(e));return false}finally{setBusy(false);setPublish(null);setReconcile(null)}
 }
 const items=(remote.value?.items??[]).filter(x=>x.kind===kind);
 const assignees=[...new Set(items.flatMap(x=>[x.assignee??'',...(x.remoteAssignees??[])].filter(Boolean)))].sort();
 const rows=items.filter(x=>{
  const assigned=[x.assignee??'',...(x.remoteAssignees??[])].filter(Boolean);
  return (filter==='all'||x.status===filter)&&(source==='all'||x.syncState===source)&&(assignee==='all'||(assignee==='unassigned'?!assigned.length:assigned.includes(assignee)))&&[x.title,x.body,x.githubNumber??'',x.creator].join(' ').toLocaleLowerCase().includes(search.trim().toLocaleLowerCase());
 }).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
 const writable=remote.value?.writesEnabled===true&&!remote.error;
 const available=!!remote.value&&!remote.error;
 function switchKind(next:'issue'|'discussion'){setKind(next);setFilter('all');setSource('all');setAssignee('all');setExpanded(null);setPublish(null);setReconcile(null);setCreating(false);setTitle('');setBody('')}
 return <>
  <Header title="Development workspace" description="Team tasks, discussions and GitHub synchronization" action={<button type="button" className="btn" disabled={busy||!available} onClick={()=>setCreating(v=>!v)} aria-expanded={creating}><Plus size={17}/>{t(kind==='issue'?'Новая задача':'Новое обсуждение')}</button>}/>
  <ErrorBanner text={error||remote.error||remote.value?.syncError||''}/>
  <Panel title="Repository · ZeroFantom/MysticEgo">
   <div className="workspace-repo-status"><span className="workspace-status-dot" data-online={remote.value?.connected===true}/><p>{t(remote.value?.connected?'GitHub connected · synchronization every two minutes':'Local workspace · GitHub not configured')} · {t(remote.value?.writesEnabled?'Publishing enabled':'Publishing disabled')}</p></div><small>{t('Последняя синхронизация')}: {remote.value?.lastSync?new Date(remote.value.lastSync).toLocaleString():'—'}</small>
   <a href="https://github.com/ZeroFantom/MysticEgo" target="_blank" rel="noreferrer">{t("Open GitHub")}</a>
   <div className="workspace-toolbar"><button type="button" className="btn secondary" disabled={busy} aria-pressed={kind==='issue'} onClick={()=>switchKind('issue')}><GitPullRequest size={16}/>{t('Tasks')}</button><button type="button" className="btn secondary" disabled={busy} aria-pressed={kind==='discussion'} onClick={()=>switchKind('discussion')}><MessageSquare size={16}/>{t('Discussions')}</button></div>
   {creating&&<form className="stack workspace-create" onSubmit={async e=>{e.preventDefault();if(!title.trim()||busy||remote.error)return;if(await action('',{kind,title:title.trim(),body})){setTitle('');setBody('');setCreating(false)}}}>
    <label>{t("Title")}<input required maxLength={200} value={title} onChange={e=>setTitle(e.target.value)}/></label>
    <label>{t("Description")}<textarea maxLength={16000} value={body} onChange={e=>setBody(e.target.value)}/></label>
    <div className="row-actions"><button className="btn" disabled={busy||!title.trim()||!available}>{t(kind==='issue'?'Создать локальную задачу':'Создать локальное обсуждение')}</button><button type="button" className="btn secondary" onClick={()=>setCreating(false)}>{t('Cancel')}</button></div>
   </form>}
  </Panel>
  <Panel title={t(kind==='issue'?'Task board':'Discussion board')}>
   <div className="workspace-summary">{['open','in-progress','closed'].map(status=><button type="button" key={status} className="workspace-count" aria-pressed={filter===status} onClick={()=>setFilter(filter===status?'all':status)}><small>{t(statusLabel(status))}</small><strong>{items.filter(x=>x.status===status).length}</strong></button>)}</div>
   <div className="workspace-toolbar workspace-filters"><label className="search"><Search size={16}/><input placeholder={t('Search')} value={search} onChange={e=>setSearch(e.target.value)}/></label><label>{t('Статус')}<select value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">{t('All statuses')}</option>{Object.entries(statuses).map(([key,label])=><option key={key} value={key}>{t(label)}</option>)}</select></label><label>{t('Источник')}<select value={source} onChange={e=>setSource(e.target.value)}><option value="all">{t('Все источники')}</option>{Object.entries(syncLabels).map(([key,label])=><option key={key} value={key}>{t(label)}</option>)}</select></label><label>{t('Исполнитель')}<select value={assignee} onChange={e=>setAssignee(e.target.value)}><option value="all">{t('Все исполнители')}</option><option value="unassigned">{t('Не назначен')}</option>{assignees.map(name=><option key={name}>{name}</option>)}</select></label><button type="button" className="btn secondary" onClick={remote.reload}><RefreshCw size={16}/>{t('Refresh')}</button>{kind==='issue'&&<button type="button" className="btn secondary" onClick={()=>setBoard(v=>!v)}>{board?<List size={16}/>:<LayoutGrid size={16}/>} {t(board?'List view':'Board view')}</button>}</div>
   <div className={kind==='issue'&&board?'workspace-board':'stack'}>{(kind==='issue'&&board?['open','in-progress','closed']:['all']).map(status=><section className="stack workspace-column" key={status}>{status!=='all'&&<h3>{t(statusLabel(status))} · {rows.filter(x=>x.status===status).length}</h3>}{rows.filter(x=>status==='all'||x.status===status).map(item=><article className="panel workspace-item" key={item.id}>
    <h3>{item.title}</h3><small>{t(statusLabel(item.status))} · {t(syncLabel(item.syncState))} · {new Date(item.updatedAt).toLocaleString()}</small>
    {item.body&&<details className="workspace-body"><summary>{t('Description')}</summary><p>{item.body}</p></details>}
    {(item.assignee||item.remoteAssignees?.length)?<p>{t('Исполнитель')}: {item.remoteAssignees?.join(', ')||item.assignee}</p>:null}
    {item.githubNumber&&<a href={'https://github.com/ZeroFantom/MysticEgo/'+(item.kind==='issue'?'issues':'discussions')+'/'+item.githubNumber} target="_blank" rel="noreferrer">GitHub #{item.githubNumber}</a>}
    <div className="actions">
     {(item.syncState==='local'&&available||item.syncState==='synced'&&writable)&&item.kind==='issue'&&item.status==='open'&&<button className="btn secondary" disabled={busy} onClick={()=>void action('/'+item.id+'/take')}>{t("Take task")}</button>}
     {(item.syncState==='local'&&available||item.syncState==='synced'&&writable)&&item.status==='in-progress'&&<><button className="btn secondary" disabled={busy} onClick={()=>void action('/'+item.id+'/release')}>{t("Release")}</button><button className="btn" disabled={busy} onClick={()=>void action('/'+item.id+'/complete')}>{t("Complete")}</button></>}
     {item.syncState==='local'&&writable&&<button className="btn secondary" disabled={busy} onClick={()=>{setCategory('');setPublish(item.id)}}>{t("Publish to GitHub")}</button>}
    </div>
    {publish===item.id&&<div className="workspace-confirm" role="alert"><p>{t("Publish this title and description to the configured GitHub repository? Check for private information first.")}</p>
     {item.kind==='discussion'&&<><ErrorBanner text={categories.error}/><label>{t("Discussion category")}<select value={category} onChange={e=>setCategory(e.target.value)}><option value="">{t("Select category")}</option>{categories.value?.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label></>}
     <button className="btn" disabled={busy||!writable||item.kind==='discussion'&&!category} onClick={()=>void action('/'+item.id+'/publish',{categoryId:category||null})}>{t("Confirm publication")}</button> <button className="btn secondary" onClick={()=>setPublish(null)}>{t("Cancel")}</button></div>}
    {item.syncState==='publishing'&&remote.value?.owner&&writable&&<button className="btn secondary" onClick={()=>{setNumber('');setReconcile(item.id)}}>{t("Reconcile publication")}</button>}
    {reconcile===item.id&&<div className="workspace-confirm" role="alert"><p>{t("Verify the exact title and body on GitHub before linking. No new remote item is created. Existing duplicate links require manual review.")}</p><label>{t("GitHub item number")}<input type="number" min={1} step={1} value={number} onChange={e=>setNumber(e.target.value)}/></label><button className="btn" disabled={busy||!writable||!Number.isSafeInteger(Number(number))||Number(number)<1} onClick={()=>void action('/'+item.id+'/reconcile',{number:Number(number),confirmed:true})}>{t("Confirm link")}</button><button className="btn secondary" onClick={()=>setReconcile(null)}>{t("Cancel")}</button></div>}
    <button type="button" className="btn secondary" aria-expanded={expanded===item.id} onClick={()=>setExpanded(expanded===item.id?null:item.id)}>{t(expanded===item.id?'Hide thread':'Open thread')}</button>
    {expanded===item.id&&<DiscussionThread item={item} writes={writable}/>}
   </article>)}</section>)}</div>
   {!rows.length&&<p>{t("No matching items.")}</p>}
  </Panel>
 </>;
}
