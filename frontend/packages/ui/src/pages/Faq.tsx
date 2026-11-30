import {useState,type FormEvent} from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {BookOpen,Pencil,Search,Sparkles,GraduationCap,RefreshCw} from 'lucide-react';
import type {Capability} from '@mysticego/sdk';
import {useApp,useRemote} from '../app/context';
import {ErrorBanner,Header,Panel} from '../components/primitives';
import {useLocale} from '../app/presentation';

type Article={slug:string;title:string;category:string;markdown:string;updatedAt:string};
type ApiCapability={id:string;description:string;path?:string;scope:string;requiresConfirmation:boolean};
type FaqData={articles:Article[];canEdit:boolean;commands:Capability[]};
export function Faq(){
  const {api}=useApp(),t=useLocale();
  const data=useRemote(()=>api.request<FaqData>('/faq'),[api]);
  const methods=useRemote(()=>api.request<ApiCapability[]>('/ecosystem/capabilities'),[api],30000);
  const [query,setQuery]=useState('');
  const [selected,setSelected]=useState('start');
  const [editing,setEditing]=useState<Article|null>(null);
  const [error,setError]=useState('');
  const [saving,setSaving]=useState(false);
  const terms=query.trim().toLowerCase();
  const matches=(text:string)=>text.toLowerCase().includes(terms);
  const visible=data.value?.articles.filter(x=>[x.title,t(x.title),x.category,t(x.category),x.markdown].some(value=>value.toLowerCase().includes(terms)))??[];
  const categories=[...new Set(visible.map(x=>x.category))];
  const article=visible.find(x=>x.slug===selected)??visible[0];
  async function save(event:FormEvent){
    event.preventDefault();if(!editing||saving||!data.value?.canEdit||data.error)return;setSaving(true);setError('');
    try{await api.request('/faq/'+editing.slug,{method:'PUT',body:JSON.stringify(editing)});setEditing(null);data.reload()}
    catch(error){setError(String(error))}
    finally{setSaving(false)}
  }
  return <>
    <Header title="FAQ" description="Справка по экосистеме, игре и доступным методам" action={<button type="button" className="btn secondary" onClick={()=>{data.reload();methods.reload()}}><RefreshCw size={16}/>{t("Обновить")}</button>}/>
    <ErrorBanner text={error||data.error}/>
    <section className="faq-learning"><GraduationCap size={30} aria-hidden="true"/><div><h2>{t("Интерактивное обучение")}</h2><p>{t("Выберите урок: ассистент откроет доступные вкладки, подсветит раздел и объяснит его назначение. Только после разрешения, без запуска операций.")}</p></div><button type="button" className="btn" onClick={()=>window.dispatchEvent(new Event("mystic:tutorial-open"))}>{t("Начать обучение")}</button></section>
    <label className="search faq-search"><Search size={18}/><input value={query} onChange={event=>setQuery(event.target.value)} placeholder={t("Поиск по статьям и командам")}/></label>
    <div className="faq-layout">
      <Panel title="Содержание">
        {categories.map(category=><section className="faq-category" key={category}><h3>{t(category)}</h3>{visible.filter(item=>item.category===category).map(item=><button type="button" aria-pressed={selected!=='catalog'&&article?.slug===item.slug} key={item.slug} className={'faq-choice '+(selected!=='catalog'&&article?.slug===item.slug?'selected':'')}
          onClick={()=>{setSelected(item.slug);setEditing(null)}}><BookOpen size={17}/><span><strong>{t(item.title)}</strong></span></button>)}</section>)}
        <button type="button" aria-pressed={selected==='catalog'} className={'faq-choice '+(selected==='catalog'?'selected':'')} onClick={()=>{setSelected('catalog');setEditing(null)}}><Sparkles size={17}/><strong>{t("Команды и методы")}</strong></button>
      </Panel>
      {selected==='catalog'?<Panel title="Команды и методы">
        <div className="faq-catalog">{data.value?.commands.filter(command=>matches([command.id,command.displayName,t(command.displayName),command.description,t(command.description)].join(' '))).map(command=>
          <details key={command.id}><summary>{t(command.displayName)} <code>{command.id}</code></summary><p>{t(command.description)}</p>
            {command.parameters.map(parameter=><div key={parameter.name} className="line"><strong>{parameter.name}</strong>
              <span>{t(parameter.description)} {parameter.values?.length?'· '+parameter.values.join(', '):''}</span></div>)}
          </details>)}</div>
        <h3>{t("Методы текущего сервиса")}</h3><ErrorBanner text={methods.error}/>
        <div className="faq-catalog">{methods.value?.filter(method=>matches(method.id+' '+method.description+' '+t(method.description))).map((method,index)=>
          <details key={method.id+index}><summary>{t(method.description)}</summary><p><code>{method.path||method.id}</code></p>
            {method.requiresConfirmation&&<p className="footnote">{t("Действие требует подтверждения.")}</p>}</details>)}</div>
      </Panel>:article?<Panel title={article.title} aside={data.value?.canEdit&&<button className="btn secondary" onClick={()=>setEditing(article)}><Pencil size={15}/> {t("Редактировать")}</button>}>
        {editing?<form className="stack" onSubmit={save}>
          <label>{t("Заголовок")}<input required value={editing.title} maxLength={100} onChange={event=>setEditing({...editing,title:event.target.value})}/></label>
          <label>{t("Текст Markdown")}<textarea required rows={18} maxLength={50000} value={editing.markdown} onChange={event=>setEditing({...editing,markdown:event.target.value})}/></label>
          <div className="row-actions"><button className="btn" disabled={saving||!data.value?.canEdit||!!data.error}>{t("Сохранить")}</button><button className="btn secondary" type="button" onClick={()=>setEditing(null)}>{t("Отмена")}</button></div>
        </form>:<article className="markdown" lang="ru"><ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml>{article.markdown}</ReactMarkdown></article>}
      </Panel>:<Panel title="Справка"><p className="footnote">{t(data.loading?'Загружаем справку…':'По вашему запросу статьи не найдены.')}</p></Panel>}
    </div>
  </>;
}
