import {useEffect,useLayoutEffect,useRef,useState,type FormEvent} from 'react';
import {ArrowUpRight,Bookmark,Braces,Download,Globe2,Send,Server} from 'lucide-react';
import {Link,useSearchParams} from 'react-router-dom';
import {ApiError} from '@mysticego/sdk';
import {useApp,useRemote} from '../app/context';
import {assistantNavigate} from '../app/InterfaceControl';
import {useLocale,usePresentation} from '../app/presentation';
import {ModelWorkers} from './ModelWorkers';
import './orchestra-assistant.css';

type Access={developer:boolean;owner:boolean};
type Reply={text:string;view?:string;toolResult?:string};
type Fact={id:string;kind:'world'|'quest'|'npc'|'lore';content:string;added:string};
const actions:Record<string,{path:string;label:string}>={
  overview:{path:'/',label:'Обзор'},nodes:{path:'/nodes',label:'Узлы сети'},
  deployment:{path:'/setup',label:'Развёртывание'},branches:{path:'/project-branches',label:'Ветки GitHub'},
  team:{path:'/development-team',label:'Команда разработки'},models:{path:'/assistant?tab=models',label:'Модели'},
};
const read={cache:'no-store',redirect:'error'} as const;
const forbidden=(e:unknown)=>e instanceof ApiError&&(e.status===403||e.status===401);

function useText(){
  const {value:{language}}=usePresentation();
  return (ru:string,en:string,zh:string,ko:string)=>({ru,en,'zh-CN':zh,ko})[language];
}

export function OrchestraAssistant(){
  const [attempt,setAttempt]=useState(0);
  return <CheckedAssistant key={attempt} retry={()=>setAttempt(n=>n+1)}/>;
}

function CheckedAssistant({retry}:{retry:()=>void}){
  const {api,mode,session,preferenceScope}=useApp();
  const t=useLocale(),text=useText();
  const enabled=mode==='orchestra'&&!!session.token&&!!preferenceScope;
  const [params,setParams]=useSearchParams();
  const access=useRemote(async()=>{
    if(!enabled)return null;
    try{return await api.request<Access>('/managed/panel-assistant/access',read)}
    // Replace the previous grant on any failure. A subsequent refresh must
    // never bring back an old grant while the new check is in flight.
    catch(error){return forbidden(error)?{developer:false,owner:false}:null}
  },[api,enabled],15000,true);
  const allowed=enabled&&access.value?.developer===true;
  const owner=allowed&&access.value?.owner===true;
  const [denied,setDenied]=useState(false);
  useEffect(()=>{
    function refresh(){if(!document.hidden)access.reload()}
    document.addEventListener('visibilitychange',refresh);
    return ()=>document.removeEventListener('visibilitychange',refresh);
  },[access.reload]);
  if(!allowed||denied)return <section className="assistant-workspace" aria-live="polite">
    <h1>Orchestra</h1>
    <p>{access.loading?t('Проверяем подключение…'):enabled&&!access.value
      ? text('Не удалось проверить доступ.','Could not verify access.','无法验证访问权限。','접근 권한을 확인할 수 없습니다.')
      : text('Требуется доступ команды разработки.','Development team access is required.','需要开发团队权限。','개발팀 권한이 필요합니다.')}</p>
    {!access.loading&&enabled&&<div><button className="btn secondary" onClick={retry}>{t('Повторить')}</button></div>}
  </section>;
  const tabs=[
    {id:'developer',label:t('Разработка'),icon:Braces},
    ...(owner?[
      {id:'world',label:text('Память мира','World memory','世界记忆','세계 기억'),icon:Globe2},
      {id:'models',label:t('Модели'),icon:Server}
    ]:[])
  ];
  const active=tabs.find(tab=>tab.id===params.get('tab'))??tabs[0];
  return <section key={owner?'owner':'developer'} className="assistant-workspace orchestra-assistant">
    <header className="assistant-workspace-header">
      <div className="assistant-workspace-icon"><active.icon size={25} aria-hidden="true"/></div>
      <div className="assistant-workspace-intro"><span className="assistant-kicker">MysticEgo / Orchestra</span>
        <h1>{active.label}</h1>
        {active.id==='developer'&&<p>{text('Задайте вопрос о релизах, ветках GitHub или навигации по Orchestra.',
          'Ask about releases, GitHub branches or finding your way around Orchestra.',
          '询问发行版本、GitHub 分支或 Orchestra 导航。','릴리스, GitHub 브랜치 또는 Orchestra 탐색에 관해 물어보세요.')}</p>}
      </div>
      <Link className="btn secondary" to="/automation">{t('Автоматизация')}<ArrowUpRight size={16}/></Link>
    </header>
    {owner&&<nav className="assistant-workspace-nav" aria-label={t('Разделы ассистента')}>
      {tabs.map(({id,label,icon:Icon})=><button key={id} type="button" className="assistant-workspace-tab" aria-label={label}
        data-interface-path={'/assistant?tab='+id} aria-pressed={id===active.id} onClick={()=>setParams({tab:id})}><Icon aria-hidden="true" size={17}/>{label}</button>)}
    </nav>}
    <div hidden={active.id!=='developer'}><DeveloperChat active={active.id==='developer'} owner={owner} deny={()=>setDenied(true)}/></div>
    {owner&&active.id==='world'&&<WorldMemory deny={()=>setDenied(true)}/>}
    {owner&&active.id==='models'&&<ModelWorkers/>}
  </section>;
}

