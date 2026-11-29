import {useState,type FormEvent} from 'react';
import {Play,Plus,RefreshCw,Bookmark,Trash2,Pencil,Search} from 'lucide-react';
import type {Capability,DispatchResult} from '@mysticego/sdk';
import {useApp,useRemote} from '../app/context';
import {Panel,Header,ErrorBanner} from '../components/primitives';
import {useLocale} from '../app/presentation';
import {categoryLabels,commandCategory,commandLabel,commandGroups,operationKey} from '../app/commandWorkspace';
import {ResultCard} from './CommandCenter';

type PresetDefinition={commandId:string;rawArgs:string;description:string};
function parsePreset(data:unknown):PresetDefinition|null{
 if(!data||typeof data!=='object')return null;
 const value=data as Partial<PresetDefinition>;
 return typeof value.commandId==='string'&&value.commandId.length>0?{commandId:value.commandId,rawArgs:typeof value.rawArgs==='string'?value.rawArgs:'',description:typeof value.description==='string'?value.description:''}:null;
}
export function Presets(){
 const {api}=useApp(),t=useLocale();
 const saved=useRemote(()=>api.records('presets'),[api]);
 const agents=useRemote(()=>api.agents(),[api],5000,true);
 const catalog=useRemote(()=>api.request<Capability[]>('/commands/catalog'),[api]);
 const nodes=useRemote(()=>api.request<{node:{id:string;name:string}}[]>('/managed/topology'),[api]);
 const [target,setTarget]=useState(''),[name,setName]=useState(''),[command,setCommand]=useState('system.info'),[args,setArgs]=useState(''),[description,setDescription]=useState('');
 const [editing,setEditing]=useState(''),[query,setQuery]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[result,setResult]=useState<DispatchResult|null>(null);
 const [pendingDelete,setPendingDelete]=useState<{id:string;name:string}|null>(null);
 const [pending,setPending]=useState<{id:string;name:string;target:string;data:PresetDefinition;key:string}|null>(null);
 const online=!!target&&!agents.error&&agents.value?.some(a=>a.clientId===target&&a.online)===true;
 const choices=commandGroups(catalog.value??[],'',t);
 const agentName=(id:string)=>nodes.value?.find(row=>row.node.id===id)?.node.name||agents.value?.find(a=>a.clientId===id)?.host||id.slice(0,12);
 const rows=(saved.value??[]).flatMap(row=>{const data=parsePreset(row.data);if(!data)return [];const cap=catalog.value?.find(c=>c.id===data.commandId)??{id:data.commandId,displayName:data.commandId,description:data.description,category:''};return [{row,data,cap,category:commandCategory(cap)}]});
 const visible=rows.filter(({row,data,cap})=>[row.name,data.commandId,data.description,t(commandLabel(cap))].join(' ').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
 const pendingValid=!!pending&&pending.target===target&&online&&!saved.error&&rows.some(({row,data})=>row.id===pending.id&&operationKey(target,data.commandId,data)===pending.key);
 function reset(){setEditing('');setName('');setCommand('system.info');setArgs('');setDescription('')}
 function edit(id:string,data:PresetDefinition,title:string){setEditing(id);setName(title);setCommand(data.commandId);setArgs(data.rawArgs);setDescription(data.description);setPending(null);setPendingDelete(null)}
 async function add(e:FormEvent){
  e.preventDefault();if(busy||!name.trim()||!command.trim()||command.startsWith('automation.'))return;
  setBusy(true);setError('');setPending(null);setPendingDelete(null);
  try{const body={name:name.trim(),data:{commandId:command,rawArgs:args,description:description.trim()}};if(editing)await api.update('presets',editing,body);else await api.create('presets',body);saved.reload();reset()}
  catch(e){setError(String(e))}finally{setBusy(false)}
 }
 async function execute(){
  if(!pending||!pendingValid||busy)return;
  const selected=pending;setPending(null);setBusy(true);setError('');setResult(null);
  try{
   // Read live capability data for the exact approved target; API also enforces authorization.
   const [caps,latest]=await Promise.all([api.capabilities(selected.target),api.records('presets')]);
   const current=latest.find(row=>row.id===selected.id);const data=parsePreset(current?.data);
   if(!data||operationKey(selected.target,data.commandId,data)!==selected.key)throw Error(t('Пресет изменился. Повторите подтверждение.'));
   if(!caps.some(c=>c.id===selected.data.commandId)||selected.data.commandId.startsWith('automation.'))throw Error(t('У выбранного исполнителя эта команда недоступна.'));
   setResult(await api.dispatch({targetId:selected.target,commandId:selected.data.commandId,rawArgs:selected.data.rawArgs,confirmedByHuman:true,timeoutSeconds:30}));
  }catch(e){setError(String(e))}finally{setBusy(false)}
 }
 return <><Header title="Пресеты команд" description="Сохраняйте повторяющиеся операции и запускайте их на выбранном компьютере." action={<button type="button" className="btn secondary" disabled={busy} onClick={()=>{setPending(null);saved.reload();agents.reload();catalog.reload()}}><RefreshCw size={16}/> {t('Обновить')}</button>}/><ErrorBanner text={saved.error||agents.error||catalog.error||error}/>
 <div className="two-col operation-workspace">
 <Panel title="Сохранённые действия"><div className="stack"><label>{t('Компьютер-исполнитель')}<select disabled={busy} value={target} onChange={e=>{setTarget(e.target.value);setPending(null);setResult(null)}}><option value="">{t('Выберите агента')}</option>{agents.value?.map(a=><option key={a.clientId} value={a.clientId}>{agentName(a.clientId)} · {t(a.online?'в сети':'офлайн')}</option>)}</select></label>
 <label className="search"><Search size={16}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder={t('Найти команду')}/></label></div>
 {Object.keys(categoryLabels).filter(category=>visible.some(x=>x.category===category)).map(category=><section className="preset-group" key={category}><h3>{t(categoryLabels[category])}</h3><div className="preset-list">{visible.filter(x=>x.category===category).map(({row,data,cap})=><article className="preset-item" key={row.id}><Bookmark size={17} aria-hidden="true"/><div className="grow"><strong>{row.name}</strong><small>{t(commandLabel(cap))} · {data.commandId}</small>{data.description&&<small>{data.description}</small>}<small>{data.rawArgs}</small></div><div className="row-actions"><button type="button" className="btn tiny" disabled={busy||!online||!!saved.error||data.commandId.startsWith('automation.')} onClick={()=>{setPendingDelete(null);setPending({id:row.id,name:row.name,target,data,key:operationKey(target,data.commandId,data)})}}><Play size={13}/>{t('Запуск')}</button><button type="button" className="icon-btn" disabled={busy} title={t('Редактировать')} aria-label={t('Редактировать')} onClick={()=>edit(row.id,data,row.name)}><Pencil size={15}/></button><button type="button" className="icon-btn danger" disabled={busy} title={t('Удалить пресет')} aria-label={t('Удалить пресет')} onClick={()=>{setPending(null);setPendingDelete({id:row.id,name:row.name})}}><Trash2 size={15}/></button></div></article>)}</div></section>)}
 {!visible.length&&<p className="footnote" role="status">{t('Команды не найдены')}</p>}
 {pendingDelete&&<section className="preset-confirmation" aria-label={t('Удалить пресет')}><h3>{t('Удалить пресет')}?</h3><p>{pendingDelete.name}</p><div className="row-actions"><button type="button" className="btn danger" disabled={busy||!!saved.error||!rows.some(x=>x.row.id===pendingDelete.id)} onClick={async()=>{const id=pendingDelete.id;setBusy(true);setPendingDelete(null);setError('');try{await api.remove('presets',id);saved.reload();if(editing===id)reset()}catch(e){setError(String(e))}finally{setBusy(false)}}}>{t('Удалить')}</button><button type="button" className="btn secondary" onClick={()=>setPendingDelete(null)}>{t('Отмена')}</button></div></section>}
 {pending&&<section className="preset-confirmation" aria-label={t('Требует подтверждения')}><h3>{t('Требует подтверждения')}</h3><p>{pending.name} → {agentName(pending.target)}</p><code>{pending.data.commandId}</code><pre className="output">{pending.data.rawArgs||'—'}</pre><div className="row-actions"><button type="button" className="btn" disabled={!pendingValid||busy} onClick={()=>void execute()}>{t('Подтвердить запуск')}</button><button type="button" className="btn secondary" onClick={()=>setPending(null)}>{t('Отмена')}</button></div></section>}
 {result&&<ResultCard key={result.executionId} result={result}/>}</Panel>
 <Panel title={editing?t('Редактировать пресет'):t('Новый пресет')}><form className="stack" onSubmit={add}><label>{t('Название')}<input required maxLength={160} value={name} disabled={busy} onChange={e=>setName(e.target.value)}/></label><label>{t('Команда')}<select required value={command} disabled={busy} onChange={e=>setCommand(e.target.value)}>{!choices.some(g=>g.commands.some(c=>c.id===command))&&<option value={command}>{command}</option>}{choices.map(g=><optgroup key={g.category} label={t(categoryLabels[g.category])}>{g.commands.map(c=><option key={c.id} value={c.id}>{t(commandLabel(c))} · {c.id}</option>)}</optgroup>)}</select></label><label>{t('Описание')}<textarea rows={2} maxLength={1000} value={description} disabled={busy} onChange={e=>setDescription(e.target.value)}/></label><label>{t('Аргументы')}<textarea rows={4} value={args} disabled={busy} onChange={e=>setArgs(e.target.value)}/></label><div className="row-actions"><button className="btn" disabled={busy||!name.trim()||!command||command.startsWith('automation.')}><Plus size={16}/>{t('Сохранить пресет')}</button>{editing&&<button type="button" className="btn secondary" disabled={busy} onClick={reset}>{t('Отмена')}</button>}</div></form><p className="footnote">{t('Пресет хранит идентификатор команды и аргументы. Выполняется через авторизованный API.')}</p></Panel></div></>;
}
