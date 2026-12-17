import {commandExamples,commandResult,commandText,executeCommand,localCommand} from './assistant-commands.mjs';
import {mountHearing} from './hearing-view.js';
// The account generation is never reused, even if the same person signs back in.
export function mountChat(api,t,showScreen,buttons){
  const el=id=>document.getElementById('chat-'+id);
  const history=el('history'),input=el('input'),confirm=el('confirm');
  let owner=null,active=false,busy=false,messages=[],timer;
  const hearing=mountHearing(api,t,()=>owner,text=>request('chat-send',false,text));
  let localBusy=false,pending,expiry,historyLanguage;
  const lang=()=>document.documentElement.lang;
  const label=key=>commandText(key,lang());
  const feedback=el('feedback'),approval=el('approval');
  function localize(){
    el('command-title').textContent=label('title');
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
    return owner!==null&&active&&!document.hidden&&confirm.hidden&&!localBusy;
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
    const generation=owner;
    localBusy=true;
    cancelVoice();
    dismiss();
    if(command.kind==='point'||command.kind==='press')input.focus({preventScroll:true});
    controls();
    try{
      const answer=await executeCommand(command,{
        generation,typed,current:()=>owner===generation,guide:buttons.guide,
        launch:(...args)=>api['assistant-launch'](...args),
        navigate:screen=>{
          showScreen(screen);
          return document.getElementById('screen-'+screen).hidden?'':document.getElementById('screen-title').textContent;
        },
        snapshot:()=>api.snapshot(),
        gesture:(...args)=>api['avatar-command'](...args),
        stopSpeech:()=>window.dispatchEvent(new Event('audit-speech-stop'))
      });
      if(!answer||owner!==generation||(!active&&answer.message!=='opened'))return;
      if(answer.message==='help')el('commands').open=true;
      feedback.hidden=false;
      el('response').textContent=commandResult(answer,lang());
      if(answer.message!=='interrupted'&&(answer.message!=='pointed'||innerWidth>760))
        feedback.scrollIntoView({block:'nearest'});
    }finally{
      if(owner===generation){localBusy=false;controls()}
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
    el('send').disabled=localBusy||(busy&&!command)||empty||!confirm.hidden;
    for(const button of el('examples').children)button.disabled=!empty&&!command;
    el('clear').disabled=busy||!messages.length;
    el('refresh').disabled=el('delete').disabled=busy;
  }
  function render(next){
    const pinned=history.scrollHeight-history.scrollTop-history.clientHeight<32;
    if(historyLanguage===lang()&&next.length===messages.length&&next.every((m,i)=>
      m.id===messages[i].id&&m.text===messages[i].text&&m.role===messages[i].role&&m.at===messages[i].at))return;
    historyLanguage=lang();
    messages=next;
    history.replaceChildren(...messages.map(message=>{
      const item=document.createElement('article');
      item.className='chat-'+message.role;
      const label=document.createElement('small');
      label.textContent=(message.role==='user'?t('Вы'):t('Ассистент'))+' · '+
        new Date(message.at).toLocaleTimeString(document.documentElement.lang,{hour:'2-digit',minute:'2-digit'});
      const body=document.createElement('div');
      body.textContent=message.text;
      item.append(label,body);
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
    if(owner===null||busy||(!active&&!spoken)||(spoken&&!confirm.hidden))return;
    if(!background){cancelVoice();dismiss()}
    const generation=owner,text=spoken??input.value;
    const sending=method==='chat-send';
    busy=true;
    controls();
    if(!background)el('status').textContent=sending?t('Ассистент отвечает…'):'';
    try{
      const data=await (sending?api[method](text,generation):api[method](generation));
      if(generation!==owner)return;
      render(sending?[...messages,...data]:data);
      if(sending){
        if(!spoken&&input.value===text)input.value='';
        window.dispatchEvent(new CustomEvent('audit-reply',{detail:{text:data[1].text,generation}}));
        history.scrollTop=history.scrollHeight;
      }
      if(!background)el('status').textContent='';
    }catch(error){
      if(generation===owner)el('status').textContent=error.message;
    }finally{
      if(generation===owner){busy=false;controls()}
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
    void request('chat-history');
    timer=setInterval(()=>{
      if(!document.hidden&&confirm.hidden)void request('chat-history',true);
    },10000);
  }
  return {visible,bind(generation){
    if(generation===owner)return;
    hearing.reset();
    owner=generation;
    busy=localBusy=false;
    messages=[];
    history.replaceChildren();
    input.value=el('status').textContent='';
    visible(active&&owner!==null);
  }};
}
