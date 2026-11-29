import {ApiError} from '@mysticego/sdk';
import {createContext,useContext,useEffect,useRef,useState,type ReactNode} from 'react';
import {useApp} from './context';
import {useNoticeFeed} from './notifications';
import {OperationProgress,type Milestones} from '../components/OperationProgress';
import {useLocale,usePresentation} from './presentation';

export type UpdateTarget='orchestra'|'audit'|'both';
export type MaintenanceUpdate={state:string;release?:string;reason?:string;checkedAt:string;retryAfter?:number};
export type UpdateState={phase:string;protocol:number;current?:string;currentAudit?:string;maintenance?:MaintenanceUpdate;
  candidate?:{tag:string;digest:string};targets?:UpdateTarget[];message?:string;lastTarget?:UpdateTarget;progress?:Milestones|null};
type Request={tag:string;digest:string;target:UpdateTarget};
type Pending={tag:string;target:UpdateTarget;startedAt:number;previousFailure?:string};
export const targetLabel:Record<UpdateTarget,string>={orchestra:'Orchestra',audit:'Audit',both:'Orchestra + Audit'};
const timeout=20*60_000;
const updatePath='/orchestra/update';

export function updateInstalled(status:UpdateState,order:Pending){
  return (order.target==='audit'||status.current===order.tag)&&
    (order.target==='orchestra'||status.currentAudit===order.tag);
}
export function transientUpdateError(error:unknown){
  return error instanceof ApiError?[408,429,502,503,504].includes(error.status):
    error instanceof TypeError||error instanceof SyntaxError||error instanceof Error&&/тайм|timeout|время ожидания|отведённое время/i.test(error.message);
}
const Context=createContext<{pending:Pending|null;reloading:boolean;statusText:string;stopTracking:()=>void;approve:(request:Request,status:UpdateState,viaPlan?:boolean)=>Promise<void>}|null>(null);
export const useServerUpdate=()=>useContext(Context);

function UpdateTrackingDialog({pending,statusText,milestones,onClose}:{pending:Pending;statusText:string;milestones:Milestones|null;onClose:()=>void}){
  const t=useLocale(),{value}=usePresentation();
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const element=dialog.current;
    if(!element)return;
    if(!element.open)element.showModal();
    return()=>{if(element.open)element.close()};
  },[]);
  return <dialog ref={dialog} className="browser-consent update-tracking-dialog" aria-labelledby="update-tracking-title"
    onCancel={event=>{event.preventDefault();onClose()}}>
    <h2 id="update-tracking-title">{t('Обновление')} {targetLabel[pending.target]} · {pending.tag}</h2>
    <p role="status" aria-live="polite">{t(statusText)}</p>
    <OperationProgress running progress={milestones} label={statusText}/>
    <p>{t('Начато')}: {new Date(pending.startedAt).toLocaleTimeString(value.language)}. {t('Проверка до 20 минут.')}</p>
    <button className="btn secondary" type="button" onClick={onClose}>{t('Прекратить отслеживание (не отменяет установку)')}</button>
  </dialog>;
}

