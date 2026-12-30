import {SpatialAvatar} from '../avatar/SpatialAvatar';
import {isAndroidBrowser,sameAssistantOrigin} from '../app/androidLaunch';
import {MobileScene} from '../avatar/MobileScene';
import {RemoteInference} from '../avatar/RemoteInference';
import {browserKind} from '../app/browserPolicy';
import {useState,type FormEvent} from 'react';
import {ArrowUpRight,Bot,MessageSquare,Server,Sparkles,AudioLines,Monitor,Workflow,UserRound} from 'lucide-react';
import {Link,useSearchParams} from 'react-router-dom';
import {useLocale} from '../app/presentation';
import {useApp} from '../app/context';
import {Panel,ErrorBanner} from '../components/primitives';
import {OrchestraAssistant} from './OrchestraAssistant';
import './assistant-workspace.css';

import {useAssistantStatus} from '../avatar/useAssistantStatus';
import {AssistantChat,type Character} from '../avatar/AssistantChat';

// Keep the personal hooks (including history polling) outside Orchestra entirely.
export function AssistantPage(){
  const {mode,preferenceScope}=useApp();
  return mode==='orchestra'
    ? <OrchestraAssistant key={preferenceScope}/>
    : <PersonalAssistant key={preferenceScope}/>;
}

