import {useMemo,useState,type FormEvent} from 'react';
import {useSearchParams} from 'react-router-dom';
import {Activity,Bookmark,CheckCircle2,CircleAlert,Clipboard,Play,Search,Sparkles,Monitor,Cpu,Network,Volume2,Palette,Plug,Smartphone,AppWindow} from 'lucide-react';
import type {Capability,DispatchResult,Parameter} from '@mysticego/sdk';
import {useApp,useRemote} from '../app/context';
import {Panel,Header,ErrorBanner,Badge} from '../components/primitives';
import {useLocale} from '../app/presentation';
import {browserKind} from '../app/browserPolicy';
import {RgbControls,RgbOverview} from '../components/RgbControls';
import {readRgbStatus,rgbSetArguments,categoryLabels,commandLabel,commandGroups,requiresApproval,operationKey} from '../app/commandWorkspace';

const presetDefaults=[
  {id:'computer',name:'Сведения о ПК',commandId:'system.info',rawArgs:''},
  {id:'health',name:'Проверка ресурсов',commandId:'system.details',rawArgs:''},
  {id:'integrations',name:'Проверка интеграций',commandId:'integrations.status',rawArgs:''},
  {id:'network',name:'Сетевые адаптеры',commandId:'network.interfaces',rawArgs:''},
  {id:'lighting',name:'Состояние подсветки',commandId:'rgb.status',rawArgs:''}
];
const commandIcons={system:Monitor,process:Cpu,app:AppWindow,network:Network,audio:Volume2,rgb:Palette,integrations:Plug,mobile:Smartphone,other:Activity};
const resultLabels:Record<string,string>={host:'Компьютер',os:'Операционная система',version:'Версия',processors:'Процессоры',uptime:'Время работы',
  platform:'Платформа',name:'Название',available:'Доступен',total:'Всего',free:'Свободно',used:'Используется',duration:'Длительность',clicks:'Клики'};

function JsonCards({value,depth=0}:{value:unknown;depth?:number}){
  if(value===null||value===undefined)return <span className="muted">—</span>;
  if(typeof value==='boolean')return <Badge ok={value} text={value?'Да':'Нет'}/>;
  if(typeof value!=='object')return <span className="json-leaf">{String(value)}</span>;
  if(depth>=5)return <span className="muted">Подробнее в JSON</span>;
  if(Array.isArray(value)){
    if(!value.length)return <span className="muted">Список пуст</span>;
    const visible=value.slice(0,40);
    return <div className="json-array">{visible.map((item,index)=><div className="json-item" key={index}><JsonCards value={item} depth={depth+1}/></div>)}
      {visible.length<value.length&&<p className="footnote">Показано {visible.length} из {value.length}. Полный список доступен в JSON.</p>}</div>;
  }
  return <dl className="json-fields">{Object.entries(value).map(([key,child])=><div key={key}><dt>{resultLabels[key]??key}</dt><dd><JsonCards value={child} depth={depth+1}/></dd></div>)}</dl>;
}

export function ResultCard({result}:{result:DispatchResult}){
  const [copy,setCopy]=useState(false);
  const formatted=JSON.stringify(result,null,2);
  const rgb=result.commandId==='rgb.status'?readRgbStatus(result.structuredOutput):null;
  const Icon=result.success?CheckCircle2:CircleAlert;
  return <section className={'result-card '+(result.success?'':'result-error')} aria-label="Результат команды">
    <div className="result-heading"><Icon size={21}/><div><strong>{result.success?'Выполнено':'Ошибка выполнения'}</strong>
      <small>{[result.commandId,result.duration].filter(Boolean).join(' · ')}</small></div>
      <button type="button" className="icon-btn" aria-label="Копировать JSON" title={copy?'Скопировано':'Копировать JSON'} onClick={async()=>{try{await navigator.clipboard.writeText(formatted);setCopy(true)}catch{setCopy(false)}}}>{copy?<CheckCircle2 size={17}/>:<Clipboard size={17}/>}</button></div>
    {result.output&&<p className="result-text">{result.output}</p>}
    {result.errorMessage&&<p className="result-text">{result.errorMessage}</p>}
    {result.errorCode&&<code>{result.errorCode}</code>}
    {rgb?<RgbOverview status={rgb}/>:result.structuredOutput!==null&&result.structuredOutput!==undefined&&<JsonCards value={result.structuredOutput}/>}
    <details className="result-json"><summary>Исходный JSON</summary><pre className="output">{formatted}</pre></details>
  </section>;
}