export function ServerUpdateProvider({children}:{children:ReactNode}){
  const {api,mode,preferenceScope}=useApp();
  const notify=useNoticeFeed()?.notify;
  const key='mysticego.server-update.'+preferenceScope;
  const [pending,setPending]=useState<Pending|null>(()=>{
    if(mode!=='orchestra')return null;
    try{
      const value=JSON.parse(sessionStorage.getItem(key)??'null') as Pending|null;
      return value&&Object.hasOwn(targetLabel,value.target)&&Date.now()-value.startedAt<timeout?value:null;
    }catch{return null}
  });
  const [reloading,setReloading]=useState(false);
  const [milestones,setMilestones]=useState<Milestones|null>(null);
  const [statusText,setStatusText]=useState('Проверяем состояние обновления.');
  const active=useRef(pending);
  function save(value:Pending|null){
    active.current=value;
    if(!value)setMilestones(null);
    setPending(value);
    try{if(value)sessionStorage.setItem(key,JSON.stringify(value));else sessionStorage.removeItem(key)}catch{}
  }
  async function approve(request:Request,status:UpdateState,viaPlan=false){
    if(active.current)return;
    const order={tag:request.tag,target:request.target,startedAt:Date.now(),
      previousFailure:status.phase==='failed'?status.message??'':undefined};
    setMilestones(null);setStatusText('Отправляем подтверждение релиза…');save(order);
    try{
      await api.request<void>(viaPlan?updatePath+'/plan':updatePath,{method:'POST',body:JSON.stringify({...request,confirmed:true,...(viaPlan?{action:'update'}:{})})});
      setStatusText('Запрос принят. Ожидаем службу обновления.');
      notify?.(`Обновление ${targetLabel[request.target]} до ${request.tag} принято.`,'info');
    }catch(error){
      if(active.current!==order)return;
      if(transientUpdateError(error)&&!(error instanceof ApiError&&error.status===503&&error.message.includes('не настроена'))){
        setStatusText('Сервер не ответил. Проверяем версию и состояние службы; повторная отправка не выполняется.');
        notify?.('Связь с сервером прервалась. Проверяем, было ли принято обновление.','warning');
        return;
      }
      save(null);
      throw error;
    }
  }
  useEffect(()=>{
    if(!pending)return;
    let canceled=false,progress=false;
    let timer:number;
    async function poll(order:Pending){
      if(Date.now()-order.startedAt>=timeout){
        setReloading(false);save(null);
        notify?.('Не удалось подтвердить итог обновления. Проверьте установленную версию и журнал службы.','warning');
        return;
      }
      try{
        const status=await api.request<UpdateState>(updatePath,{cache:'no-store'});
        if(canceled||active.current!==order)return;
        setMilestones(status.candidate?.tag===order.tag&&status.lastTarget===order.target&&['downloading','switching'].includes(status.phase)?status.progress??null:null);
        setStatusText(status.phase==='ready'?'Ожидаем службу обновления.':status.phase==='downloading'?'Загрузка и подготовка релиза':status.phase==='switching'?'Переключение версии':'Проверяем состояние обновления.');
        if(status.phase!=='switching'&&status.phase!=='downloading'&&updateInstalled(status,order)&&
          !(order.target!=='audit'&&status.maintenance?.release===order.tag&&status.maintenance.state==='repairing')){
          setMilestones(status.progress?.completed===status.progress?.total?status.progress??null:null);setReloading(true);setStatusText('Версия подтверждена. Перезагружаем интерфейс.');
          const maintenanceProblem=order.target!=='audit'&&status.maintenance&&['degraded','unavailable'].includes(status.maintenance.state);
          notify?.(`${targetLabel[order.target]} обновлён до ${order.tag}.`+(maintenanceProblem?' Служба обслуживания будет проверена повторно.':' Страница скоро перезагрузится.'),maintenanceProblem?'warning':'success');
          timer=window.setTimeout(()=>{
            save(null);
            window.location.reload();
          },4500);
          return;
        }
        if(status.candidate?.tag===order.tag&&['downloading','switching'].includes(status.phase))progress=true;
        const failure=status.phase==='failed'&&status.candidate?.tag===order.tag&&
          (!status.lastTarget||status.lastTarget===order.target)&&(progress||order.previousFailure!==(status.message??''));
        if(failure){
          save(null);
          notify?.(status.message||'Служба прервала обновление. Проверьте журнал на VPS.','error');
          return;
        }
      }catch(error){
        if(canceled||active.current!==order)return;
        if(!transientUpdateError(error)){
          save(null);
          notify?.(error instanceof Error?error.message:String(error),'error');
          return;
        }
        setStatusText('Сервер пока недоступен. Причина может быть вне обновления. Проверяем связь без повторной установки.');
      }
      if(!canceled&&active.current===order)timer=window.setTimeout(()=>void poll(order),3500);
    }
    timer=window.setTimeout(()=>void poll(pending),2000);
    return ()=>{canceled=true;window.clearTimeout(timer)};
  },[api,pending,notify,key]);
  return <Context.Provider value={{pending,reloading,approve,statusText,stopTracking:()=>{setReloading(false);save(null)}}}>{children}{pending&&<UpdateTrackingDialog pending={pending} statusText={statusText} milestones={milestones} onClose={()=>{setReloading(false);save(null)}}/>}</Context.Provider>;
}
