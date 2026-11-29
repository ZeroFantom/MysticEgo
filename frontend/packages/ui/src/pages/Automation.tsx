import {useMemo,useRef,useState,type FormEvent} from 'react';
import {FileUp,Play,Square,Plus,Trash2,Pencil} from 'lucide-react';
import type {DispatchResult} from '@mysticego/sdk';
import {useApp,useRemote} from '../app/context';
import {Header,Panel,ErrorBanner} from '../components/primitives';
import {ResultCard} from './CommandCenter';

import {scenarioFrom,canPlayScenario,operationKey,type Scenario,type Click} from '../app/commandWorkspace';
import {useLocale} from '../app/presentation';

export function AutomationPage(){
  const {api,mode}=useApp();
  const t=useLocale();
  const fileInput=useRef<HTMLInputElement>(null);
  const [editor,setEditor]=useState<Scenario|null>(null);
  const [editorError,setEditorError]=useState('');
  const runningTargets=useRef<string[]>([]);
  const canSave=['orchestra','global','local'].includes(mode);
  const agents=useRemote(()=>api.agents(),[api],5000);
  const nodes=useRemote(()=>api.request<{node:{id:string;name:string}}[]>('/managed/topology'),[api]);
  const saved=useRemote(()=>canSave?api.records('automations'):Promise.resolve([]),[api,canSave]);
  const [targets,setTargets]=useState<string[]|null>(null);
  const [raw,setRaw]=useState('');
  const [name,setName]=useState('');
  const [delay,setDelay]=useState(5);
  const [approval,setApproval]=useState('');
  const setConfirmed=(value:boolean)=>setApproval(value?approvalKey:'');
  const [running,setRunning]=useState(false);
  const [stopping,setStopping]=useState(false);
  const [results,setResults]=useState<Record<string,DispatchResult>>({});
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const selected=targets??(agents.value?.length===1&&agents.value[0].online?[agents.value[0].clientId]:[]);
  const parsed=useMemo(()=>{
    if(!raw.trim())return {scenario:null,error:''};
    try{return {scenario:scenarioFrom(raw),error:''}}catch(error){return {scenario:null,error:String(error)}}
  },[raw]);
  const maxMs=(parsed.scenario?.clicks.at(-1)?.atMs??0)+delay*1000;
  const approvalKey=operationKey(JSON.stringify(selected),'automation.play',{raw,delay});
  const confirmed=approval===approvalKey;
  const ready=!editor&&!agents.error&&canPlayScenario(parsed.scenario,selected,(agents.value??[]).filter(a=>a.online).map(a=>a.clientId),delay);
  function editClick(index:number,patch:Partial<Click>){setEditor(prev=>prev?{...prev,clicks:prev.clicks.map((c,i)=>i===index?{...c,...patch}:c)}:null);setEditorError('')}
  function applyEditor(){if(!editor)return;try{const next=scenarioFrom(JSON.stringify(editor));setRaw(JSON.stringify(next,null,2));setEditor(null);setEditorError('');setApproval('')}catch(e){setEditorError(String(e))}}
  const agentName=(id:string)=>nodes.value?.find(x=>x.node.id===id)?.node.name||agents.value?.find(x=>x.clientId===id)?.host||id.slice(0,12);
  async function upload(file?:File){
    if(!file)return;
    if(file.size>100000){setError('Размер сценария должен быть меньше 100 КиБ.');return}
    try{setRaw(await file.text());setName(file.name.replace(/\.json$/i,''));setConfirmed(false);setEditor(null);setError('')}catch(error){setError(String(error))}
  }
  async function save(){
    if(!parsed.scenario||!name.trim())return;
    try{await api.create('automations',{name:name.trim(),data:parsed.scenario});saved.reload();setMessage('Сценарий сохранён.')}
    catch(error){setError(String(error))}
  }
  async function play(event:FormEvent){
    event.preventDefault();
    if(!parsed.scenario||!confirmed||running||!ready)return;
    runningTargets.current=[...selected];setApproval('');
    setRunning(true);setResults({});setError('');
    try{
      const requests=await Promise.allSettled(runningTargets.current.map(async id=>{
        const result=await api.dispatch({targetId:id,commandId:'automation.play',rawArgs:JSON.stringify({...parsed.scenario,startDelayMs:delay*1000}),
          timeoutSeconds:Math.min(120,Math.max(15,Math.ceil(maxMs/1000)+5)),confirmedByHuman:true});
        setResults(current=>({...current,[id]:result}));
      }));
      const failed=requests.flatMap((x,index)=>x.status==='rejected'?[agentName(selected[index])+': '+String(x.reason)]:[]);
      if(failed.length)setError(failed.join(' · '));
    }finally{setRunning(false);setConfirmed(false);runningTargets.current=[]}
  }
  async function stop(){
    setStopping(true);
    try{
      const result=await Promise.allSettled(runningTargets.current.map(id=>api.dispatch({targetId:id,commandId:'automation.stop',timeoutSeconds:10})));
      const failed=result.filter(item=>item.status==='rejected'||!item.value.success).length;
      setMessage(failed?'Часть компьютеров не подтвердила остановку. На целевом ПК доступна клавиша Esc.':'Запрос остановки передан.');
    }finally{setStopping(false)}
  }
  return <>
    <Header title="Автоматизация" description="Запись, проверка и запуск сценариев кликов на Windows"/>
    <ErrorBanner text={error||agents.error}/>
    <div className="two-col operation-workspace">
      <Panel title="Сценарий">
        <div className="stack">
          <p className="footnote">Запишите клики в AuditDesktop и загрузите JSON. Для воспроизведения включите разрешение на выбранном компьютере и держите нужное приложение на переднем плане.</p>
          <div className="scenario-upload"><FileUp size={25} aria-hidden="true"/><div><strong>{t('Загрузить сценарий')}</strong><small>{name||'JSON · ≤ 100 KB'}</small></div><input ref={fileInput} type="file" accept=".json,application/json" hidden disabled={running} onChange={event=>{const file=event.target.files?.[0];event.target.value='';void upload(file)}}/><button type="button" className="btn secondary" disabled={running||!!editor} onClick={()=>fileInput.current?.click()}>{t('Выбрать файл')}</button></div>
          <div className="row-actions"><button type="button" className="btn secondary" disabled={running||!!editor} onClick={()=>{setEditor(parsed.scenario?JSON.parse(JSON.stringify(parsed.scenario)):{targetProcess:'',coordinateSpace:'client',clicks:[{x:0,y:0,atMs:0,button:'left'}]});setEditorError('');setApproval('')}}><Pencil size={16}/>{t('Визуальный редактор')}</button></div>
          {editor&&<section className="scenario-editor" aria-label={t('Визуальный редактор')}><label>{t('Целевой процесс')}<input value={editor.targetProcess} onChange={e=>setEditor({...editor,targetProcess:e.target.value})}/></label><label>{t('Система координат')}<select value={editor.coordinateSpace??'screen'} onChange={e=>setEditor({...editor,coordinateSpace:e.target.value==='client'?'client':'screen'})}><option value="client">{t('Область приложения')}</option><option value="screen">{t('Экран')}</option></select></label><div className="scenario-steps">{editor.clicks.map((click,i)=><div className="scenario-step" key={i}><strong>{i+1}</strong>{(['atMs','x','y'] as const).map(key=><label key={key}>{key==='atMs'?t('Время, мс'):key.toUpperCase()}<input type="number" step={1} min={key==='atMs'?0:undefined} max={key==='atMs'?110000:undefined} value={Number.isFinite(click[key])?click[key]:''} onChange={e=>editClick(i,{[key]:e.target.valueAsNumber})}/></label>)}<label>{t('Кнопка')}<select value={click.button} onChange={e=>editClick(i,{button:e.target.value==='right'?'right':'left'})}><option value="left">{t('Левая')}</option><option value="right">{t('Правая')}</option></select></label><button type="button" className="icon-btn danger" disabled={editor.clicks.length===1} aria-label={t('Удалить шаг')+' '+(i+1)} onClick={()=>setEditor({...editor,clicks:editor.clicks.filter((_,j)=>j!==i)})}><Trash2 size={15}/></button></div>)}</div>{editorError&&<ErrorBanner text={editorError}/>}<div className="row-actions"><button type="button" className="btn secondary" disabled={editor.clicks.length>=200} onClick={()=>setEditor({...editor,clicks:[...editor.clicks,{x:0,y:0,atMs:editor.clicks.at(-1)?.atMs??0,button:'left'}]})}><Plus size={15}/>{t('Добавить шаг')}</button><button type="button" className="btn" onClick={applyEditor}>{t('Применить')}</button><button type="button" className="btn secondary" onClick={()=>{setEditor(null);setEditorError('')}}>{t('Отмена')}</button></div></section>}
          {saved.value?.length? <label>Сохранённые сценарии<select defaultValue="" disabled={running||!!editor} onChange={event=>{const item=saved.value?.find(row=>row.id===event.target.value);if(item){setRaw(JSON.stringify(item.data,null,2));setName(item.name);setConfirmed(false)}}}>
            <option value="">Выберите сценарий</option>{saved.value.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>:null}
          <details><summary>Просмотреть или изменить JSON</summary><label>Содержимое<textarea rows={8} value={raw} disabled={running||!!editor} onChange={event=>{setRaw(event.target.value);setConfirmed(false)}}/></label></details>
          {parsed.error&&<ErrorBanner text={parsed.error}/>}
          {parsed.scenario&&<div className="scenario-preview"><strong>{parsed.scenario.targetProcess}</strong>
            <span>{parsed.scenario.clicks.length} кликов · {((parsed.scenario.clicks.at(-1)?.atMs??0)/1000).toFixed(1)} с</span>
            <div className="table-wrap"><table><thead><tr><th>Время</th><th>Точка</th><th>Кнопка</th></tr></thead>
              <tbody>{parsed.scenario.clicks.slice(0,12).map((click,index)=><tr key={index}><td>{click.atMs} мс</td><td>{click.x}, {click.y}</td><td>{click.button==='left'?'Левая':'Правая'}</td></tr>)}</tbody>
            </table></div>
          </div>}
          {canSave&&parsed.scenario&&!editor&&<div className="form-pair"><label>Название<input value={name} maxLength={160} onChange={event=>setName(event.target.value)}/></label>
            <button className="btn secondary" disabled={!name.trim()} onClick={()=>void save()}>Сохранить сценарий</button></div>}
        </div>
      </Panel>
      <Panel title="Запуск">
        <form className="stack" onSubmit={play}>
          <fieldset className="automation-targets"><legend>Компьютеры</legend>
            {agents.value?.map(agent=><label className="check-row" key={agent.clientId}><input type="checkbox" checked={selected.includes(agent.clientId)}
              disabled={!agent.online||running} onChange={event=>{setTargets(event.target.checked?[...selected,agent.clientId]:selected.filter(id=>id!==agent.clientId));setConfirmed(false)}}/>
              {agentName(agent.clientId)} <small>{agent.online?'в сети':'офлайн'}</small></label>)}
            {!agents.value?.length&&<p className="footnote">Ожидаем подключённых исполнителей.</p>}
          </fieldset>
          <label>Отсчёт перед запуском, секунд<input type="number" min={0} max={15} required value={delay} disabled={running} onChange={event=>{setDelay(Number(event.target.value));setApproval('')}}/></label>
          {maxMs>110000&&<p className="footnote">Уменьшите отсчёт или укоротите сценарий до 110 секунд.</p>}
          <label className="check-row"><input type="checkbox" checked={confirmed} disabled={running||!ready} onChange={event=>setConfirmed(event.target.checked)}/> Подтверждаю запуск на выбранных ПК</label>
          <div className="row-actions"><button className="btn" disabled={running||!confirmed||!ready}><Play size={16}/>{running?'Выполняется…':'Воспроизвести'}</button>
            {running&&<button className="btn secondary" type="button" disabled={stopping} onClick={()=>void stop()}><Square size={15}/> Остановить</button>}</div>
          <p className="footnote">Аварийная остановка на целевом ПК — клавиша Esc.</p>
          {message&&<span className="success" role="status">{message}</span>}
        </form>
        {Object.entries(results).map(([id,result])=><div key={id}><h3>{agentName(id)}</h3><ResultCard result={result}/></div>)}
      </Panel>
    </div>
  </>;
}
