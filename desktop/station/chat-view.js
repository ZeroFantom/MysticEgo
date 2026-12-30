import {commandExamples,commandResult,commandText,executeCommand,localCommand} from './assistant-commands.mjs';
import {mountHearing} from './hearing-view.js';
// The account generation is never reused, even if the same person signs back in.
export function mountChat(api,t,showScreen,buttons,onMode,decisions){
  const el=id=>document.getElementById('chat-'+id);
  const history=el('history'),input=el('input'),confirm=el('confirm');
  let owner=null,active=false,busy=false,messages=[],timer;
  const hearing=mountHearing(api,t,()=>owner,text=>request('chat-send',false,text),()=>switching?null:mode);
  let localBusy=false,pending,expiry,historyLanguage;
  let mode='online',switching=false,epoch=0,loaded=false,pinned=true;
  const modeButtons=['online','offline'].map(key=>document.getElementById('mode-'+key));
  const options=[...document.querySelectorAll('.chat-options details')];
  const hearingText=document.getElementById('hearing-description');
  const reportedErrors=[
    'Нет доступа к личному диалогу.','Дождитесь ответа на предыдущее сообщение.',
    'Слишком много запросов. Повторите позже.','Сервис ассистента временно недоступен.',
    'Ответ не получен. Перед повторной отправкой обновите историю.',
    'Не удалось получить ответ от Orchestra. Проверьте подключение.',
    'Сначала войдите в AuditDesktop.','Некорректный ответ ассистента. Обновите историю.',
    'Запустите сервер LM Studio на этом ПК (порт 1234).','Загрузите языковую модель в LM Studio.',
    'LM Studio не вернула ответ. Проверьте модель.','LM Studio не ответила вовремя.',
    'Режим диалога изменился. Откройте диалог снова.','Сессия истекла. Войдите в AuditDesktop снова.'
  ];
  function errorText(error){
    const reason=reportedErrors.find(message=>error?.message?.endsWith(message));
    return reason?t(reason):t(mode==='offline'?'Локальный чат недоступен. Проверьте LM Studio.':'Не удалось обновить чат. Проверьте подключение к Orchestra.');
  }
  function scope(){
    const offline=mode==='offline';
    for(const button of modeButtons)button.setAttribute('aria-pressed',String(button.id==='mode-'+mode));
    el('scope').textContent=t(offline?'LM Studio · История на ПК до выхода из аккаунта':'История доступна на ПК и телефоне');
    el('empty-hint').textContent=t(offline?'Загрузите модель в LM Studio и запустите сервер на порту 1234.':'Напишите ассистенту или выберите команду внизу.');
    el('confirm-journal').hidden=offline;
    el('confirm-text').textContent=t(offline?'Очистить локальную историю этого сеанса?':'Удалить историю на всех ваших устройствах Audit?');
    hearingText.textContent=t(offline?'Начните со слова «Мистик». Распознавание и ответ выполняются на этом ПК. По умолчанию сворачивание выключает микрофон.':originalHearing);
  }
  const originalHearing=hearingText.textContent;
  history.addEventListener('scroll',()=>{if(active&&history.clientHeight)pinned=history.scrollHeight-history.scrollTop-history.clientHeight<32});
  new ResizeObserver(()=>{if(active&&pinned)history.scrollTop=history.scrollHeight}).observe(history);
  for(const item of options)item.addEventListener('toggle',()=>{
    if(item.open)for(const other of options)if(other!==item&&other.open)other.open=false;
  });
  document.addEventListener('keydown',event=>{
    if(event.key!=='Escape'||!active)return;
    for(const item of options)if(item.open){item.open=false;item.querySelector('summary').focus()}
  });
  for(const button of modeButtons)button.onclick=async()=>{
    const next=button.id.slice(5);
    if(!active||owner===null||switching||mode===next||!confirm.hidden)return;
    const generation=owner,requestId=++epoch;
    switching=true;
    buttons.cancel();
    cancelVoice();
    dismiss();
    hearing.reset();
    window.dispatchEvent(new Event('audit-speech-stop'));
    controls();
    try{
      const changed=await api['chat-mode'](next,generation);
      if(generation!==owner||requestId!==epoch)return;
      if(changed!==next)throw Error('Режим диалога изменился. Откройте диалог снова.');
      bind(generation,changed);
    }catch(error){
      if(generation===owner&&requestId===epoch){
        switching=busy=localBusy=false;
        el('status').textContent=errorText(error);
        controls();
      }
    }
  };
  const lang=()=>document.documentElement.lang;
  const label=key=>commandText(key,lang());
  const feedback=el('feedback'),approval=el('approval');
  function localize(){
    scope();
    el('command-hint').textContent=label('hint')+' '+label('example');
    el('source').textContent=label('local');
    el('dismiss').setAttribute('aria-label',label('dismiss'));
    el('accept').textContent=label('run');
    el('examples').replaceChildren(...commandExamples(lang()).map(example=>{
      const button=document.createElement('button');
      button.type='button';
      button.className='secondary';
      button.textContent=example;
      button.onclick=()=>{
        // Only prepare a draft. Sending still requires Enter or the Send button.
        if(!input.value.trim()||localCommand(input.value))input.value=example;
        input.focus();
        controls();
      };
      return button;
    }));
  }
  function dismiss(){
    feedback.hidden=true;
    el('response').textContent='';
  }
  function cancelVoice(){
    clearTimeout(expiry);
    pending=null;
    approval.hidden=true;
    el('detected').textContent='';
  }
  function available(){
    return owner!==null&&!switching&&active&&!document.hidden&&confirm.hidden&&!localBusy;
  }
  function offerVoice(command,text){
    if(command?.kind==='launch'||!available()||document.body.dataset.hearing!=='on'||pending)return;
    pending={command,owner};
    el('detected').textContent=label('confirm')+' «'+text+'»';
    approval.hidden=false;
    expiry=setTimeout(cancelVoice,20000);
  }
  async function local(command,typed=false){
    if(!available())return;
    const generation=owner,version=epoch;
    localBusy=true;
    cancelVoice();
    dismiss();
    if(command.kind==='point'||command.kind==='press')input.focus({preventScroll:true});
    controls();
    try{
      const answer=await executeCommand(command,{
        generation,typed,current:()=>owner===generation&&version===epoch,guide:buttons.guide,
        launch:(...args)=>api['assistant-launch'](...args),
        navigate:screen=>{
          showScreen(screen);
          return document.getElementById('screen-'+screen).hidden?'':document.getElementById('screen-title').textContent;
        },
        snapshot:()=>api.snapshot(),
        gesture:(...args)=>api['avatar-command'](...args),
        stopSpeech:()=>window.dispatchEvent(new Event('audit-speech-stop'))
      });
      if(!answer||owner!==generation||version!==epoch||(!active&&answer.message!=='opened'))return;
      if(answer.message==='help')el('commands').open=true;
      feedback.hidden=false;
      el('response').textContent=commandResult(answer,lang());
      if(answer.message!=='interrupted'&&(answer.message!=='pointed'||innerWidth>760))
        feedback.scrollIntoView({block:'nearest'});
    }finally{
      if(owner===generation&&version===epoch){localBusy=false;controls()}
    }
  }
  el('dismiss').onclick=dismiss;
  el('decline').onclick=cancelVoice;
  el('accept').onclick=event=>{
    if(!event.isTrusted||!pending||pending.owner!==owner||document.body.dataset.hearing!=='on')return;
    void local(pending.command);
  };
  new MutationObserver(()=>{
    if(document.body.dataset.hearing!=='on')cancelVoice();
  }).observe(document.body,{attributes:true,attributeFilter:['data-hearing']});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)cancelVoice()});
  function controls(){
    const command=localCommand(input.value);
    const empty=!input.value.trim();
    for(const button of modeButtons)button.disabled=switching||!confirm.hidden;
    input.disabled=switching;
    el('empty').hidden=!loaded||messages.length>0;
    el('send').disabled=switching||localBusy||(busy&&!command)||empty||!confirm.hidden;
    for(const button of el('examples').children)button.disabled=!empty&&!command;
    el('clear').disabled=switching||busy||!messages.length;
    el('refresh').disabled=el('delete').disabled=switching||busy;
  }
  function render(next){
    if(historyLanguage===lang()&&next.length===messages.length&&next.every((m,i)=>
      m.id===messages[i].id&&m.text===messages[i].text&&m.role===messages[i].role&&m.at===messages[i].at))return;
    historyLanguage=lang();
    messages=next;
    decisions.detach();
    history.replaceChildren(...messages.map(message=>{
      const item=document.createElement('article');
      item.className='chat-'+message.role;
      const label=document.createElement('small');
      label.textContent=(message.role==='user'?t('Вы'):t('Ассистент'))+' · '+
        new Date(message.at).toLocaleTimeString(document.documentElement.lang,{hour:'2-digit',minute:'2-digit'});
      const body=document.createElement('div');
      body.textContent=message.text;
      item.append(label,body);
      if(mode==='online')decisions.attach(item,message);
      return item;
    }));
    if(pinned)history.scrollTop=history.scrollHeight;
  }
  async function request(method,background=false,spoken){
    if(method==='chat-send'){
      const command=localCommand(spoken??input.value);
      if(command){
        if(spoken!==undefined)offerVoice(command,spoken);
        else if(available()){
          input.value='';
          await local(command,true);
        }
        // Never forward a command, including an unconfirmed voice command.
        return;
      }
    }
    if(owner===null||switching||busy||(!active&&!spoken)||(spoken&&!confirm.hidden))return;
    if(!background){cancelVoice();dismiss()}
    const generation=owner,version=epoch,text=spoken??input.value;
    const sending=method==='chat-send';
    busy=true;
    controls();
    if(!background)el('status').textContent=sending?t('Ассистент отвечает…'):'';
    try{
      const data=await (sending?api[method](text,generation,mode):api[method](generation,mode));
      if(generation!==owner||version!==epoch)return;
      if(method==='chat-clear'&&mode==='online')decisions.cleared();
      loaded=true;
      const updated=sending?[...messages,...data]:data;
      render(mode==='offline'?updated.slice(-40):updated);
      if(sending){
        if(!spoken&&input.value===text)input.value='';
        window.dispatchEvent(new CustomEvent('audit-reply',{detail:{text:data[1].text,generation}}));
        history.scrollTop=history.scrollHeight;
      }
      el('status').textContent='';
    }catch(error){
      if(generation===owner&&version===epoch)el('status').textContent=errorText(error);
    }finally{
      if(generation===owner&&version===epoch){busy=false;controls()}
    }
  }
  // A scripted requestSubmit() can produce a trusted submit event. Require the
  // original click or key event for commands, including the launch shortcut.
  function sendCommand(event){
    event.preventDefault();
    if(event.isTrusted&&!el('send').disabled)void request('chat-send');
  }
  el('send').onclick=event=>{if(localCommand(input.value))sendCommand(event)};
  el('form').onsubmit=event=>{
    event.preventDefault();
    if(!localCommand(input.value)&&!el('send').disabled)void request('chat-send');
  };
  input.oninput=controls;
  input.onkeydown=event=>{
    if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing){
      if(localCommand(input.value))return sendCommand(event);
      event.preventDefault();
      el('form').requestSubmit();
    }
  };
  el('refresh').onclick=()=>request('chat-history');
  el('clear').onclick=()=>{cancelVoice();dismiss();confirm.hidden=false;controls();el('cancel').focus()};
  el('cancel').onclick=()=>{confirm.hidden=true;controls();el('clear').focus()};
  el('delete').onclick=()=>{confirm.hidden=true;void request('chat-clear')};
  function visible(value){
    buttons.cancel();
    active=value;
    cancelVoice();
    dismiss();
    el('commands').open=false;
    if(active){localize();render(messages)}
    clearInterval(timer);
    confirm.hidden=true;
    controls();
    if(!active)return;
    if(pinned)history.scrollTop=history.scrollHeight;
    void request('chat-history');
    timer=setInterval(()=>{
      if(mode==='online'&&!document.hidden&&confirm.hidden)void request('chat-history',true);
    },10000);
  }
  function bind(generation,nextMode='online'){
    if(generation===owner&&mode===nextMode)return;
    epoch++;
    switching=loaded=false;
    pinned=true;
    hearing.reset();
    owner=generation;
    mode=nextMode;
    onMode(generation,mode);
    busy=localBusy=false;
    messages=[];
    decisions.detach();
    history.replaceChildren();
    input.value=el('status').textContent='';
    visible(active&&owner!==null);
  }
  return {visible,bind,translate(){if(active){localize();render(messages);controls()}}};
}
