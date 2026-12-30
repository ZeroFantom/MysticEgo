import {mountProfile} from './profile-view.js';
import {mountDevices} from './device-view.js';
import {mountEnvironment} from './audit-environment-view.js';
import {renderStation} from './agent-readiness.js';
import {mountDownloadCheck} from './download-view.js';
import {mountPeripheralCheck} from './peripheral-check.js';
import {mountSpeechOutput} from './speech-output.js';
import {mountCloudVoice} from './cloud-voice-view.js';
import {mountButtonGuide} from './assistant-buttons.mjs';
import {mountCharacter,renderConnections} from './audit-panel.js';
import {mountChat} from './chat-view.js';
import {mountFrame} from '../control/window-frame.js';
import {mountDesktopUpdate} from '../control/desktop-update-view.js';
import {renderReleaseHighlights} from '../control/release-highlights.js';
import {mountDecisions} from './knowledge/decisions-view.js';
import {mountKnowledge} from './knowledge/view.js';
import {initEffects} from '../control/effects.js';
import {applyPresentation,captureStatic,fonts,languages,t} from '../control/presentation.js';
const $=id=>document.getElementById(id);
const api=window.station;
mountDesktopUpdate($('desktop-update-root'),window.desktopUpdates);
const decisions=mountDecisions($('decisions'),window.auditKnowledge);
const screens=[...document.querySelectorAll('.station-nav [data-screen]')];
for(const button of screens)button.onclick=()=>showScreen(button.dataset.screen);
const profile=mountProfile(api,t);
const character=mountCharacter(api,t,run);
const chat=mountChat(api,t,showScreen,mountButtonGuide(api,screens),(generation,mode)=>speech.bind(generation,mode),decisions);
const devices=mountDevices(api,t);
const environment=mountEnvironment(api,t);
const cloudVoice=mountCloudVoice(api,t);
const speech=mountSpeechOutput(api,t);
const peripherals=mountPeripheralCheck(t);
const downloads=mountDownloadCheck(t);
$('mcp-menu').onclick=()=>run(api['mcp-menu']);
function showPassword(visible){
  $('password').type=visible?'text':'password';
  $('toggle-password').setAttribute('aria-label',t(visible?'Скрыть пароль':'Показать пароль'));
}
$('toggle-password').onclick=()=>showPassword($('password').type==='password');
function showScreen(name, focusHeading=true){
  const selected=screens.find(item=>item.dataset.screen===name&&!item.hidden);
  if(!selected)return;
  for(const item of screens){
    const active=item===selected;
    $('screen-'+item.dataset.screen).hidden=!active;
    item.classList.toggle('active',active);
    if(active)item.setAttribute('aria-current','page');
    else item.removeAttribute('aria-current');
  }
  document.body.dataset.screen=name;
  profile.visible(name);
  document.querySelector('.station-main').scrollTop=0;
  $('screen-title').textContent=selected.lastElementChild.textContent;
  if(name!=='account')showPassword(false);
  $('workspace').scrollTop=0;
  if(focusHeading)$('screen-title').focus({preventScroll:true});
  chat.visible(name==='chat');
  speech.visible(name==='chat');
  if(name!=='tools')downloads.reset();
  if(name!==(document.body.dataset.product==='agent'?'tools':'devices'))peripherals.reset();
}
for(const button of document.querySelectorAll('[data-open-screen]')){
  button.onclick=()=>showScreen(button.dataset.openScreen);
}
// Shortcuts only navigate. The session controls inside the conversation remain opt-in.
for(const button of document.querySelectorAll('[data-audit-target]')){
  button.onclick=()=>{
    if(button.closest('[hidden]'))return;
    showScreen('chat',false);
    const target=$(button.dataset.auditTarget);
    if($('screen-chat').hidden||target.hidden)return;
    if(target.tagName==='DETAILS')target.open=true;
    (target.querySelector('summary')||target).focus({preventScroll:true});
    target.scrollIntoView({block:'center'});
  };
}
let lastState,refreshId=0,renderedId=0;
let initialized=false,centralEdited=false,register=false;
let documents=null;
let documentRequest=0,signingIn=false;
const effects=initEffects($('design'),{onChange:patch=>void savePref(patch)});
const guestLanguage=languages.find(([code])=>code.split('-')[0]===navigator.language.split('-')[0])?.[0]??'en';
let prefs={language:guestLanguage,font:'modern'},owner=null,serverGeneration=0,preferenceGeneration=0,saveChain=Promise.resolve();
let duplicateBusy=false;
let diagnosticsRequest=0;
try{prefs={...prefs,...JSON.parse(localStorage.getItem('mysticego.desktop.guest.presentation')||'{}')}}catch{}
const host=$('presentation-controls');
const languageSelect=document.createElement('select'),fontSelect=document.createElement('select');
languageSelect.append(...languages.map(([id,label])=>new Option(label,id)));
fontSelect.append(...fonts.map(([id,label])=>new Option(label,id)));
for(const [caption,input] of [['Язык',languageSelect],['Шрифт',fontSelect]]){
 const label=document.createElement('label');label.textContent=caption;label.append(input);host.append(label);
}
captureStatic(document.body);
const knowledge=mountKnowledge($('knowledge'),window.auditKnowledge);
function syncKnowledge(visible,generation){
  knowledge.update({visible,generation,language:prefs.language});
  decisions.update({visible:visible&&typeof window.auditKnowledge?.decisions==='function',generation,language:prefs.language});
  const jump=$('knowledge-jump');
  jump.hidden=$('knowledge').hidden;
  const label=$('knowledge-title').textContent;
  if(jump.textContent!==label)jump.textContent=label;
}
$('knowledge-jump').onclick=()=>{
  const section=$('knowledge');
  if(section.hidden)return;
  section.scrollIntoView({block:'start',behavior:'instant'});
  const input=section.querySelector('form:not([hidden]) input:enabled');
  (input||section.querySelector('button:enabled:not([hidden])'))?.focus({preventScroll:true});
};
function applyPrefs(){
 effects?.applyAccount(prefs);
 applyPresentation(prefs);
 if(!$('knowledge').hidden)syncKnowledge(true,serverGeneration);
 showPassword($('password').type==='text');
 for(const check of $('registration-scopes').querySelectorAll('input')){
   check.nextSibling.nodeValue=t('permission.'+check.value);
 }
 if(lastState){
   $('product-subtitle').textContent=t(lastState.isAgent?'Клубная рабочая станция':'Личный профиль MysticEgo');
   if(!lastState.actor)$('rail-owner').textContent=t('Гость');
 }
 if(lastState&&!lastState.isAgent){
   $('tools-shortcut').querySelector('strong').textContent=t('Устройства и подсветка');
   $('home').textContent=t(lastState.personalRunning?'Узел запускается':'Запустить узел');
   renderConnections(lastState,t);
   character.bind(lastState);
 }
 profile.translate();
 if(lastState)profile.bind(lastState);
 chat.translate();
 for(const button of screens){
   const text=button.lastElementChild.textContent;
   button.title=text;
   button.setAttribute('aria-label',text);
   if(button.hasAttribute('aria-current'))$('screen-title').textContent=text;
 }
 environment.render();devices.render();languageSelect.value=prefs.language;fontSelect.value=prefs.font;$('global-panel').dataset.options='';$('login-title').textContent=t(register?'Создайте аккаунт Audit':'Войдите в MysticEgo');$('login-button').textContent=t(register?'Создать аккаунт':'Войти');$('register').textContent=t(register?'У меня есть аккаунт':'Создать аккаунт');}
