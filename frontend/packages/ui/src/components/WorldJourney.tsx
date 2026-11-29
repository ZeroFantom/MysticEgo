import {useEffect,useState} from 'react';
import {BookOpen,Compass,ScrollText,Users} from 'lucide-react';
import './world-journey.css';
export type QuestView={title:string;state:string;kind:'individual'|'collective';contributions:number|null;members:number|null;contributed:boolean|null;questId:string;actions:string[]};
export type Journey={era:string|null;tick:number;revision:number;quests:QuestView[];events:{title:string;phase:string}[];
  chronicle:{sequence:number;tick:number;title:string;outcome:string}[]};
export type WorldRead={snapshotAvailable:boolean;freshForSeconds:number;presence?:{embodiment:string|null;area:string|null}|null;journey?:Journey|null;questActionsAvailable?:boolean};
const states:Record<string,string>={offered:'Предложено',recruiting:'Сбор отряда',active:'В процессе',objectivereached:'Цель достигнута',completed:'Завершено',cancelled:'Отменено',expired:'Истекло',resolved:'Разрешено',passage_closed:'Переход закрыт',passage_restored_by_players:'Переход восстановлен игроками',restriction_expired:'Ограничение завершилось'};
const label=(s:unknown,max=100)=>typeof s==='string'&&s.length>0&&s.length<=max;
const actionLabels:Record<string,string>={accept:'Принять',complete:'Завершить',cancel:'Отказаться'};
const integer=(n:unknown)=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
export function validJourney(value:unknown):value is Journey {
  if(!value||typeof value!=='object')return false;
  const j=value as Partial<Journey>;
  return (j.era===null||label(j.era))&&integer(j.tick)&&integer(j.revision)&&Array.isArray(j.quests)&&j.quests.length<=20&&
    j.quests.every(q=>q&&label(q.title)&&typeof q.questId==='string'&&/^[0-9a-f-]{36}$/i.test(q.questId)&&
      Array.isArray(q.actions)&&q.actions.length<=3&&q.actions.every(x=>['accept','complete','cancel'].includes(x))&&['offered','recruiting','active','objectivereached','completed','cancelled','expired'].includes(q.state)&&
      (q.kind==='individual'?q.contributions===null&&q.members===null&&q.contributed===null:
        q.kind==='collective'&&typeof q.members==='number'&&Number.isInteger(q.members)&&q.members>=2&&q.members<=8&&
        typeof q.contributions==='number'&&Number.isInteger(q.contributions)&&q.contributions>=0&&q.contributions<=q.members&&typeof q.contributed==='boolean'))&&
    Array.isArray(j.events)&&j.events.length<=20&&j.events.every(e=>e&&label(e.title)&&['active','resolved','expired'].includes(e.phase))&&
    Array.isArray(j.chronicle)&&j.chronicle.length<=8&&j.chronicle.every(e=>e&&integer(e.sequence)&&integer(e.tick)&&label(e.title)&&
      ['passage_closed','passage_restored_by_players','restriction_expired'].includes(e.outcome));
}
export function WorldJourneyPanel({data,onAction}:{data?:WorldRead|null;onAction?:(quest:QuestView,revision:number,action:string)=>Promise<void>}){
  const [visible,setVisible]=useState(false);
  const [busy,setBusy]=useState(false);const [error,setError]=useState('');
  useEffect(()=>{
    setVisible(Boolean(data?.snapshotAvailable&&data.freshForSeconds>0&&data.freshForSeconds<=15&&!document.hidden));
    const timer=window.setTimeout(()=>setVisible(false),Math.max(0,Math.min(15,data?.freshForSeconds??0))*1000);
    const hide=()=>{if(document.hidden)setVisible(false)};
    document.addEventListener('visibilitychange',hide);
    return()=>{window.clearTimeout(timer);document.removeEventListener('visibilitychange',hide)};
  },[data]);
  if(!data?.snapshotAvailable||!visible)return <p className="journey-muted">Актуальный снимок мира недоступен. Обновите данные; игровое состояние не сброшено.</p>;
  const j=data.journey;
  if(!j||!validJourney(j))return <p className="journey-muted">Активное воплощение или история мира пока не подтверждены.</p>;
  async function act(q:QuestView,action:string){
    if(!onAction||busy||!visible||!j||!data?.questActionsAvailable)return;
    if(action==='cancel'&&!window.confirm('Отказаться от задания? Повторное получение может быть недоступно.'))return;
    setBusy(true);setError('');
    try{await onAction(q,j.revision,action);setVisible(false)}
    catch{setError('Действие не подтверждено. Обновите профиль перед повторной попыткой.')}
    finally{setBusy(false)}
  }
  return <div className="journey-panel">
    <header className="journey-header"><Compass size={24}/><div><strong>{j.era??'Текущая эпоха не объявлена'}</strong>
      <small>{data.presence?.area??'Область не опубликована'} · такт {j.tick}</small></div></header>
    <section><h3><ScrollText size={18}/> Мои задания</h3>{j.quests.length===0?<p className="journey-muted">Заданий нет.</p>:
      j.quests.map(q=><article className="journey-row journey-quest" data-state={q.state} key={q.questId}><div><strong>{q.title}</strong><small>{q.kind==='collective'?'Коллективное':'Индивидуальное'} · {states[q.state]}</small>
        {data.questActionsAvailable&&onAction&&q.actions.length>0&&<div className="journey-actions">{q.actions.map(action=><button type="button" key={action} className="btn secondary" disabled={busy} onClick={()=>void act(q,action)}>{actionLabels[action]}</button>)}</div>}</div>
        {q.kind==='collective'&&<div className="journey-contribution"><Users size={16}/><span>{q.contributions}/{q.members}</span><progress max={q.members??1} value={q.contributions??0} aria-label="Вклад участников"/><small>{q.contributed?'Вклад учтён':'Вклад не учтён'}</small></div>}</article>)}</section>
    <section><h3><Compass size={18}/> События мира</h3>{j.events.length===0?<p className="journey-muted">Нет опубликованных событий.</p>:j.events.map((e,i)=><article className="journey-row" key={i}><strong>{e.title}</strong><small>{states[e.phase]}</small></article>)}</section>
    <section><h3><BookOpen size={18}/> Летопись</h3>{j.chronicle.length===0?<p className="journey-muted">Записей пока нет.</p>:j.chronicle.map(e=><article className="journey-row" key={e.sequence}><div><strong>{e.title}</strong><small>{states[e.outcome]}</small></div><small>Такт {e.tick}</small></article>)}</section>
    {error&&<p role="alert" className="journey-muted">{error}</p>}
    <p className="journey-muted">{data.questActionsAvailable&&onAction?'Действия проверяет игровой сервер. Для изменения состояния нужна свежая ревизия.':'Снимок только для просмотра. Изменения выполняет игровой сервер.'}</p>
  </div>;
}
