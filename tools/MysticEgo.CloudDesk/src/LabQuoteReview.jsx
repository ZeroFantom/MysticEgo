import React,{useEffect,useRef,useState} from 'react';
import {quoteRequest,reviewQuote,MAX_QUOTE_BYTES,COST_LABELS} from './lab-quote.mjs';
const money=n=>(n/100).toLocaleString('ru-RU',{style:'currency',currency:'RUB'});
export default function LabQuoteReview({plan}){
 const [review,setReview]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[clock,setClock]=useState(Date.now);
 const epoch=useRef(0),file=useRef(null);
 useEffect(()=>{const timer=setInterval(()=>setClock(Date.now()),1000);return()=>{clearInterval(timer);epoch.current++}},[]);
 const expired=review&&Date.parse(review.expiresAt)<=clock;
 function exportRequest(){
  try{
   const request=quoteRequest(plan),url=URL.createObjectURL(new Blob([JSON.stringify(request,null,2)],{type:'application/json'}));
   const a=document.createElement('a');a.href=url;a.download='mysticego-'+plan.presetId+'-quote-request.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);setError('');
  }catch{setError('План не соответствует требованиям к составу сметы.')}
 }
 async function load(f){
  const gen=++epoch.current;setReview(null);setError('');setBusy(true);
  try{if(f.size>MAX_QUOTE_BYTES)throw Error();const v=reviewQuote(plan,await f.text());if(gen===epoch.current){setClock(Date.now());setReview(v)}}
  catch{if(gen===epoch.current)setError('Смета неполная, просроченная или не соответствует выбранному плану.')}
  finally{if(gen===epoch.current)setBusy(false)}
 }
 return <div className="lab-boundary"><h3>Запрос полной сметы</h3>
 <p>Скачайте точный состав стенда для расчёта провайдером. Нулевые статьи тоже требуют обоснования; резерв при задержке очистки не является лимитом списаний. Импорт — ручная сверка, не подтверждение Timeweb и не согласие на аренду.</p>
 <div className="actions"><button onClick={exportRequest}>Скачать запрос сметы</button><button disabled={busy} onClick={()=>file.current?.click()}>{busy?'Проверка…':'Импортировать ручную смету'}</button><input type="file" accept=".json,application/json" hidden ref={file} onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void load(f)}}/></div>
 {error&&<p role="alert" className="warning notice">{error}</p>}
 {review&&<><p role="status"><strong>{expired?'Срок сметы истёк':'Ручная смета · источник не проверен'}</strong> · {money(review.totalKopecks)} · до {new Date(review.expiresAt).toLocaleString('ru-RU')}</p><div className="lab-table"><table><thead><tr><th>Статья</th><th>Сумма</th><th>Основание</th></tr></thead><tbody>{review.lines.map(l=><tr key={l.category}><td>{COST_LABELS[l.category]}</td><td>{money(l.kopecks)}</td><td>{l.basis}</td></tr>)}</tbody></table></div><p>Реальный запуск запрещён.</p></>}
 </div>
}
