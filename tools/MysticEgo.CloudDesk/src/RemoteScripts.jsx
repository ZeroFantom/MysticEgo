import React,{useEffect,useRef,useState} from 'react';
import './remote-scripts.css';

export default function RemoteScripts({target,ready,busy}){
 const api=window.desk.remoteScripts;
 const [file,setFile]=useState(null),[args,setArgs]=useState([]),[seconds,setSeconds]=useState(900),[running,setRunning]=useState(false),[choosing,setChoosing]=useState(false);
 const [result,setResult]=useState(null),[error,setError]=useState(''),[stage,setStage]=useState(''),[stdout,setStdout]=useState(''),[stderr,setStderr]=useState('');
 const active=useRef(null);
 useEffect(()=>api?.onProgress(event=>{
   if(event.scriptId!==active.current)return;
   try{const p=JSON.parse(event.progress);if(p.kind==='stage')setStage(p.message);else if(p.kind==='stdout')setStdout(old=>(old+p.message).slice(0,262144));else if(p.kind==='stderr')setStderr(old=>(old+p.message).slice(0,262144));}catch{}
 }),[api]);
 async function choose(){
   setChoosing(true);setError('');
   try{const next=await api.choose();if(next){setFile(next);setResult(null);setStage('');setStdout('');setStderr('');}}catch(e){setError(e.message||String(e))}finally{setChoosing(false)}
 }
 async function execute(){
   if(!file||!ready||running||busy||choosing)return;
   setRunning(true);setResult(null);setError('');setStdout('');setStderr('');setStage('Ожидаем подтверждения запуска');active.current=file.id;
   try{const value=await api.run({...target,scriptId:file.id,arguments:args,timeoutSeconds:Number(seconds)});
     setResult(value);setStage('');setStdout(value.stdout??'');setStderr(value.stderr??'');
   }catch(e){setError(e.message||String(e));setStage('Результат не подтверждён. Проверьте VPS перед повторным запуском.');}
   finally{active.current=null;setRunning(false)}
 }
 if(!api)return null;
 const valid=Number.isInteger(Number(seconds))&&Number(seconds)>=30&&Number(seconds)<=1800&&args.every(a=>a.length<=512&&!/[\x00-\x1f\x7f-\x9f]/.test(a));
 const states={success:'Завершено',failed:'Ошибка выполнения',unknown:'Результат не подтверждён',cancelled:'Отменено до запуска'};
 return <section className="remote-scripts" aria-label="Запуск файла на VPS"><div className="sectiontop"><h2>Запуск файла на VPS</h2><span className={'pill '+(ready?'green':'')}>{ready?'SSH подтверждён':'Требуется SSH'}</span></div>
  <p>Выберите проверенный Bash (.sh) или Python (.py) скрипт на компьютере. Он выполнится с правами выбранного SSH-пользователя. Интерактивный ввод не поддерживается.</p>
  <div className="script-target"><small>Целевой сервер</small><strong>{target.user||'—'}@{target.host||'—'}:{target.port||'22'}</strong>{target.user==='root'&&<span className="warning">Полные права root</span>}</div>
  <button onClick={()=>void choose()} disabled={running||choosing||busy}>{choosing?'Выбираем…':'Выбрать файл'}</button>
  {file&&<><div className="script-file"><strong>{file.name}</strong><small>{file.size.toLocaleString('ru-RU')} байт · {file.name.toLowerCase().endsWith('.py')?'Python 3':'Bash'}</small><code>SHA-256: {file.sha256}</code></div>
    {file.crlf&&<p className="warning">Обнаружены окончания строк CRLF. Bash-скрипт может потребовать LF; байты файла не изменяются.</p>}
    <details><summary>Просмотреть исходный код{file.previewTruncated?' (первые 32 768 символов)':''}</summary><pre className="script-preview">{file.preview}</pre></details>
    <div className="script-options"><label>Лимит времени, сек<input type="number" min="30" max="1800" step="1" value={seconds} onChange={e=>setSeconds(e.target.value)} disabled={running}/></label>
      <div><label>Аргументы (каждый отдельно)</label>{args.map((arg,i)=><div className="script-arg" key={i}><input aria-label={'Аргумент '+(i+1)} value={arg} maxLength={512} disabled={running} onChange={e=>setArgs(old=>old.map((v,j)=>j===i?e.target.value:v))}/><button disabled={running} onClick={()=>setArgs(old=>old.filter((_,j)=>i!==j))}>Удалить</button></div>)}<button disabled={running||args.length>=20} onClick={()=>setArgs(old=>[...old,''])}>Добавить аргумент</button></div></div>
    <p>Не передавайте пароли и токены в аргументах. Вывод не сохраняется автоматически.</p>
    <button className="primary" disabled={!ready||busy||running||choosing||!valid} onClick={()=>void execute()}>{running?'Операция выполняется…':'Запустить на VPS'}</button>
  </>}
  {stage&&<p role="status">{stage}</p>}{running&&<progress aria-label="Выполнение скрипта; точный объём работы неизвестен"/>}
  {error&&<p role="alert" className="warning">{error}</p>}
  {result&&<div className="script-result" data-state={result.state}><strong>{states[result.state]??result.state}</strong>{result.exitCode!=null&&<span>Код SSH: {result.exitCode}</span>}{result.target&&<small>{result.target}:{result.port} · {result.name}</small>}{result.state==='unknown'&&<p>Проверьте состояние удалённого процесса перед повтором. Обрыв SSH или лимит времени не гарантирует остановку всех дочерних процессов.</p>}{result.truncated&&<small>Достигнут лимит отображения вывода.</small>}</div>}
  {(running||stdout||stderr||result&&result.state!=='cancelled')&&<div className="script-output-grid"><div><h3>stdout</h3><pre aria-label="Стандартный вывод">{stdout||'—'}</pre></div><div><h3>stderr</h3><pre aria-label="Ошибки">{stderr||'—'}</pre></div></div>}
 </section>
}
