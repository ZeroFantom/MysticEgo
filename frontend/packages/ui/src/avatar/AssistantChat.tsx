import {useEffect,useRef,useState,type FormEvent} from 'react';
import {Link} from 'react-router-dom';
import {Box,Bot,Send,ShieldCheck,Square,Trash2,Volume2} from 'lucide-react';
import {useLocale} from '../app/presentation';
import {useApp,useRemote} from '../app/context';
import {ErrorBanner} from '../components/primitives';
import {AvatarStage,type AvatarMotion} from './AvatarStage';
import {defaultAppearance,deviceAvatar,intensityByStyle,useAvatarMedia,usePersonalAvatar,type AvatarAsset} from './PersonalAvatar';
import {useMusicBeat} from './avatarAudio';
import {useAvatarReaction,type AvatarReaction} from './useAvatarReaction';
import {useStarterAvatar} from './useStarterAvatar';
import {browserKind} from '../app/browserPolicy';
import {AvatarTransfer} from './AvatarTransfer';
import {ANDROID_ORIGIN} from '../app/androidLaunch';
import {useIncomingAvatar,type Snapshot,type IncomingSnapshot} from './avatarTransferState';

export type Proposal={id:string;type:string;argument:string};
export type Character={name:string;tone:string;detail:string;initiative:number;interests:string;mood:string;music:string;voice:boolean;moveDesktop:boolean;version:string};
export type AssistantStatus={service:{ready:boolean;message:string};character:Character;model:string};
type Message={id:string;role:'user'|'assistant';text:string;at:string;avatar?:unknown};
type Reply={sent:Message;received:Message;proposals:Proposal[]};
type Handoff={id:string;status:'pending'|'claimed'|'started'|'declined';expiresAt:string};
const actions:Record<string,string>={launch_application:'Запустить приложение',web_search:'Открыть поиск',youtube_search:'Открыть YouTube',computer_status:'Проверить компьютер'};
const time=new Intl.DateTimeFormat('ru-RU',{hour:'2-digit',minute:'2-digit'});

type ChatProps={conversation?:boolean;loading?:boolean;status?:AssistantStatus|null;compact?:boolean;patrol?:boolean;sceneReaction?:AvatarReaction;animateReplies?:boolean};
export function AssistantChat(props:ChatProps){
  const {preferenceScope}=useApp();
  return <ChatSession key={preferenceScope} {...props}/>;
}