function ObsidianLinks(){
  const text=useText();
  return <div className="orchestra-vault">
    <a className="btn secondary" href="obsidian://choose-vault" rel="noreferrer" referrerPolicy="no-referrer">
      {text('Открыть Obsidian','Open Obsidian','打开 Obsidian','Obsidian 열기')}<ArrowUpRight size={16} aria-hidden="true"/>
    </a>
    <a href="https://obsidian.md/download" target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
      {text('Не открылся? Установить Obsidian','Didn’t open? Install Obsidian','无法打开？安装 Obsidian','열리지 않나요? Obsidian 설치')}
    </a>
    <p>{text('Переместите скачанный файл .md в папку выбранного хранилища.',
      'Move the downloaded .md file to the vault folder you choose.',
      '将下载的 .md 文件放到所选的仓库文件夹中。','다운로드한 .md 파일을 선택한 보관함 폴더에 넣으세요.')}</p>
  </div>;
}

function SaveNote({source,value,owner,deny}:{source:'world'|'draft';value:string;owner:boolean;deny:()=>void}){
  const {api}=useApp();
  const text=useText();
  const pending=useRef<AbortController|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(false);
  useLayoutEffect(()=>{
    setBusy(false);setError(false);
    return ()=>{pending.current?.abort();pending.current=null};
  },[api,value]);
  const world=source==='world';
  const warning=text('Это отдельная незашифрованная копия. Убедитесь, что папка и её синхронизация доступны только доверенным людям.',
    'This copy is unencrypted and independent. Check who can access the folder and any synced copies.',
    '这是一份独立且未加密的副本。请确认只有可信任的人才能访问此文件夹及其同步副本。',
    '별도의 암호화되지 않은 사본입니다. 폴더와 동기화된 사본에 누가 접근할 수 있는지 확인하세요.');
  const valid=value.trim()&&value.length<=(world?2000:3000)&&!/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\uD800-\uDFFF]/u.test(value);
  async function save(){
    if(!valid||pending.current||(world&&!owner))return;
    if(!window.confirm(warning+'\n\n'+text('Скачать файл .md?','Download the .md file?','下载 .md 文件？','.md 파일을 다운로드할까요?')))return;
    const controller=new AbortController();
    pending.current=controller;
    setBusy(true);setError(false);
    const timer=setTimeout(()=>controller.abort(),15000);
    try{
      // Recheck the grant, never send the draft or record to the server.
      const access=await api.request<Access>('/managed/panel-assistant/access',{...read,signal:controller.signal});
      if(pending.current!==controller)return;
      if(access?.developer!==true||access.owner!==owner){deny();return}
      const title=world?text('Запись мира','World entry','世界记录','세계 기록'):text('Черновик разработчика','Developer draft','开发者草稿','개발자 초안');
      // Keep HTML, wiki links, plug-in syntax and embedded Markdown fences inert.
      const width=Math.max(3,...Array.from(value.matchAll(/`+/g),match=>match[0].length+1));
      const fence='`'.repeat(width);
      const markdown=['# Orchestra · '+title,'',warning,'',fence,value.replace(/\r\n?/g,'\n'),fence,''].join('\n');
      const url=URL.createObjectURL(new Blob([markdown],{type:'text/markdown;charset=utf-8'}));
      try{
        const link=document.createElement('a');
        link.href=url;
        link.download=world?'MysticEgo-Orchestra-World.md':'MysticEgo-Orchestra-Draft.md';
        link.click();
      }finally{window.setTimeout(()=>URL.revokeObjectURL(url),1000)}
    }catch(e){
      if(pending.current===controller){
        if(forbidden(e))deny();
        else setError(true);
      }
    }finally{
      clearTimeout(timer);
      if(pending.current===controller){pending.current=null;setBusy(false)}
    }
  }
  return <div className="orchestra-save">
    <button className="btn secondary" type="button" disabled={!valid||busy} onClick={save}>
      <Download size={15} aria-hidden="true"/>
      {world?text('Скачать запись .md','Download entry .md','下载记录 .md','기록 .md 다운로드'):
        text('Скачать черновик .md','Download draft .md','下载草稿 .md','초안 .md 다운로드')}
    </button>
    {error&&<p role="alert">{text('Не удалось скачать файл. Проверьте подключение и повторите.',
      'Download failed. Check your connection and try again.','下载失败，请检查连接后重试。','다운로드에 실패했습니다. 연결을 확인하고 다시 시도하세요.')}</p>}
  </div>;
}

// Notes are explicit bookmarks in this panel's React state only. The only text
// sent to the developer model is what the user submits from the visible editor.
function DeveloperChat({owner,active,deny}:{owner:boolean;active:boolean;deny:()=>void}){
  const {api}=useApp();
  const t=useLocale(),text=useText();
  const [prompt,setPrompt]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(false);
  const [turns,setTurns]=useState<{question:string;reply:Reply;pinned:boolean}[]>([]);
  const pending=useRef<AbortController|null>(null);
  const editor=useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(()=>()=>{pending.current?.abort();pending.current=null},[]);
  const link=(reply:Reply)=>reply.view&&Object.hasOwn(actions,reply.view)&&(owner||reply.view!=='models')?actions[reply.view]:null;
  async function send(event:FormEvent){
    event.preventDefault();
    const question=prompt.trim();
    if(!question||!active||pending.current)return;
    const controller=new AbortController();
    pending.current=controller;
    const timer=setTimeout(()=>controller.abort(),150000);
    setBusy(true);setError(false);
    try{
      const reply=await api.request<Reply>('/managed/panel-assistant',{...read,method:'POST',
        body:JSON.stringify({text:question}),signal:controller.signal});
      if(pending.current!==controller)return;
      if(typeof reply?.text!=='string')throw Error();
      setTurns(items=>[...items,{question,reply,pinned:false}]);
      setPrompt(current=>current===prompt?'':current);
      const action=link(reply);
      // A late response cannot navigate after leaving this conversation.
      if(action&&editor.current?.getClientRects().length&&/^(?:пожалуйста[, ]+)?(?:открой|открыть|перейди|перейти|покажи страницу|open|navigate to|go to)(?:\s|$)/iu.test(question))
        await assistantNavigate(action.path);
    }catch(e){
      if(pending.current===controller){
        if(forbidden(e))deny();
        else setError(true);
      }
    }finally{
      clearTimeout(timer);
      if(pending.current===controller){pending.current=null;setBusy(false)}
    }
  }
  function toggle(index:number){
    setTurns(items=>items.map((item,i)=>index===i?{...item,pinned:!item.pinned}:item));
  }
  const bookmark=text('В заметки','Pin to notes','加入笔记','메모에 고정');
  const remove=text('Открепить','Unpin','取消固定','고정 해제');
  const placeholder=text('Спросить об Orchestra','Ask about Orchestra','询问 Orchestra','Orchestra에 질문하기');
  return <div className="assistant-home-grid">
    <section className="panel assistant-dev-chat">
      <div className="assistant-dev-output" aria-live="polite">
        {!turns.length&&<p className="footnote">{text('Каждый запрос отправляется отдельно. Контекст можно вставить из заметок.',
          'Each question is sent separately. Insert context from your notes when needed.',
          '每次仅发送当前问题。可从笔记中插入上下文。','질문은 각각 따로 전송됩니다. 필요하면 메모에서 맥락을 삽입하세요.')}</p>}
        {turns.map(({question,reply,pinned},index)=>{
          const action=link(reply);
          return <div className="assistant-dev-turn" key={index}>
            <p className="assistant-dev-question">{question}</p>
            <p className="assistant-dev-answer">{reply.text}</p>
            {reply.toolResult&&<details><summary>{text('Данные панели','Panel data','面板数据','패널 데이터')}</summary><pre className="output">{reply.toolResult}</pre></details>}
            {action&&<Link className="btn secondary" to={action.path}>{t(action.label)}<ArrowUpRight size={16}/></Link>}
            <button type="button" className="btn secondary" aria-pressed={pinned} onClick={()=>toggle(index)}>
              <Bookmark size={15} aria-hidden="true"/>{pinned?remove:bookmark}
            </button>
          </div>;
        })}
      </div>
      {error&&<p role="alert">{text('Не удалось получить ответ. Проверьте подключение к модели.',
        'No answer received. Check the model connection.','未收到回复。请检查模型连接。','답변을 받지 못했습니다. 모델 연결을 확인하세요.')}</p>}
      <form onSubmit={send} className="assistant-dev-compose">
        <textarea ref={editor} aria-label={placeholder} rows={3} maxLength={3000} value={prompt} onChange={event=>setPrompt(event.target.value)} placeholder={placeholder}/>
        <button className="btn" disabled={busy||!prompt.trim()}><Send size={16} aria-hidden="true"/>{busy?text('Отвечает…','Thinking…','正在回复…','응답 중…'):text('Отправить','Send','发送','보내기')}</button>
      </form>
      {active&&<SaveNote source="draft" value={prompt} owner={owner} deny={deny}/>}
    </section>
    <aside className="assistant-daily-card">
      <ObsidianLinks/>
      <h2>{text('Заметки сеанса','Session notes','会话笔记','세션 메모')}</h2>
      <p>{text('Закрепите ответ, чтобы вернуться к нему. При выходе из раздела заметки удалятся.',
        'Pin a reply to revisit it. Notes are cleared when you leave this page.',
        '可固定回复以便稍后查看。离开此页面后会清除笔记。','답변을 고정하면 다시 볼 수 있습니다. 이 페이지를 나가면 메모가 지워집니다.')}</p>
      {turns.map(({reply,pinned},index)=>{
        if(!pinned)return null;
        const next=prompt?prompt+'\n'+reply.text:reply.text;
        return <article className="orchestra-note" key={index}>
          <p>{reply.text}</p>
          {next.length>3000?<small>{text('В черновике не хватает места. Можно скопировать часть ответа.','Not enough room in the draft. Copy part of the reply instead.','草稿空间不足，可复制部分回复。','초안 공간이 부족합니다. 답변 일부를 복사하세요.')}</small>:
            <button className="btn secondary" type="button" disabled={busy} onClick={()=>{setPrompt(next);editor.current?.focus()}}>
              {text('Вставить в черновик','Insert into draft','插入草稿','초안에 삽입')}
            </button>}
          <button type="button" className="btn secondary" onClick={()=>toggle(index)}>{remove}</button>
        </article>;
      })}
    </aside>
  </div>;
}

function WorldMemory({deny}:{deny:()=>void}){
  const {api}=useApp();
  const t=useLocale(),text=useText();
  const {value:{language}}=usePresentation();
  const [query,setQuery]=useState('');
  const labels={
    world:text('Мир','World','世界','세계'),
    quest:text('Задание','Quest','任务','퀘스트'),
    npc:'NPC',
    lore:text('Предания','Lore','传说','전승'),
  };
  const facts=useRemote(async()=>{
    try{
      const data=await api.request<Fact[]>('/world-ai/memory',read);
      if(!Array.isArray(data)||data.length>200||!data.every(item=>typeof item?.id==='string'&&
        Object.hasOwn(labels,item.kind)&&typeof item.content==='string'&&Number.isFinite(Date.parse(item.added))))throw Error();
      return data;
    }catch(error){
      if(forbidden(error))deny();
      throw error;
    }
  },[api]);
  const all=facts.value??[];
  // WorldAiCluster.Chat uses the last 20 world/lore facts in server order.
  const context=new Set(all.filter(f=>f.kind==='world'||f.kind==='lore').slice(-20));
  const shown=all.filter(f=>f.content.toLowerCase().includes(query.trim().toLowerCase())).reverse();
  return <section className="panel orchestra-facts">
    <p>{text('ИИ мира использует до 20 последних записей о мире и преданиях. Здесь можно прочитать до 200 записей из общего журнала.',
      'World AI uses up to 20 recent world and lore entries. This view shows up to 200 shared records.',
      '世界 AI 使用最近的 20 条世界与传说记录。此处最多显示 200 条共享记录。',
      '세계 AI는 최근 세계 및 전승 기록을 최대 20개 사용합니다. 공유 기록은 최대 200개까지 표시됩니다.')}</p>
    <ObsidianLinks/>
    <div className="orchestra-filters">
      <label>{t('Поиск')}<input type="search" maxLength={200} value={query} onChange={event=>setQuery(event.target.value)}/></label>
      <button type="button" className="btn secondary" onClick={facts.reload} disabled={facts.loading}>{t('Обновить')}</button>
    </div>
    {facts.error?<p role="alert">{text('Не удалось загрузить память мира.','Could not load world memory.','无法加载世界记忆。','세계 기억을 불러오지 못했습니다.')}</p>:
      facts.loading?<p role="status">{t('Проверяем подключение…')}</p>:
      !shown.length?<p role="status">{text('Нет записей.','No entries.','暂无记录。','기록이 없습니다.')}</p>:
      <ol>{shown.map(f=><li key={f.id}>
        <header><strong>{labels[f.kind]}</strong>
          <time dateTime={f.added}>{new Date(f.added).toLocaleString(language)}</time>
          {context.has(f)&&<span>{text('В контексте модели','In model context','已纳入模型上下文','모델 맥락에 포함')}</span>}
        </header>
        <p>{f.content}</p>
        <SaveNote source="world" value={f.content} owner deny={deny}/>
      </li>)}</ol>}
  </section>;
}