function Argument({param,value,onChange}:{param:Parameter;value:string;onChange:(value:string)=>void}){
  const label=param.description||param.name;
  return <label>{label}{
    param.values?.length?<select value={value} required={param.required} onChange={event=>onChange(event.target.value)}>
      <option value="">Выберите значение</option>{param.values.map(item=><option key={item} value={item}>{item}</option>)}
    </select>:param.format==='color'?<div className="color-input">
      <input type="color" aria-label="Палитра" value={/^#[\da-f]{6}$/i.test(value)?value:'#8b5cf6'} onChange={event=>onChange(event.target.value)}/>
      <input type="text" aria-label="HEX-цвет" value={value} required={param.required} pattern="#?[0-9A-Fa-f]{6}" onChange={event=>onChange(event.target.value)}/>
    </div>:param.format==='json'?<textarea value={value} rows={5} required={param.required} onChange={event=>onChange(event.target.value)} placeholder={param.example}/>:
      param.clrType==='System.Boolean'?<select value={value} onChange={event=>onChange(event.target.value)}><option value="">По умолчанию</option><option value="true">Да</option><option value="false">Нет</option></select>:
      <input type={/Int|Double|Decimal|Single/.test(param.clrType)?'number':'text'} step="any" value={value} required={param.required} onChange={event=>onChange(event.target.value)} placeholder={param.example}/>
  }</label>;
}

export function CommandCenter(){
  const {api,mode,preferenceScope}=useApp();
  const android=browserKind()==='android';
  const t=useLocale();
  const [params]=useSearchParams();
  const agents=useRemote(()=>api.agents(),[api],5000,true);
  const nodes=useRemote(()=>api.request<{node:{id:string;name:string}}[]>('/managed/topology'),[api]);
  const catalog=useRemote(()=>api.request<Capability[]>('/commands/catalog'),[api]);
  const saved=useRemote(()=>['agent','audit'].includes(mode)?Promise.resolve([]):api.records('presets'),[api,mode]);
  const [target,setTarget]=useState(params.get('target')??'');
  const effective=target||(agents.value?.length===1?agents.value[0].clientId:'');
  const [id,setId]=useState('system.info');
  const [query,setQuery]=useState('');
  const [values,setValues]=useState<Record<string,string>>({});
  const [presetName,setPresetName]=useState('');
  const [result,setResult]=useState<DispatchResult|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [approval,setApproval]=useState('');
  const [onlyAvailable,setOnlyAvailable]=useState(false);
  const setConfirmed=(value:boolean)=>setApproval(value?approvalKey:'');
  const agent=agents.value?.find(a=>a.clientId===effective);
  const targetSession=JSON.stringify([preferenceScope,effective,agent?.connectionId]);
  const capabilities=useRemote(async()=>({
    targetSession,items:effective?await api.capabilities(effective):[]
  }),[api,targetSession]);
  const activeCapabilities=capabilities.value?.targetSession===targetSession?capabilities.value.items:null;
  const commands=useMemo(()=>{
    const byId=new Map((catalog.value??[]).map(command=>[command.id,command]));
    for(const command of activeCapabilities??[]){
      const source=byId.get(command.id);
      byId.set(command.id,{...command,parameters:command.parameters?.length?command.parameters:source?.parameters??[]})
    }
    return Array.from(byId.values()).filter(x=>!x.id.startsWith('automation.')&&!(android&&x.id==='rgb.set'));
  },[catalog.value,activeCapabilities,android]);
  const current=commands.find(command=>command.id===id);
  const fields=current?.parameters??[];
  const supported=activeCapabilities?.some(command=>command.id===id)===true;
  const needsConfirm=!!current&&requiresApproval(current);
  const online=!!agent?.online&&!agents.error;
  const availableIds=new Set((activeCapabilities??[]).map(c=>c.id));
  const editingRgb=id==='rgb.set';
  const ready=!!effective&&online&&supported&&!capabilities.loading&&!capabilities.error;
  // A device key belongs to one agent session. Drop delayed responses on reconnect or account change.
  const scanKey=editingRgb&&!android&&ready&&availableIds.has('rgb.status')
    ?targetSession:null;
  const inventory=useRemote(async()=>{
    if(!scanKey)return null;
    const reply=await api.dispatch({targetId:effective,commandId:'rgb.status',confirmedByHuman:false,timeoutSeconds:15});
    if(!reply.success)throw Error(reply.errorMessage||'Не удалось проверить OpenRGB.');
    const status=readRgbStatus(reply.structuredOutput);
    if(!status)throw Error('Обновите Agent для выбора устройства и зоны OpenRGB.');
    return {scanKey,status,executionId:reply.executionId};
  },[api,scanKey]);
  const scan=scanKey&&inventory.value?.scanKey===scanKey&&!inventory.loading?inventory.value:null;
  const args=editingRgb?rgbSetArguments(scan?.status??null,values):argumentsFor();
  const approvalKey=operationKey(effective,id,editingRgb?[scanKey,scan?.executionId,args]:args);
  const confirmed=approval===approvalKey;
  const canRun=!busy&&ready&&!!args&&(!needsConfirm||confirmed);
  const groups=commandGroups(onlyAvailable?commands.filter(c=>availableIds.has(c.id)):commands,query,t);
  const presets=[...presetDefaults,...(saved.value??[]).flatMap(row=>{
    const data=row.data as {commandId?:string;rawArgs?:string}|null;
    return data?.commandId&&data.commandId!=='rgb.set'?[{id:row.id,name:row.name,commandId:data.commandId,rawArgs:data.rawArgs??''}]:[];
  })];
  function pick(commandId:string,raw?:string){
    setId(commandId);setResult(null);setConfirmed(false);setError('');
    const parameters=commands.find(c=>c.id===commandId)?.parameters??[];
    if(raw!==undefined&&parameters.length>1){try{const parsed=JSON.parse(raw);if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Error();const mapped:Record<string,string>={};for(const field of parameters){const value=parsed[field.name];if(value!==undefined&&value!==null)mapped[field.name]=typeof value==='object'?JSON.stringify(value):String(value)}setValues(mapped);return}catch{setError(t('Не удалось прочитать параметры пресета.'));setValues({});return}}
    setValues(raw===undefined?{}:{_raw:raw});
  }
  function argumentsFor(){
    const inputs=fields.map(field=>[field,values[field.name]??values._raw??field.default??''] as const);
    const namedArgs=Object.fromEntries(inputs.filter(([,value])=>value!=='').map(([field,value])=>
      [field.name,/Int|Double|Decimal|Single/.test(field.clrType)?Number(value):field.clrType==='System.Boolean'?value==='true':value]));
    const rawArgs=inputs.length>1?JSON.stringify(namedArgs):inputs[0]?.[1]??values._raw??'';
    return {rawArgs,namedArgs};
  }
  async function execute(event:FormEvent){
    event.preventDefault();if(!canRun||!args)return;setError('');setResult(null);setBusy(true);setApproval('');
    try{setResult(await api.dispatch({targetId:effective,commandId:id,...args,confirmedByHuman:confirmed,timeoutSeconds:45}))}
    catch(error){setError(String(error))}
    finally{
      setBusy(false);
      if(editingRgb){
        if(values.color==='restore')setValues({...values,color:'#8B5CF6'});
        inventory.reload();
      }
    }
  }
  async function save(){
    if(editingRgb)return;
    setError('');
    try{await api.create('presets',{name:presetName.trim(),data:{commandId:id,rawArgs:argumentsFor().rawArgs}});setPresetName('');saved.reload()}
    catch(error){setError(String(error))}
  }
  return <><Header title="Быстрые команды" description="Выберите компьютер и действие из каталога возможностей."/>
    <ErrorBanner text={error||agents.error||catalog.error}/>
    <div className="command-layout orchestra-commands">
      <div>
        <Panel title="Каталог команд" aside={<Sparkles size={18}/>}>
          <label className="search"><Search size={16}/><input value={query} placeholder={t('Найти команду')} onChange={event=>setQuery(event.target.value)}/></label>
          <div className="command-filter-line"><span>{groups.reduce((n,g)=>n+g.commands.length,0)} / {commands.length}</span><label className="check-row"><input type="checkbox" checked={onlyAvailable} disabled={!effective||capabilities.loading||!!capabilities.error} onChange={e=>setOnlyAvailable(e.target.checked)}/>{t('Только доступные')}</label></div>
          <div className="command-groups">{groups.map(group=>{const Icon=commandIcons[group.category as keyof typeof commandIcons]??Activity;return <section className="command-group" key={group.category}><h3><Icon size={17}/>{t(categoryLabels[group.category])}<small>{group.commands.length}</small></h3><div className="command-group-grid">{group.commands.map(command=><button type="button" aria-pressed={command.id===id} className={'example-card '+(command.id===id?'selected':'')} key={command.id} disabled={busy} onClick={()=>pick(command.id)}><span className="example-icon"><Icon size={18}/></span><span className="command-item-copy"><strong>{t(commandLabel(command))}</strong><small>{command.id}</small>{command.description&&<span className="command-description">{t(command.description)}</span>}{effective&&!capabilities.loading&&!capabilities.error&&<small className="command-availability">{availableIds.has(command.id)?t('Доступен'):t('Недоступен')}</small>}{requiresApproval(command)&&<small className="command-approval">{t('Требует подтверждения')}</small>}</span></button>)}</div></section>})}
          {!groups.length&&<p className="footnote" role="status">{t('Команды не найдены')}</p>}</div>
        </Panel>
        <Panel title="Пресеты"><div className="preset-buttons">{presets.map(preset=><button className="btn secondary" key={preset.id} disabled={busy} onClick={()=>pick(preset.commandId,preset.rawArgs)}>
          <Bookmark size={14}/>{t(preset.name)}</button>)}</div></Panel>
      </div>
      <Panel title={current?t(commandLabel(current)):t('Параметры команды')}>
        <form className="stack" onSubmit={execute}>
          <label>Исполнитель<select value={effective} disabled={busy} onChange={event=>{setTarget(event.target.value);if(editingRgb)setValues({});setConfirmed(false);setResult(null)}} required>
            <option value="">Выберите компьютер</option>{agents.value?.map(agent=><option key={agent.clientId} value={agent.clientId}>
              {(nodes.value?.find(row=>row.node.id===agent.clientId)?.node.name||agent.host||agent.clientId.slice(0,12))+' · '+(agent.online?'в сети':'офлайн')}</option>)}
          </select></label>
          {current?.description&&<p className="footnote">{t(current.description)}</p>}
          {editingRgb&&ready&&(scanKey?<div className="stack">
            <button type="button" className="btn secondary" disabled={busy||inventory.loading} onClick={()=>{setApproval('');setValues({});setResult(null);inventory.reload()}}>
              {inventory.loading?'Ищем устройства…':'Обновить список зон'}</button>
            {inventory.error&&<ErrorBanner text={inventory.error}/>}
            {scan&&<RgbControls status={scan.status} values={values} disabled={busy} onChange={next=>{setApproval('');setValues(next);setResult(null)}}/>}
          </div>:<p className="footnote">Для выбора зоны нужна команда rgb.status.</p>)}
          {!editingRgb&&fields.map(field=><Argument key={field.name} param={field} value={values[field.name]??values._raw??field.default??''}
            onChange={value=>{setApproval('');setValues(current=>({...current,[field.name]:value}))}}/>)}
          {!editingRgb&&current&&fields.length===0&&<p className="footnote">Команда запускается без аргументов.</p>}
          {effective&&!capabilities.loading&&!supported&&<p className="footnote">У выбранного исполнителя эта команда недоступна.</p>}
          {capabilities.error&&<ErrorBanner text={capabilities.error}/>}
          {needsConfirm&&<label className="check-row"><input type="checkbox" checked={confirmed} disabled={busy||!args} onChange={event=>setConfirmed(event.target.checked)}/> Подтверждаю изменение на выбранном компьютере</label>}
          <button className="btn" disabled={!canRun}><Play size={16}/>{busy?'Выполняется…':'Выполнить'}</button>
        </form>
        {!editingRgb&&!['agent','audit'].includes(mode)&&current&&<details className="command-preset-save"><summary>Сохранить как пресет</summary>
          <div className="row-actions"><input value={presetName} maxLength={160} onChange={event=>setPresetName(event.target.value)} placeholder="Название пресета"/>
            <button className="btn secondary" disabled={!presetName.trim()} onClick={()=>void save()}>Сохранить</button></div>
        </details>}
        {result&&<ResultCard key={result.executionId} result={result}/>}
      </Panel>
    </div>
  </>;
}