function ChatSession({status,conversation=false,loading=false,compact=false,patrol=false,sceneReaction,animateReplies}:ChatProps){
  const {api,mode,portal,preferenceScope,session}=useApp();
  const t=useLocale();
  const [sceneOpen,setSceneOpen]=useState(false);
  const localHandoff=!sceneReaction&&(mode==='agent'||mode==='audit')&&!portal&&['127.0.0.1','localhost','[::1]'].includes(location.hostname);
  const hasAvatar=!sceneReaction&&(mode==='audit'||mode==='agent');
  const library=usePersonalAvatar(hasAvatar);
  const club=useRemote(()=>mode==='agent'?api.request<{theme?:{modelId:string};assets:AvatarAsset[]}>('/avatars/theme').catch(()=>null):Promise.resolve(null),[api,mode]);
  const selection=library.value?.selection;
  const clubTheme=selection?undefined:club.value?.theme;
  const view={...defaultAppearance,...selection?.appearance};
  const visible=hasAvatar&&view.showOnSite;
  // Keep the conversation usable without WebGL. A transfer explicitly opens its scene.
  const showScene=visible&&(!conversation||sceneOpen);
  const model=selection?.assetId??clubTheme?.modelId??'bundled';
  const mobile=showScene&&mode==='audit'&&browserKind()==='android';
  const media=useAvatarMedia(mobile&&model==='bundled'?undefined:model,selection?.motions,
    clubTheme?club.value?.assets:library.value?.assets,clubTheme?'/avatars/theme/assets/':(library.value?.path??deviceAvatar)+'/asset/',undefined,showScene&&!library.loading);
  const demo=mobile&&!library.loading&&(model==='bundled'||!!media.error&&!media.model);
  const starter=useStarterAvatar(demo);
  const history=useRemote(()=>api.request<Message[]>('/assistant/workbench/history'),[api,preferenceScope],portal?10000:0,true);
  const [text,setText]=useState(''),[pending,setPending]=useState(''),[clearing,setClearing]=useState(false);
  const [error,setError]=useState(''),[proposals,setProposals]=useState<Proposal[]>([]),[result,setResult]=useState('');
  useEffect(()=>{
    if(compact||location.origin!==ANDROID_ORIGIN||!location.pathname.endsWith('/assistant'))return;
    function receiveDraft(){
      const term=new URLSearchParams(location.hash.slice(1)).get('search-draft');
      if(!term||term.length>2048)return;
      setText(term);
      window.history.replaceState(window.history.state,'',location.pathname+location.search);
    }
    receiveDraft();
    window.addEventListener('hashchange',receiveDraft);
    return()=>window.removeEventListener('hashchange',receiveDraft);
  },[compact]);
  const [manualMotion,setManualMotion]=useState<AvatarMotion>();
  const request=useRef<AbortController|null>(null);
  const ownReaction=useAvatarReaction(preferenceScope);
  const voice=sceneReaction??ownReaction,music=useMusicBeat();
  const animate=animateReplies??view.animateReplies;
  useEffect(()=>()=>{request.current?.abort();voice.stop()},[voice.stop]);
  const [importedAvatar,setImportedAvatar]=useState<(IncomingSnapshot&{scope:string})|null>(null);
  const reportedFrame=useRef<string|undefined>(undefined);
  const [avatarTransferVersion,advanceAvatarTransfer]=useState(0);
  useEffect(()=>{setImportedAvatar(null);setManualMotion(undefined)},[preferenceScope]);
  useIncomingAvatar('chat',value=>{setSceneOpen(true);setImportedAvatar({...value,scope:preferenceScope});voice.stop();setManualMotion(value.motion);advanceAvatarTransfer(v=>v+1)},!compact&&hasAvatar);
  const mood=voice.mood??importedAvatar?.mood??'neutral';
  const [handoff,setHandoff]=useState<Handoff|null>(null),[handoffBusy,setHandoffBusy]=useState(false),[onDesktop,setOnDesktop]=useState(false);
  const scene=useRef<HTMLDivElement>(null);
  const playback=useRef<{motion:AvatarMotion;seconds:number}>({motion:'idle',seconds:0});
  const list=useRef<HTMLDivElement>(null);
  const editor=useRef<HTMLTextAreaElement>(null);
  const messages=history.value??[];
  const atEnd=useRef(true);
  useEffect(()=>{
    const thread=list.current;
    if(!thread||!conversation||typeof ResizeObserver==='undefined')return;
    const track=()=>{atEnd.current=thread.scrollHeight-thread.scrollTop-thread.clientHeight<32};
    const resize=new ResizeObserver(()=>{if(atEnd.current)thread.scrollTop=thread.scrollHeight});
    thread.addEventListener('scroll',track,{passive:true});
    resize.observe(thread);
    return ()=>{thread.removeEventListener('scroll',track);resize.disconnect()};
  },[conversation]);
  useEffect(()=>{
    if(list.current&&(!conversation||atEnd.current||pending))list.current.scrollTop=list.current.scrollHeight;
  },[messages.length,pending,conversation]);
  const name=status?.character.name??'Эхо';
  const busy=Boolean(pending);
  const Name=conversation?'h1':'strong';
  const state=status?.service.message||t(loading?'Проверяем подключение…':'Модель недоступна');

  async function transfer(motion:'walk'|'perch'='walk'){
    if(!localHandoff||handoffBusy||handoff||onDesktop)return;
    if(status?.character.moveDesktop===false){setError('Движение по рабочему столу отключено в характере ассистента.');return;}
    setHandoffBusy(true);setError('');setResult('');
    try{
      const rect=scene.current?.getBoundingClientRect();
      const horizontal=rect?Math.max(0,Math.min(1,(rect.left+rect.width/2)/Math.max(1,window.innerWidth))):0.5;
      setHandoff(await api.request<Handoff>('/managed/avatar-handoff/request',{method:'POST',body:JSON.stringify({motion,horizontal,phaseSeconds:playback.current.motion===motion?Math.min(3600,playback.current.seconds):0,mood})}));
    }catch(problem){setError('Не удалось передать аватар локальному Agent/Audit: '+String(problem));}
    finally{setHandoffBusy(false);}
  }
  useEffect(()=>{
    if(!handoff)return;
    let active=true,timer:number|undefined;
    async function poll(){
      try{
        if(Date.parse(handoff!.expiresAt)<=Date.now())throw Error('Запрос истёк. Откройте настольное приложение и повторите.');
        const next=await api.request<Handoff>('/managed/avatar-handoff/'+handoff!.id);
        if(!active)return;
        if(next.status==='started'){voice.stop();music.stop();setManualMotion(undefined);setOnDesktop(true);setHandoff(null);return;}
        if(next.status==='declined'){setHandoff(null);setError('Переход не подтверждён или настольный аватар уже запущен.');return;}
        timer=window.setTimeout(()=>void poll(),1200);
      }catch(problem){if(active){setHandoff(null);setError(String(problem));}}
    }
    void poll();
    return()=>{active=false;if(timer!==undefined)window.clearTimeout(timer)};
  },[api,handoff]);
  function perform(answer:Message,audible:boolean){
    if(animate)voice.reply(answer.text,mode==='audit'?answer.avatar:undefined,audible);
    else if(audible)voice.say(answer.text,true);
  }
  function cancel(){
    request.current?.abort();
    request.current=null;
    setPending('');
    voice.stop();
    editor.current?.focus();
  }
  async function send(event?:FormEvent){
    event?.preventDefault();
    if(!status)return;
    const message=text.trim();if(!message||busy||clearing||status?.service.ready===false)return;
    if(mode==='audit'&&localHandoff&&/^(?:пожалуйста[ ,]+)?(?:выйди из браузера|выйди на рабочий стол|пройдись по рабочему столу|погуляй по рабочему столу|перейди на рабочий стол|сядь на панель задач)[.! ]*$/iu.test(message)){
      setText('');await transfer(/панель задач/iu.test(message)?'perch':'walk');return;
    }
    voice.stop();
    const controller=new AbortController();
    request.current=controller;
    if(sceneReaction&&animate)voice.react({motion:'think',mood:'neutral'});
    setText('');setPending(message);setError('');setResult('');setProposals([]);
    try {
      const reply=await api.request<Reply>('/assistant/workbench/chat',{method:'POST',body:JSON.stringify({text:message}),signal:controller.signal});
      if(controller.signal.aborted)return;
      history.reload();
      setProposals(reply.proposals??[]);
      perform(reply.received,status?.character.voice===true);
    }catch(problem){
      if(controller.signal.aborted)return;
      voice.stop();if(mode==='audit'&&animate)voice.react({motion:'shrug',mood:'sad'});setText(value=>value||message);setError(problem instanceof Error?problem.message:String(problem));
    }finally{if(request.current===controller){request.current=null;setPending('');editor.current?.focus()}}
  }
  async function clear(){
    setError('');
    try{await api.request('/assistant/workbench/history',{method:'DELETE'});history.reload();setClearing(false);setProposals([]);setResult('');voice.stop()}
    catch(problem){setError(String(problem))}
  }
  async function confirm(proposal:Proposal){
    setError('');
    try{
      const action=await api.request<{url?:string;structuredOutput?:unknown;output?:string}>(`/assistant/workbench/proposals/${proposal.id}/confirm`,{method:'POST'});
      setProposals(items=>items.filter(item=>item.id!==proposal.id));
      if(action.url){const link=new URL(action.url);if(link.protocol==='https:'&&['www.google.com','www.youtube.com'].includes(link.host))setResult(link.href)}
      else setResult(action.output??JSON.stringify(action.structuredOutput??action,null,2));
    }catch(problem){setError(String(problem))}
  }
  function reportFrame(motion:AvatarMotion){
    const imported=importedAvatar;
    if(!imported?.requestId||imported.scope!==preferenceScope||reportedFrame.current===imported.requestId||motion!==imported.motion||voice.mood||voice.speaking||document.hidden||!scene.current?.getClientRects().length||location.origin!==ANDROID_ORIGIN||session.authUrl.replace(/\/$/,'')!==location.origin)return;
    reportedFrame.current=imported.requestId;
    // Called after renderer.render; this is only the client's one-time observation.
    void fetch('/api/auth/device-actions/avatar-frame',{method:'POST',headers:{Authorization:'Bearer '+session.token,'Content-Type':'application/json'},body:JSON.stringify({id:imported.requestId}),credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)}).catch(()=>{});
  }
  const moving=busy&&animate?(mode==='audit'?'think':'listen'):voice.motion??(voice.speaking&&animate?'talk':manualMotion??(patrol?'walk':view.idleMotion));
  return <div className={'assistant-chat'+(compact?' compact':'')}>
    <div className="assistant-chat-header">
      <span className="chat-bot-mark"><Bot size={19}/></span><div className="grow">
        <Name>{name}</Name>
        <small className={conversation?'assistant-workspace-status':status?.service.ready?'model-ready':''}
          data-ready={!!status?.service.ready} title={state}>{state}</small>
      </div>
      {(busy||voice.speaking||voice.mood)&&<button type="button" className="icon-btn" aria-label={t(busy?'Отменить запрос':'Остановить реакцию')} onClick={cancel}><Square size={16}/></button>}
      {conversation&&visible&&<button type="button" className="icon-btn scene-switch"
        aria-label={t('Показать 3D-аватар')} aria-pressed={sceneOpen} title={t('Показать 3D-аватар')}
        onClick={()=>{
          if(sceneOpen){music.stop();setManualMotion(undefined)}
          setSceneOpen(open=>!open);
        }}><Box size={19}/><span>3D</span></button>}
      <button type="button" className="icon-btn" aria-label={t('Очистить историю')} disabled={busy||!messages.length} onClick={()=>setClearing(value=>!value)}><Trash2 size={17}/></button>
    </div>
    {showScene&&!onDesktop&&<div className="assistant-scene" ref={scene}>
      <AvatarStage key={importedAvatar?'handoff-'+avatarTransferVersion:'default'} url={demo?starter.url:media.model?.url} mime={demo?'.vrm':media.model?.mime}
        motion={moving} mood={mood} onInteract={animate?voice.tap:undefined}
        initialPhase={voice.motion?0:importedAvatar?.phaseSeconds??0} play={voice.play} onPlayback={(motion,seconds)=>{playback.current={motion,seconds};reportFrame(motion)}}
        speech={animate?voice.speech:0} viseme={voice.viseme} beat={music.beat} pace={{rhythm:music.rhythm}} animations={demo?undefined:media.clips}
        appearance={view} intensity={intensityByStyle[selection?.motionStyle??'calm']}/>
      <div className="assistant-scene-tools"><Link to="/avatars" className="btn secondary tiny">{t('Студия VRM')}</Link>
        <button type="button" className="btn secondary tiny" onClick={()=>{
          if(manualMotion){music.stop();setManualMotion(undefined)}else {setManualMotion('dance');void music.start('mic').catch(problem=>{setManualMotion(undefined);setError(String(problem))})}
        }}>{t(manualMotion?'Стоп':'Музыка')}</button>
        {localHandoff&&<button type="button" className="btn secondary tiny" disabled={handoffBusy||!!handoff} onClick={()=>void transfer('walk')}>На рабочий стол</button>}</div>
    </div>}
    {!compact&&showScene&&<AvatarTransfer snapshot={()=>({motion:(['idle','wave','nod','walk','sit','dance'].includes(playback.current.motion)?playback.current.motion:'idle') as Snapshot['motion'],mood,phaseSeconds:Math.min(3600,playback.current.seconds)})}/>}
    {importedAvatar&&!compact&&<button className="btn secondary tiny" onClick={()=>{setImportedAvatar(null);setManualMotion(undefined)}}>Сбросить перенесённое состояние</button>}
    {handoff&&<p role="status">Подтвердите переход VRM в AgentDesktop или AuditDesktop на этом компьютере.</p>}
    {onDesktop&&<div className="line"><p role="status">Настольный аватар запущен. Для завершения прогулки используйте его кнопку «Стоп» или закройте окно.</p><button className="btn secondary tiny" type="button" onClick={()=>setOnDesktop(false)}>Показать VRM в браузере</button></div>}
    {clearing&&<div className="assistant-clear"><span>{t('Очистить историю этого диалога?')}</span><button className="btn tiny" onClick={()=>void clear()}>{t('Очистить')}</button>
      <button className="btn tiny secondary" onClick={()=>setClearing(false)}>{t('Отмена')}</button></div>}
    <div className="assistant-thread" ref={list} role="log" aria-label={t('История диалога')}>
      {!messages.length&&!pending&&!history.loading&&<p className="footnote">{t('Напишите сообщение, чтобы начать разговор.')}</p>}
      {messages.map(item=><article key={item.id} className={'assistant-message '+item.role}>
        <header><span>{item.role==='assistant'?name:t('Вы')}</span><time dateTime={item.at}>{time.format(new Date(item.at))}</time></header>
        <p>{item.text}</p>{item.role==='assistant'&&<button type="button" className="icon-btn" aria-label={t('Озвучить ответ')} onClick={()=>perform(item,true)}><Volume2 size={15}/></button>}
      </article>)}
      {pending&&<article className="assistant-message user"><header>{t('Вы')}</header><p>{pending}</p></article>}
      {pending&&<p className="assistant-thinking" role="status"><i/><i/><i/> {t('Ассистент отвечает')}</p>}
    </div>
    <ErrorBanner text={error||history.error||(demo&&starter.failed?'Не удалось создать аватар.':'')||media.error||library.error}/>
    {proposals.map(proposal=><div className="line assistant-proposal" key={proposal.id}><div className="grow"><strong>{actions[proposal.type]??proposal.type}</strong><small>{proposal.argument}</small></div>
      <button className="btn tiny secondary" onClick={()=>void confirm(proposal)}><ShieldCheck size={15}/> Подтвердить</button></div>)}
    {result&&(result.startsWith('https://')?<a className="btn secondary" href={result} target="_blank" rel="noreferrer">Открыть в браузере</a>:<pre className="output">{result}</pre>)}
    <form className="assistant-compose" onSubmit={send}>
      <textarea ref={editor} rows={conversation?1:2} required maxLength={4000} value={text} aria-label={t('Сообщение ассистенту')} placeholder={t('Сообщение ассистенту')}
        onChange={event=>setText(event.target.value)} onKeyDown={event=>{
          if(event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent.isComposing){event.preventDefault();void send()}
        }}/>
      <button className="btn" type="submit" aria-label={t('Отправить ассистенту')} disabled={busy||clearing||!text.trim()||status?.service.ready!==true}><Send size={17}/></button>
    </form>
  </div>;
}
