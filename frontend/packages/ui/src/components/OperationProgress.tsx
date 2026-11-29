import {useLocale,usePresentation} from '../app/presentation';
import './operation-progress.css';
export type Milestones={completed:number;total:number;stage:string};
const stages:Record<string,string>={preflight:'Предварительная проверка',download:'Загрузка архива',verify:'Проверка архива',prepare:'Подготовка файлов',switch:'Переключение версии',health:'Проверка работоспособности',verified:'Проверено', 'remote-execution':'Ожидаем завершения установки на сервере.'};
export function OperationProgress({running,progress,label}:{running:boolean;progress?:Milestones|null;label:string}){
 const t=useLocale(),{value}=usePresentation();
 const valid=progress&&Number.isSafeInteger(progress.total)&&progress.total>0&&Number.isSafeInteger(progress.completed)&&progress.completed>=0&&progress.completed<=progress.total;
 const count=valid?new Intl.NumberFormat(value.language).format(progress.completed)+' / '+new Intl.NumberFormat(value.language).format(progress.total):null;
 return <div className="operation-progress"><div><strong>{valid?t(stages[progress.stage]??progress.stage):t(label)}</strong>{count&&<small>{count} {t('этапов завершено')}</small>}</div>
 {valid?<progress max={progress.total} value={progress.completed} aria-label={t('Выполненные этапы')}/>:running?<progress aria-label={t('Выполняется, объём работы неизвестен')}/>:null}
 {running&&!valid&&<small>{t('Точный процент пока недоступен')}</small>}</div>;
}
