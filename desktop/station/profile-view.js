const $=id=>document.getElementById(id);
const showText=(element,text)=>{if(element.textContent!==text)element.textContent=text};
const fields=['nickname','status','created','login'];

// Bind every reading to the visible screen and current Audit account. The
// renderer never persists private fields or reopens them on a later visit.
export function mountProfile(api,t){
  let owner=null,screen='',online=false,details=null,notice='',sequence=0;
  let revision=0,reading=null,measuring=false,timer=null;
  const reveal=$('profile-reveal'),panel=$('profile-data');
  const current=page=>owner!==null&&screen===page&&!document.hidden;
  function dateText(value,withTime=false){
    if(!value||!Number.isFinite(Date.parse(value)))return t('Не указано');
    return new Intl.DateTimeFormat(document.documentElement.lang,
      {dateStyle:'medium',timeStyle:withTime?'short':undefined}).format(new Date(value));
  }
  function paintDetails(){
    reveal.disabled=!online||notice==='loading';
    reveal.setAttribute('aria-expanded',String(!!details));
    showText(reveal,t(details?'Скрыть данные':'Показать данные'));
    showText($('profile-hint'),t(!online?'Для просмотра подключитесь к Orchestra.':
      notice==='loading'?'Подождите…':notice==='error'?'Не удалось проверить профиль. Повторите вход.':
      'При смене раздела данные скроются.'));
    panel.hidden=!details;
    if(!details){
      for(const field of fields)$('profile-'+field).textContent='';
      return;
    }
    $('profile-nickname').textContent=details.nickname||t('Не указано');
    $('profile-status').textContent=details.statusText||t('Не указано');
    $('profile-created').textContent=dateText(details.createdAt);
    $('profile-login').textContent=dateText(details.lastLoginAt,true);
  }
  function conceal(){
    sequence++;
    details=null;
    notice='';
    paintDetails();
  }
  reveal.onclick=async event=>{
    if(!event.isTrusted||reveal.disabled||!online||!current('account'))return;
    if(details){conceal();return}
    const request=++sequence;
    notice='loading';
    paintDetails();
    try{
      const data=await api['owner-profile'](owner);
      if(sequence!==request||!current('account')||!online)return;
      if(!data)throw Error();
      details=data;
      notice='';
    }catch{
      if(sequence===request)notice='error';
    }finally{
      if(sequence===request)paintDetails();
    }
  };
  function paintMetrics(){
    const format=new Intl.NumberFormat(document.documentElement.lang,{maximumFractionDigits:1});
    let valid=0;
    for(const key of ['cpu','ram','disk']){
      const box=$('pc-'+key);
      const used=reading?.[key+'Used'],total=reading?.[key+'Total'];
      const value=key==='cpu'?reading?.cpuPercent:
        Number.isFinite(used)&&Number.isFinite(total)&&total>0&&used>=0&&used<=total?100*used/total:null;
      const available=Number.isFinite(value)&&value>=0&&value<=100;
      const percent=available?Math.round(value):0;
      if(available)valid++;
      box.querySelector('circle:last-child').setAttribute('stroke-dasharray',percent+' 100');
      showText(box.querySelector('strong'),available?percent+'%':'—');
      const caption=key==='cpu'?t('Нагрузка'):available?
        format.format(used/1e9)+' / '+format.format(total/1e9)+' '+t('ГБ'):'—';
      showText(box.querySelector('span'),caption);
    }
    showText($('pc-status'),t(valid?'Данные доступны только на этом ПК':measuring?'Измерение…':'Нет показаний'));
  }
  async function measure(){
    if(!current('overview'))return;
    const request=++revision;
    measuring=true;
    if(!reading)paintMetrics();
    let data;
    try{data=await api['pc-stats'](owner)}catch{data=null}
    if(request!==revision||!current('overview'))return;
    measuring=false;
    reading=data;
    paintMetrics();
    timer=setTimeout(measure,3200);
  }
  function reset(){
    revision++;
    clearTimeout(timer);
    measuring=false;
    reading=null;
    paintMetrics();
    conceal();
    void measure();
  }
  document.addEventListener('visibilitychange',reset);
  window.addEventListener('blur',conceal);
  return {
    visible(name){
      if(screen===name)return;
      screen=name;
      reset();
    },
    translate(){paintMetrics();paintDetails()},
    bind(state){
      const next=state?.actor&&state.isAgent===false&&Number.isSafeInteger(state.accountGeneration)?state.accountGeneration:null;
      const connected=next!==null&&state.orchestraOnline===true;
      const changed=next!==owner,connectionChanged=online!==connected;
      owner=next;
      online=connected;
      for(const id of ['owner-home','pc-summary','owner-details','identity-initial','identity-caption'])$(id).hidden=owner===null;
      $('owner-tools').hidden=owner===null;
      $('overview-account').hidden=owner!==null;
      $('account-security').hidden=!!(state?.isAgent&&state.actor);
      showText($('owner-name'),owner===null?'':state.actor);
      showText($('identity-initial'),owner===null?'':Array.from(state.actor.trim())[0]?.toLocaleUpperCase()||'');
      showText($('owner-mode'),owner===null?'':t(state.chatMode==='offline'?'На этом ПК':'Общий чат'));
      if(changed)reset();
      else if(connectionChanged)conceal();
    }
  };
}
