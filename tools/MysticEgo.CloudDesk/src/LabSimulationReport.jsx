import React,{useRef,useState,useEffect} from 'react';
import {MAX_REPORT_BYTES,parseLabReport} from './lab-report.mjs';
const labels={normal:'Штатный цикл','create-before':'Сбой до создания','create-after':'Потеря ответа после создания','inventory-partial':'Неполная инвентаризация','delete-before':'Сбой до удаления','delete-after':'Потеря ответа после удаления'};
const phases={cleaned:'Очищено (симуляция)','cleanup-pending':'Очистка не подтверждена',cleanup:'Очистка',running:'В работе',planned:'Запланировано'};
export default function LabSimulationReport({presetId}){
 const [report,setReport]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[all,setAll]=useState(false);
 const epoch=useRef(0),input=useRef(null);
 useEffect(()=>()=>{epoch.current++},[]);
 async function load(file){
  const gen=++epoch.current;setReport(null);setError('');setBusy(true);
  try{if(!file||file.size>MAX_REPORT_BYTES)throw Error('Размер отчёта превышает 1 МиБ.');
   const value=parseLabReport(await file.text());if(gen===epoch.current)setReport(value);
  }catch{if(gen===epoch.current)setError('Не удалось импортировать совместимый JSON-отчёт симуляции (до 1 МиБ).')}
  finally{if(gen===epoch.current)setBusy(false)}
 }
 const clear=()=>{epoch.current++;setReport(null);setError('');setBusy(false);if(input.current)input.current.value=''};
 const rows=report?.scenarios.filter(s=>all||s.presetId===presetId)??[];
 return <section className="lab-import-report">
  <div className="sectiontop"><h2>Отчёт симуляции</h2><span className="pill">Без реальной аренды</span></div>
  <p>Импортируйте распакованный lab-simulation-report.json из GitHub Actions. Проверяется формат и согласованность, но не подлинность источника. Отчёт не разрешает платное развёртывание.</p>
  <div className="actions"><button onClick={()=>input.current?.click()} disabled={busy}>{busy?'Чтение…':'Импортировать JSON'}</button><input ref={input} type="file" accept=".json,application/json" hidden onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void load(f)}}/>{(report||error||busy)&&<button onClick={clear}>Очистить отчёт</button>}</div>
  {error&&<p className="warning notice" role="alert">{error}</p>}
  {report&&<><div className="lab-costs" role="status"><div><small>Ожидания симуляции выполнены</small><strong>{report.passed} / {report.scenarios.length}</strong></div><div><small>Отклонения</small><strong>{report.failed}</strong></div><div><small>Проверки реальных сервисов</small><strong>Не запускались</strong></div></div>
  <label className="lab-report-filter"><input type="checkbox" checked={all} onChange={e=>setAll(e.target.checked)}/> Все пресеты и сценарии</label>
  <div className="lab-report-results">{rows.map(r=><details key={r.presetId+':'+r.scenario} className="lab-boundary"><summary><strong>{r.title} · {labels[r.scenario]}</strong><span>{r.expectedOutcomeMet?'Ожидание выполнено':'Отклонение'} · {phases[r.phase]}</span></summary>
  <p>Попытки: {r.attemptedRoles}/{r.plannedRoles} · известные ID: {r.knownResourceIds} · осталось: {r.remainingOwned} · неизвестно: {r.unresolvedRoles}. Чужой ресурс: {r.foreignPreserved?'сохранён':'не сохранён'}. Виртуальное время: {r.elapsedVirtualMs/1000} с. Ревизия: {r.anchoredRevision}/{r.revision}.</p>
  <div className="lab-table"><table><thead><tr><th>Роль</th><th>Состояние симуляции</th><th>ID</th></tr></thead><tbody>{r.roles.map(n=><tr key={n.role}><td>{n.role}</td><td>{n.state}</td><td>{n.simulatedId??'—'}</td></tr>)}</tbody></table></div>
  <p>Сервисы: {r.serviceChecks.length} не запускались. Физические проверки: {r.physicalChecks.length} не запускались. Условия допуска: {r.gates.length} не проверены.</p></details>)}</div></>}
 </section>
}