function PersonalAssistant(){
  const t=useLocale();
  const {api,session,mode,portal}=useApp();
  const [params,setParams]=useSearchParams();
  const android=browserKind()==='android';
  const cloudPanel=(android||(mode==='audit'&&portal))&&sameAssistantOrigin(location.origin,session.url);
  const tabs=[
    {id:'chat',label:'Чат',icon:MessageSquare},
    {id:'persona',label:'Характер',icon:Sparkles},
    ...(android?[{id:'ar',label:'AR',icon:Sparkles}]:[]),
    ...(cloudPanel?[{id:'compute',label:'Модели и речь',icon:Server}]:[]),
    ...(mode==='audit'&&isAndroidBrowser(navigator.userAgent)?[{id:'spatial',label:'Пространственный AR',icon:Sparkles}]:[]),
  ];
  const requested=params.get('tab');
  const active=tabs.some(tab=>tab.id===requested)?requested:'chat';
  const status=useAssistantStatus();
  const [description,setDescription]=useState('');
  const [draft,setDraft]=useState<Character|null>(null);
  const [error,setError]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const character=draft??status.value?.character;
  function change<K extends keyof Character>(key:K,value:Character[K]){
    if(character)setDraft({...character,[key]:value});
  }
  async function generate(){
    setBusy(true);setError('');setMessage('');
    try{const next=await api.request<Character>('/assistant/persona/generate',{method:'POST',body:JSON.stringify({text:description})});setDraft(next);setMessage('Черновик готов. Проверьте настройки и сохраните.')}
    catch(error){setError(String(error))}
    finally{setBusy(false)}
  }
  async function save(event:FormEvent){
    event.preventDefault();if(!character)return;setBusy(true);setError('');
    try{await api.request('/assistant/persona',{method:'PUT',body:JSON.stringify(character)});setDraft(null);status.reload();setMessage('Character V2 сохранён.')}
    catch(error){setError(String(error))}
    finally{setBusy(false)}
  }
  const conversation=active==='chat'&&mode==='audit'&&portal;
  return <div className="assistant-workspace" data-conversation={conversation||undefined}>
    {!conversation&&<header className="assistant-workspace-header">
      <div className="assistant-workspace-icon"><Bot size={25} aria-hidden="true"/></div>
      <div className="assistant-workspace-intro"><span className="assistant-kicker">MysticEgo / {t('Ассистент')}</span><h1>{character?.name||t('Ассистент')}</h1><p>{t('Личное пространство для диалогов, действий и помощи с компьютером.')}</p></div>
      <span className="assistant-workspace-status" data-ready={!!status.value?.service.ready}>
        {status.value?.service.ready?status.value.service.message:t(status.loading?'Проверяем подключение…':'Модель недоступна')}
      </span>
    </header>}
    <nav className="assistant-workspace-nav" aria-label={t('Разделы ассистента')}>
      {tabs.map(({id,label,icon:Icon})=><button key={id} className="assistant-workspace-tab" type="button"
        aria-label={t(label)} data-interface-path={id==='chat'?'/assistant':'/assistant?tab='+id} aria-pressed={active===id} onClick={()=>setParams(id==='chat'?{}:{tab:id})}><Icon size={17} aria-hidden="true"/>{t(label)}</button>)}
    </nav>
    <ErrorBanner text={error||status.error}/>
    {active==='chat'&&<div className="assistant-home-grid">
      <div className="assistant-main-chat">
        {conversation
          ? <section className="assistant-conversation" aria-label={t('Личный чат')}><AssistantChat status={status.value} conversation loading={status.loading}/></section>
          : <Panel title="Личный чат"><AssistantChat status={status.value}/></Panel>}
      </div>
      {!conversation&&<aside className="assistant-daily" aria-label={t('Рабочее пространство')}>
       <div className="assistant-daily-card"><div className="assistant-daily-title"><UserRound size={18}/><h2>{t('Характер ассистента')}</h2></div><strong>{character?.name??'—'}</strong><p>{t('Настройте имя, стиль общения и голос.')}</p><button className="btn secondary" onClick={()=>setParams({tab:'persona'})}>{t('Настроить')}<ArrowUpRight size={15}/></button></div>
       <div className="assistant-daily-card"><div className="assistant-daily-title"><AudioLines size={18}/><h2>{t('Голос')}</h2></div><strong>{character?t(character.voice?'Включено':'Выключено'):'—'}</strong><p>{t('Озвучивание ответов на вашем устройстве.')}</p><button className="btn secondary" onClick={()=>setParams({tab:'persona'})}>{t('Настроить')}<ArrowUpRight size={15}/></button></div>
       {(!portal&&(mode==='agent'||mode==='audit'))&&<div className="assistant-daily-card"><div className="assistant-daily-title"><Monitor size={18}/><h2>{t('Аватар VRM')}</h2></div><p>{t('Модель, движения и рабочий стол.')}</p><Link className="btn secondary" to="/avatars">{t('Студия VRM')}<ArrowUpRight size={15}/></Link></div>}
       {!portal&&<div className="assistant-daily-card"><div className="assistant-daily-title"><Workflow size={18}/><h2>{t('Автоматизация')}</h2></div><p>{t('Создавайте и запускайте разрешённые сценарии.')}</p><Link className="btn secondary" to="/automation">{t('Открыть')}<ArrowUpRight size={15}/></Link></div>}
      </aside>
      }
    </div>}
    {active==='ar'&&<MobileScene status={status.value}/>}
    {active==='spatial'&&<SpatialAvatar/>}
    {active==='compute'&&<RemoteInference key={session.token+session.url}/>}
    {active==='persona'&&<div className="assistant-persona">
      <Panel title="Характер ассистента" aside={<Sparkles size={18}/>}>
        <div className="stack">
          <label>Образ ассистента<textarea value={description} onChange={event=>setDescription(event.target.value)} rows={2} maxLength={1200}
            placeholder="Например, спокойный помощник, который кратко объясняет настройки."/></label>
          <button className="btn secondary" disabled={busy||!description.trim()} onClick={()=>void generate()}>Подготовить черновик моделью</button>
          {message&&<span className="success" role="status">{message}</span>}
        </div>
        {character&&<form className="stack character-form" onSubmit={save}>
          <label>Имя<input required value={character.name} maxLength={48} onChange={event=>change('name',event.target.value)}/></label>
          <div className="form-pair"><label>Тон<select value={character.tone} onChange={event=>change('tone',event.target.value)}>
            <option value="friendly">Дружелюбный</option><option value="formal">Деловой</option><option value="neutral">Нейтральный</option></select></label>
          <label>Ответы<select value={character.detail} onChange={event=>change('detail',event.target.value)}>
            <option value="brief">Краткие</option><option value="balanced">Средние</option><option value="detailed">Подробные</option></select></label></div>
          <label>Интересы<input maxLength={300} value={character.interests} onChange={event=>change('interests',event.target.value)}/></label>
          <label>Инициативность · {character.initiative}<input type="range" min={1} max={5} value={character.initiative} onChange={event=>change('initiative',Number(event.target.value))}/></label>
          <div className="form-pair"><label>Характер<select value={character.mood} onChange={event=>change('mood',event.target.value)}>
            <option value="calm">Спокойный</option><option value="lively">Живой</option><option value="focused">Собранный</option></select></label>
          <label>Музыка<select value={character.music} onChange={event=>change('music',event.target.value)}>
            <option value="auto">По ритму</option><option value="dance">Танцевать</option><option value="listen">Слушать</option></select></label></div>
          <label className="check-row"><input type="checkbox" checked={character.voice} onChange={event=>change('voice',event.target.checked)}/> Озвучивать ответы</label>
          <label className="check-row"><input type="checkbox" checked={character.moveDesktop} onChange={event=>change('moveDesktop',event.target.checked)}/> Движение по рабочему столу</label>
          <button className="btn" disabled={busy}>Сохранить Character V2</button>
        </form>}
      </Panel>
    {!portal&&<Panel title="MCP и браузер">
      <div className="stack"><code>{session.url.replace(/\/$/,'')}/mcp</code>
        <p className="footnote">Подключение через HTTPS или локальный API. Используйте токен текущей учётной записи. tools/list показывает доступные операции.</p>
        {['agent','audit'].includes(mode)&&<div className="row-actions">
          <a className="btn secondary" target="_blank" rel="noreferrer" href="https://one.one.one.one/">Cloudflare WARP</a>
          <a className="btn secondary" target="_blank" rel="noreferrer" href="https://github.com/bol-van/zapret2">zapret</a>
        </div>}
      </div>
    </Panel>}
    </div>}
  </div>;
}
