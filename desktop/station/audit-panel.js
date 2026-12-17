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
  const chooser=$('vrm-choose'),reset=$('vrm-reset'),scale=$('vrm-scale'),status=$('vrm-feedback');
  let applied=100,revision=0;
  function showScale(percent){
    scale.value=String(percent);
    $('vrm-value').value=percent+'%';
  }
  async function configure(event,action){
    if(!event.isTrusted||pending||generation===null||!ready||$('screen-character').hidden)return;
    const owner=generation,request=++revision,percent=Number(scale.value);
    status.textContent='';
    pending=true;
    refresh();
    try{
      const answer=await api['vrm-setting'](owner,action,...(action==='scale'?[percent]:[]));
      if(owner!==generation||request!==revision||!ready)return;
      if(answer?.ok){
        if(action==='scale')applied=percent;
        if(action==='reset')applied=100;
        if(action!=='scale')status.textContent=t(action==='choose'?'Модель выбрана для этого сеанса.':'Восстановлены исходная модель и размер.');
      }else if(answer?.status!=='cancelled'){
        status.textContent=t(answer?.status==='invalid'?'Выберите автономный файл VRM 0.x или 1.0 до 24 МиБ.':'Перезапустите персонажа в своём профиле Audit.');
      }
    }catch{
      if(owner===generation&&request===revision)status.textContent=t('Перезапустите персонажа в своём профиле Audit.');
    }finally{
      if(owner===generation&&request===revision){
        pending=false;
        showScale(applied);
        refresh();
      }
    }
  }
  chooser.onclick=e=>configure(e,'choose');
  reset.onclick=e=>configure(e,'reset');
  scale.oninput=()=>{$('vrm-value').value=scale.value+'%'};
  scale.onchange=e=>configure(e,'scale');
  const refresh=()=>{
    chooser.disabled=reset.disabled=scale.disabled=!ready||pending;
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
    revision++;
    showScale(applied=100);
    status.textContent='';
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
    if(!ready){
      revision++;
      pending=false;
      feedback.textContent=status.textContent='';
      showScale(applied=100);
    }
    $('character-start').hidden=online;
    $('character-start').disabled=state.personalRunning;
    $('character-open').hidden=!online||ready;
    $('character-open').disabled=!online;
    $('audit-stop').hidden=!state.personalRunning;
    $('character-hint').textContent=t(ready?'Настройте модель и выберите движение.':
      online?'Откройте персонажа, чтобы управлять его движениями.':
      state.personalRunning?'Узел запускается':'Запустите узел на ПК, чтобы показать персонажа. Общий чат работает и без него.');
    refresh();
  }};
}