applyPrefs();
async function savePref(patch){
 const generation=preferenceGeneration,expected=serverGeneration;prefs={...prefs,...patch};applyPrefs();
 if(!owner){try{localStorage.setItem('mysticego.desktop.guest.presentation',JSON.stringify(prefs))}catch{};return}
 saveChain=saveChain.then(async()=>{if(generation!==preferenceGeneration)return;try{await api.presentation(expected,patch);if(generation===preferenceGeneration)$('presentation-status').textContent=''}catch{if(generation===preferenceGeneration)$('presentation-status').textContent=t('Настройки не синхронизированы')}});
 await saveChain;
}
languageSelect.onchange=()=>void savePref({language:languageSelect.value});
fontSelect.onchange=()=>void savePref({font:fontSelect.value});
async function bindOwner(next,expected){
 if(next===owner&&expected===serverGeneration)return;
 syncKnowledge(false,expected);
 peripherals.reset();
 $('peripherals').hidden=!next;
 owner=next;serverGeneration=expected;const generation=++preferenceGeneration;
 diagnosticsRequest++;
 $('diagnostics-result').textContent='';
 $('duplicate-results').replaceChildren();$('duplicate-status').textContent='';
 prefs={language:guestLanguage,font:'modern'};applyPrefs();$('presentation-status').textContent='';
 if(!next){languageSelect.disabled=fontSelect.disabled=false;$('design').inert=false;try{prefs={...prefs,...JSON.parse(localStorage.getItem('mysticego.desktop.guest.presentation')||'{}')}}catch{}applyPrefs();return}
 languageSelect.disabled=fontSelect.disabled=true;$('design').inert=true;
 try{const result=await api.presentation(expected);if(generation===preferenceGeneration){prefs={...prefs,...result};applyPrefs()}}
 catch{if(generation===preferenceGeneration)$('presentation-status').textContent=t('Настройки не синхронизированы')}
 finally{if(generation===preferenceGeneration){languageSelect.disabled=fontSelect.disabled=false;$('design').inert=false}}
}
async function refresh(){
  const requestId=++refreshId;
  const state=await api.snapshot();
  // Accept the newest response even if health checks take longer than the poll interval.
  if(requestId<=renderedId)return;
  renderedId=requestId;
  // Ignore a slow snapshot from before sign-out.
  if(Number.isSafeInteger(state.accountGeneration)&&state.accountGeneration<serverGeneration)return;
  renderReleaseHighlights(state.releaseHighlights,api['release-highlights-dismiss']);
  const node=state.node,authorized=Boolean(state.actor);
  downloads.bind(state);
  const canChat=authorized&&state.isAgent===false&&Number.isSafeInteger(state.accountGeneration);
  environment.bind(state.isAgent===false);
  devices.bind(authorized&&state.isAgent===false?state.accountGeneration:null,state.actor);
  chat.bind(canChat?state.accountGeneration:null,state.chatMode);
  $('notice-preference').hidden=!canChat;
  if(!$('message-notices').disabled)$('message-notices').checked=state.features.messageNotices!==false;
  cloudVoice.bind(authorized&&state.isAgent===false?state.accountGeneration:null);

  for(const name of ['chat','character','devices'])screens.find(item=>item.dataset.screen===name).hidden=!canChat;
  if(!canChat&&['chat','character','devices'].includes(document.body.dataset.screen))showScreen('overview',false);
  const opening=canChat&&lastState?.accountGeneration!==state.accountGeneration;
  lastState=state;
  profile.bind(state);
  void bindOwner(state.actor?JSON.stringify([state.central,state.actor]):null,state.accountGeneration);

  document.body.dataset.product=state.isAgent?'agent':'audit';
  const product=state.isAgent?'AgentDesktop':'AuditDesktop';
  $('product-title').textContent=product;
  if(document.title!==product+' · MysticEgo')document.title=product+' · MysticEgo';
  $('connections').hidden=state.isAgent;
  $('state').hidden=!state.isAgent;
  if(state.isAgent&&$('peripherals').parentElement!==$('screen-tools'))$('screen-tools').prepend($('peripherals'));
  if(!state.isAgent){
    $('tools-shortcut').dataset.openScreen='devices';
    $('tools-shortcut').querySelector('strong').textContent=t('Устройства и подсветка');
    character.bind(state);
  }
  if(opening||!document.body.dataset.screen){
    if(opening)$('message').textContent='';
    if(!opening||$('screen-chat').hidden)showScreen(canChat?'chat':'overview',false);
  }
  $('product-subtitle').textContent=state.isAgent?t("Клубная рабочая станция"):t("Личный профиль MysticEgo");
  const icon=state.isAgent?'agent-icon.png':'audit-icon.png';
  if($('product-icon').getAttribute('src')!==icon)$('product-icon').src=icon;
  $('audit-hero').hidden=state.isAgent;
  $('audit-sign-in').hidden=authorized;
  $('audit-controls').hidden=state.isAgent||!authorized;
  $('rail-owner').textContent=state.actor||t('Гость');
  const toolsNav=screens.find(item=>item.dataset.screen==='tools');
  toolsNav.hidden=$('tools-shortcut').hidden=!authorized;
  if(!authorized&&!$('screen-tools').hidden)showScreen('overview',false);
  $('screen-title').textContent=screens.find(item=>item.hasAttribute('aria-current')).lastElementChild.textContent;
  $('device-card').hidden=!state.isAgent;
  $('register').hidden=state.isAgent;
  $('audit-quick').hidden=!authorized||state.isAgent!==false;
  $('home').hidden=!canChat||state.personalOnline;
  if(!initialized){$('allow').checked=state.features.allow;$('processes').value=state.features.processes;initialized=true}
  if(!centralEdited&&state.central)$('central').value=state.central;
  const nearby=$('local-presence');
  nearby.hidden=!state.nearbyLocal||authorized;
  if(!nearby.hidden)nearby.textContent=t("В сети есть клуб MysticEgo. Вход остаётся личным.");
  const signedInNow=authorized&&!$('login-box').hidden;
  $('identity').hidden=!authorized;$('login-box').hidden=authorized;$('identity-name').textContent=state.actor??'';
  if(!state.isAgent&&signedInNow&&!$('screen-account').hidden)showScreen('overview');
  if(state.isAgent)renderStation(state,t);
  else renderConnections(state,t);
  const global=$('global-panel');
  global.parentElement.hidden=!state.isAgent&&!state.globals.length;
  const tag=JSON.stringify([prefs.language,state.globals]);
  if(global.dataset.options!==tag){
    global.dataset.options=tag;
    global.replaceChildren(new Option(t('Global в браузере'),''),...state.globals.map(org=>new Option(org.name,org.id)));
  }
  global.disabled=!state.globals.length;
  const team=state.team;
  $('team').hidden=!team;
  if(team){
    const labels={pending:'Заявка на рассмотрении',approved:'Доступ выдан',rejected:'Заявка отклонена',revoked:'Доступ отозван'};
    $('team-status').textContent=team.error?t("Не удалось загрузить статус команды."):team.owner?t("Главный разработчик"):t(labels[team.status]??'Можно подать заявку.');
    $('team-apply').hidden=team.error||team.owner||['pending','approved'].includes(team.status);
    $('orchestra').hidden=team.error||!team.owner&&team.status!=='approved';
  }
  $('join-form').hidden=!state.isAgent||!!node;
  $('import').hidden=!state.isAgent||node?.kind==='agent';$('start').hidden=$('stop').hidden=!authorized||!node;
  $('companion').hidden=!node;
  $('start').disabled=!node||state.running||state.online;$('stop').disabled=!state.running;
  $('companion').disabled=!state.online||!['audit','agent'].includes(node?.kind)||node?.kind==='audit'&&!authorized;
  $('home').disabled=!authorized||state.personalOnline||state.personalRunning;
  $('home').textContent=t(state.personalRunning?'Узел запускается':'Запустить узел');
  $('audit-companion').disabled=!state.personalOnline;
  $('avatar-hint').hidden=state.isAgent||!authorized||state.personalOnline;
  $('audit-stop').disabled=!state.personalRunning;
  $('folder').hidden=!authorized;
  $('allow').disabled=$('processes').disabled=state.running||state.personalRunning;$('record').disabled=state.recording;$('finish').disabled=!state.recording;
  $('apps').hidden=!authorized||Boolean(node&&!['audit','agent'].includes(node.kind));
  $('app-add').disabled=$('app-remove').disabled=state.running||state.personalRunning;
  $('app-list').textContent=Object.keys(state.features.apps||{}).join(' · ');
  $('automation').hidden=!authorized||state.platform!=='win32'||Boolean(node&&!['audit','agent'].includes(node.kind));
  $('personal-diagnostics').hidden=!authorized||state.isAgent;
  syncKnowledge(state.knowledgeReady===true&&authorized&&!state.isAgent,state.accountGeneration);
  $('duplicate-search').hidden=!authorized||state.isAgent||state.platform!=='linux';
  $('logs').hidden=state.logs.length===0;
  $('empty-log').hidden=state.logs.length>0;
  const logs=state.logs.join('\n');if($('logs').textContent!==logs){$('logs').textContent=logs;$('logs').scrollTop=$('logs').scrollHeight}
}
async function run(action){
  $('message').textContent='';
  try{const result=await action();if(typeof result==='string')$('message').textContent=result;await refresh()}
  catch(error){
    const secure='Для входа нужен защищённый адрес HTTPS.';
    $('message').textContent=error.message?.endsWith(secure)?t(secure):error.message;
  }
}
function resetDocuments(){
  documentRequest++;
  documents=null;
  $('registration-document-box').hidden=true;
  $('documents-loading').hidden=$('documents-failure').hidden=$('terms-warning').hidden=true;
  $('accept-terms').checked=false;
  $('registration-scopes').replaceChildren();
  $('login-button').disabled=register||signingIn;
}
async function loadRegistrationDocuments(){
  resetDocuments();
  if(!register)return;
  const request=documentRequest;
  $('documents-loading').hidden=false;
  try{
    const result=await api['registration-documents']($('central').value);
    if(request!==documentRequest)return;
    for(const scope of result.scopes){
      const label=document.createElement('label'),check=document.createElement('input');
      check.type='checkbox';
      check.value=scope;
      label.append(check,document.createTextNode(t('permission.'+scope)));
      $('registration-scopes').append(label);
    }
    documents=result;
    $('registration-document-box').hidden=false;
    $('login-button').disabled=signingIn;
  }catch{
    if(request===documentRequest)$('documents-failure').hidden=false;
  }finally{
    if(request===documentRequest)$('documents-loading').hidden=true;
  }
}
$('documents-retry').onclick=()=>void loadRegistrationDocuments();
$('accept-terms').onchange=()=>{$('terms-warning').hidden=true};
$('central').oninput=()=>{
  $('password').value='';
  centralEdited=true;
  resetDocuments();
};
$('central').onchange=()=>{
  $('password').value='';
  centralEdited=true;
  void loadRegistrationDocuments();
};
for(const [button,kind] of [['terms-document','terms'],['privacy-document','privacy'],['license-document','license']]){
  $(button).onclick=()=>void run(()=>api['registration-document-open'](kind,$('central').value));
}
function setRegistration(enabled){
  showPassword(false);
  register=enabled;
  if(!register)$('nickname').value='';
  $('nickname-label').hidden=!register;$('nickname').required=register;
  $('login-title').textContent=register?t("Создайте аккаунт Audit"):t("Войдите в MysticEgo");
  $('login-button').textContent=register?t("Создать аккаунт"):t("Войти");
  $('register').textContent=register?t("У меня есть аккаунт"):t("Создать аккаунт");
  $('password').autocomplete=register?'new-password':'current-password';
  void loadRegistrationDocuments();
}
$('register').onclick=()=>setRegistration(!register);
$('login-form').onsubmit=event=>{
  event.preventDefault();
  if(signingIn||register&&!documents)return;
  if(register&&documents.required&&!$('accept-terms').checked){
    $('terms-warning').hidden=false;
    $('accept-terms').focus();
    return;
  }
  signingIn=true;
  $('register').disabled=$('login-button').disabled=true;
  void run(async()=>{
    try{
      const result=await api.auth({login:$('login').value,password:$('password').value,register,nickname:$('nickname').value,
        central:$('central').value,
        termsVersion:documents?.terms?.version,privacyVersion:documents?.privacy?.version,licenseVersion:documents?.license?.version,permissionPolicyVersion:documents?.permissionPolicyVersion,enabledScopes:Array.from($('registration-scopes').querySelectorAll('input:checked'),el=>el.value)});
      if(register)setRegistration(false);
      return result;
    }
    finally{
      showPassword(false);
      $('password').value='';
      signingIn=false;
      $('register').disabled=false;
      $('login-button').disabled=register&&!documents;
    }
  });
};
$('join-form').onsubmit=event=>{
  event.preventDefault();
  const text=$('invitation');
  void run(async()=>{const result=await api['club-join'](text.value);text.value='';return result});
};
$('import').onclick=()=>run(api.import);
$('start').onclick=()=>run(()=>api.start({allow:$('allow').checked,processes:$('processes').value}));
$('stop').onclick=()=>run(api.stop);
$('home').onclick=()=>run(api.home);
$('team-apply').onclick=async()=>{
  $('team-apply').disabled=true;
  try{await run(api['team-apply']);}finally{$('team-apply').disabled=false;}
};
$('orchestra').onclick=()=>run(api.orchestra);
$('global-panel').onchange=event=>{const id=event.currentTarget.value;event.currentTarget.value='';if(id)void run(()=>api.global(id))};
$('account-security').onclick=()=>run(()=>api['account-security']($('central').value));
$('message-notices').onchange=async event=>{
  const box=event.target;
  if(!event.isTrusted||lastState?.isAgent!==false||!lastState.actor){
    box.checked=lastState?.features.messageNotices!==false;
    return;
  }
  box.disabled=true;
  try{await run(()=>api['message-notices'](lastState.accountGeneration,box.checked))}
  finally{box.disabled=false;box.checked=lastState.features.messageNotices!==false}
};
$('logout').onclick=()=>{
  downloads.reset();
  profile.bind(null);
  chat.bind(null);
  cloudVoice.bind(null);
  speech.bind(null);
  character.clear();
  peripherals.reset();
  $('diagnostics-result').textContent='';
  diagnosticsRequest++;
  return run(api.logout);
};
$('companion').onclick=()=>run(()=>api.companion('device'));
$('audit-companion').onclick=()=>run(()=>api.companion('audit'));
$('audit-stop').onclick=()=>run(api['audit-stop']);
$('app-add').onclick=()=>run(()=>api.app($('app-alias').value,false));
$('app-remove').onclick=()=>run(()=>api.app($('app-alias').value,true));
$('record').onclick=()=>run(()=>api.record($('record-process').value));
$('finish').onclick=()=>run(api['finish-record']);
$('folder').onclick=()=>run(api.folder);
$('diagnostics-read').onclick=async()=>{
  const generation=serverGeneration, request=++diagnosticsRequest;
  const button=$('diagnostics-read'), result=$('diagnostics-result');
  const current=()=>owner && request===diagnosticsRequest && generation===serverGeneration;
  button.disabled=true;
  result.textContent='';
  try{
    const info=await api['personal-diagnostics'](generation);
    if(current()){
      const platform={win32:'Windows',linux:'Linux',darwin:'macOS'}[info.platform]??info.platform;
      const number=new Intl.NumberFormat(prefs.language);
      result.textContent=[
        platform,
        t('Логические процессоры')+' '+(info.logicalProcessors??'—'),
        t('ОЗУ, МиБ')+' '+number.format(info.totalMiB),
        t('Свободно, МиБ')+' '+number.format(info.freeMiB),
      ].join(' · ');
    }
  }catch(error){if(current())result.textContent=error.message}
  finally{button.disabled=false}
};
$('duplicate-cancel').onclick=()=>{
  $('duplicate-cancel').disabled=true;
  void api['duplicate-cancel']().catch(()=>{});
};
$('duplicate-start').onclick=async()=>{
  if(duplicateBusy)return;
  const generation=serverGeneration;
  const status=$('duplicate-status'),results=$('duplicate-results');
  duplicateBusy=$('duplicate-start').disabled=true;
  $('duplicate-cancel').disabled=false;
  results.replaceChildren();
  status.textContent=t('Выберите папку в системном окне. Проверка начнётся после выбора.');
  try{
    const result=await api['duplicate-scan']();
    if(generation!==serverGeneration)return;
    if(result.status==='cancelled'){status.textContent=t('Поиск отменён.');return;}
    if(result.status==='limited'){status.textContent=t('Достигнут лимит проверки. Выберите папку меньшего размера.');return;}
    status.textContent=result.groups.length?t('Группы совпадений')+' · '+result.groups.length:t('Совпадений среди проверенных файлов нет.');
    if(result.skipped)status.textContent+=' '+t('Пропущено')+' · '+result.skipped;
    if(result.omitted)status.textContent+=' '+t('Показана часть совпадений.');
    for(const group of result.groups){
      const heading=document.createElement('h3'),list=document.createElement('ul');
      heading.textContent=t('Файлы')+' · '+group.files.length+' × '+group.size.toLocaleString(prefs.language)+' B';
      for(const file of group.files){
        const item=document.createElement('li');
        item.textContent=file;
        list.append(item);
      }
      results.append(heading,list);
    }
  }catch(error){
    if(generation===serverGeneration)status.textContent=error.message;
  }finally{
    duplicateBusy=$('duplicate-start').disabled=false;
    $('duplicate-cancel').disabled=true;
  }
};
refresh();window.setInterval(()=>refresh().catch(()=>{}),1600);



mountFrame();
