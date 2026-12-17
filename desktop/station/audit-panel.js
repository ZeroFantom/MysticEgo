import {commandResult,executeCommand,gestureLabel} from './assistant-commands.mjs';

const $=id=>document.getElementById(id);

export function renderConnections(state,t){
  const show=(id,status,copy)=>{
    const target=$(id);
    target.dataset.state=status;
    const value=target.querySelector('strong');
    if(value.textContent!==t(copy))value.textContent=t(copy);
  };
  if(!state.actor)show('orchestra-status','unknown','Нет входа');
  else if(state.orchestraOnline===true)show('orchestra-status','online','В сети');
  else if(state.orchestraOnline===false)show('orchestra-status','offline','Нет связи');
  else show('orchestra-status','unknown','Проверка');
  if(state.personalOnline)show('node-status','online','Запущен');
  else if(state.personalRunning)show('node-status','starting','Запускается');
  else show('node-status','offline','Выключен');
}

// Only existing avatar commands can be sent from this panel. No model output
// or free-form text is used as an action, target or executable.
export function mountCharacter(api,t,run){
  let generation=null,ready=false,pending=false;
  const actions=$('character-actions'),feedback=$('character-feedback');
  const buttons=new Map();
  const refresh=()=>{
    for(const [name,button] of buttons){
      button.disabled=!ready||pending;
      button.textContent=gestureLabel(name,document.documentElement.lang);
    }
  };
  for(const name of ['wave','smile','nod','sit','stretch','dance','crawl','think','celebrate','shrug','stop']){
    const button=document.createElement('button');
    button.type='button';
    button.id='character-'+name;
    button.className='secondary';
    button.onclick=async event=>{
      if(!event.isTrusted||pending||generation===null||!ready||$('screen-character').hidden)return;
      const owner=generation;
      pending=true;
      refresh();
      try{
        const result=await executeCommand(name,{
          generation:owner,current:()=>owner===generation,
          gesture:(...args)=>api['avatar-command'](...args),
          stopSpeech:()=>window.dispatchEvent(new Event('audit-speech-stop'))
        });
        if(owner===generation&&result)feedback.textContent=commandResult(result,document.documentElement.lang);
      }finally{
        if(owner===generation){pending=false;refresh()}
      }
    };
    buttons.set(name,button);
    actions.append(button);
  }
  function launch(button,action){
    button.onclick=async()=>{
      if(generation===null||button.disabled)return;
      button.disabled=true;
      await run(action);
    };
  }
  launch($('character-start'),api.home);
  launch($('character-open'),()=>api.companion('audit'));
  function clear(){
    generation=null;
    ready=pending=false;
    feedback.textContent='';
    refresh();
  }
  return {clear,bind(state){
    if(!state.actor||state.isAgent){clear();return}
    if(generation!==state.accountGeneration)clear();
    generation=state.accountGeneration;
    const online=state.personalOnline;
    ready=Boolean(online&&state.companionRunning);
    if(!ready)feedback.textContent='';
    $('character-start').hidden=online;
    $('character-start').disabled=state.personalRunning;
    $('character-open').hidden=!online||ready;
    $('character-open').disabled=!online;
    $('audit-stop').hidden=!state.personalRunning;
    $('character-hint').textContent=t(ready?'Выберите движение. Модель и масштаб можно изменить в меню персонажа.':
      online?'Откройте персонажа, чтобы управлять его движениями.':
      state.personalRunning?'Узел запускается':'Запустите узел на ПК, чтобы показать персонажа. Общий чат работает и без него.');
    refresh();
  }};
}
