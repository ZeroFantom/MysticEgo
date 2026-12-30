import {localPresence} from './local-presence.mjs';
import {claimStation} from './single-instance.mjs';
import {createVrmSettings} from './vrm-settings.mjs';
import {createAssistantLaunch} from './assistant-launch.mjs';
import {buttonPosition,createSpeechAvatar} from './speech-avatar.mjs';
import {createDevicePermissions} from './device-permissions.mjs';
import {createDeviceCatalog} from './device-catalog.mjs';
import {createDevicePackages} from './device-packages.mjs';
import {probeUsb} from './device-probe.mjs';
import {createRatbag} from './ratbag-led.mjs';
import {downloadNames} from './download-check.mjs';
import {createHearing} from './local-hearing.mjs';
import {createSpeechService} from './speech-service.mjs';
import {createEnvironmentCheck} from './audit-environment.mjs';
import {createEspeak} from './speech-espeak.mjs';
import {createCloudVoice} from './cloud-voice.mjs';
import {clearPersonalHistory,createOrchestraConnection,createPersonalChat} from './personal-chat.mjs';
import {createMessageNotices} from './message-notices.mjs';
import {frameOptions, installWindowFrame} from '../control/window-frame.mjs';
import interfaceMcp from '../interface-mcp.cjs';
import {app,BrowserWindow,screen,dialog,ipcMain,Menu,nativeImage,Notification,powerMonitor,safeStorage,shell,Tray} from 'electron';
import pairing from '../browser-pairing.cjs';
import updater from '../desktop-updates.cjs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash,randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import {mkdirSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {launch,json} from '../control/center.mjs';
import {createCredentialStore} from './knowledge/credentials.mjs';
import {createDecisionStore} from './knowledge/decision-store.mjs';
import {createDecisions} from './knowledge/decisions.mjs';
import {createKnowledgeSession} from './knowledge/session.mjs';
import {createObsidian} from './knowledge/obsidian.mjs';
import {developmentTeam} from './development-team.mjs';
import {createDuplicateSearch} from './duplicate-scan.mjs';
import {readPersonalDiagnostics} from './personal-diagnostics.mjs';
import {captureOwnerProfile,createOwnerPanel} from './owner-panel.mjs';
import {getDotnet} from '../launch-runtime.mjs';

const here=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(here,'../..');
const isAgent=process.argv.includes('--agent-desktop');
const product=isAgent?'AgentDesktop':'AuditDesktop';
const dataRoot=path.join((process.env.LOCALAPPDATA||process.env.XDG_DATA_HOME||path.join(app.getPath('home'),'.local','share')),'MysticEgo');
const legacyHome=path.join(dataRoot,'AuditDesktop');
const home=path.join(dataRoot,product);
const userData=path.join(home,'electron');
mkdirSync(userData,{recursive:true,mode:0o700});
app.setPath('userData',userData);
app.setName(product);
let updatesController;
const highlights=updater.createReleaseHighlights({app,root,product});
const runtime=path.join(root,'runtime','app','bin');
const installer=path.join(runtime,'MysticEgo.Installer.dll');
const layout=path.join(here,'index.html');
const launcher=pathToFileURL(layout).href;
const roles={audit:'Audit',agent:'Agent'};
const ports={audit:5350,agent:5300,global:5100,local:5200};
const dotnet=getDotnet(root);
const execute=promisify(execFile);
const logs=[];
const development=developmentTeam(json);
let teamStatus=null,teamChecked=0,teamRefresh,accountGeneration=0;
async function refreshTeam(force=false){
  if(!actor)return;
  if(teamRefresh||!force&&Date.now()-teamChecked<10000)return teamRefresh;
  const generation=accountGeneration;
  teamChecked=Date.now();
  teamRefresh=authorized().then(development.status).then(info=>{
    if(actor&&generation===accountGeneration)teamStatus=info;
  }).catch(()=>{
    if(actor&&generation===accountGeneration)teamStatus={error:true};
  }).finally(()=>{teamRefresh=null;});
  return teamRefresh;
}
let tray,quitRequested=false,agentPaused=false;
let window,recording,runner,companion,closing=false,profile,profileFile,assignment,actor,refreshing,discovering=false;
let screenLocked=false;
const devices=isAgent?null:createDeviceCatalog({
  probe:probeUsb,packages:createDevicePackages(),ratbag:createRatbag(),
  active:g=>!closing&&!screenLocked&&actor?.central?.startsWith('https://')&&g===accountGeneration&&
    window&&!window.isDestroyed()&&window.isVisible()&&!window.isMinimized(),
  authorize:createDevicePermissions({
    authorized,request:accountSecurityRequest,identity:peripheralIdentity,
    confirm:async scopes=>{
      const permissions=[];
      if(scopes.includes('peripherals'))permissions.push('Управлять периферией, запускать службу ratbagd и изменять подсветку.');
      if(scopes.includes('vendor-updates'))permissions.push('Устанавливать приложения для совместимых устройств через системный менеджер пакетов.');
      return (await dialog.showMessageBox(window,{type:'question',title:'Audit · Доступ на этом компьютере',
        message:'Разрешить Audit эти действия в вашей учётной записи?',
        detail:permissions.join('\n')+'\n\nРазрешение сохранится на этом ПК. Отозвать его можно в разделе «Безопасность аккаунта». Действие с выбранным устройством вы подтвердите отдельно.',
        buttons:['Отмена','Разрешить на этом ПК'],defaultId:0,cancelId:0,noLink:true})).response===1;
    }
  }),
  confirm:async({kind,view,args})=>{
    const label=view.label+(view.revision?' · '+view.revision:'');
    const action=kind==='install'?'Установить '+view.provider:
      kind==='activate'?'Запустить службу ratbagd':
      (args.color==='restore'?'Восстановить подсветку':'Установить цвет '+args.color)+' · светодиод '+(args.zone+1);
    const detail=kind==='install'?'Установка через системный менеджер пакетов. Права и условия лицензии подтверждаете вы.'+
      (args.automatic?' При повторном подключении этой модели и ревизии в текущем сеансе разрешена повторная установка этого пакета без запроса Audit. Разрешение можно отозвать.':''):
      kind==='activate'?'Служба обнаружит совместимые устройства.':'Изменение может сохраниться в памяти устройства.';
    return (await dialog.showMessageBox(window,{type:'question',title:'Audit · '+label,message:action+'?',detail,
      buttons:['Отмена','Подтвердить'],defaultId:0,cancelId:0})).response===1;
  }
});
const offline=isAgent?null:createEspeak();
const avatar=createSpeechAvatar({account:()=>!isAgent&&!closing&&actor?.expiration>Date.now()&&
  personalProfile?.endpoints.ownerLogin===actor.login&&personalProfile.endpoints.orchestraUrl===actor.central
    ?accountGeneration:null});
const speechOutput=isAgent?null:createSpeechService({
  onReset:avatar.endVoice,
  offline,
  env:process.env,account:()=>actor?.expiration>Date.now()&&!closing&&!screenLocked?accountGeneration:null,session:()=>actor,
  confirmCloud:async(origin,kind)=>{
    const choice=await dialog.showMessageBox(window,{
      type:'question',title:'AuditDesktop · Озвучивание',
      message:'Озвучивать новые ответы через '+origin+'?',
      detail:'Текст каждого нового ответа будет отправлен для озвучивания до отключения или выхода из диалога. '+
        (kind==='orchestra'?'Один ответ расходует одну единицу пакета Orchestra.':'Провайдер может взимать плату.'),
      buttons:['Отмена','Включить'],defaultId:0,cancelId:0
    });
    return choice.response===1;
  }
});
// Keep provider credentials out of child processes.
delete process.env.MYSTICEGO_AUDIT_TTS_CLOUD_KEY;
delete process.env.MYSTICEGO_AUDIT_TTS_LOCAL_KEY;
const orchestra=createOrchestraConnection(json,()=>accountGeneration);
// Poll from the main process. Chromium throttles background renderers and
// the station renderer deliberately has no notification permission.
const messageNotices=isAgent?null:createMessageNotices({
  session:()=>{
    if(!actor||closing||screenLocked||features.messageNotices===false||chat.mode==='offline'||
        !window||window.isDestroyed()||powerMonitor.getSystemIdleState(1)==='locked')return null;
    const {id,central,expiration,token}=actor;
    return {generation:accountGeneration,id,central,expiration,token};
  },
  background:()=>window.isMinimized()||!window.isVisible(),
  verify:async auth=>{
    const response=await accountSecurityRequest(auth,'sessions/current');
    if(!response.ok&&response.status!==401&&response.status!==403)throw Error();
    return response.ok&&(await response.json()).active===true;
  },
  Notification,open:showStation,log
});
const chat=isAgent?null:createPersonalChat({
  authorized,isAgent,generation:()=>actor&&!closing?accountGeneration:null,
  sessionActive:()=>!screenLocked&&actor?.expiration>Date.now(),
  json:orchestra.json,prepareReply:avatar.prepareReply,
  onSwitch:()=>{messageNotices?.reset();stopHearing();speechOutput.reset();avatar.stop()}
});
let personalProfile, personalFile, personalRunner, openingAudit;
let lastCentral='';
let beacon='',clubAvailable=false,clubSource=null,playerGlobals=[],features={allow:true,processes:'notepad, mspaint, calc',apps:{}};

function log(line){logs.push(new Date().toLocaleTimeString('ru-RU')+'  '+String(line).slice(0,1200));if(logs.length>150)logs.shift()}
function current(entry=profile){
  const credential=entry?.credentials[0];
  if(!credential)return null;
  const address=new URL(entry.endpoints.publicUrl);
  const port=address.protocol==='http:'?Number(address.port||80):ports[credential.kind];
  return {kind:credential.kind,id:credential.identityId,name:entry.name,url:'http://127.0.0.1:'+port,central:entry.endpoints.orchestraUrl};
}
function address(value,lan=false){
  const url=new URL(value);
  if(url.username||url.password||url.search||url.hash||url.pathname!=='/'||
    !(url.protocol==='https:'||url.protocol==='http:'&&(lan||['127.0.0.1','localhost','[::1]'].includes(url.hostname))))
    throw Error('Для входа нужен защищённый адрес HTTPS.');
  return url.origin;
}
function parseProfile(entry){
  const credentials=entry?.credentials;
  const links=entry?.endpoints;
  if(!Array.isArray(credentials)||credentials.length!==1||!Object.hasOwn(roles,credentials[0]?.kind)
    ||!/^[0-9a-f-]{36}$/i.test(credentials[0]?.identityId)||!links||links.mode!=='native')
    throw Error('Конфигурация должна содержать одну нативную роль.');
  for(const field of ['authUrl','orchestraUrl','publicUrl'])address(links[field],links.allowLanHttp===true);
  if(credentials[0].kind==='agent')entry.downloadNames=downloadNames(entry.downloadNames);
  return entry;
}
async function readProfile(file){
  const stat=await fs.stat(file);
  if(!stat.isFile()||stat.size>65536)throw Error('Выберите JSON-конфигурацию до 64 КиБ.');
  return parseProfile(JSON.parse(await fs.readFile(file,'utf8')));
}
async function storeProfile(entry,file){
  const text=JSON.stringify(entry);
  await fs.writeFile(file+'.tmp',text,{mode:0o600});
  await fs.rename(file+'.tmp',file);
}
async function fingerprint(){
  const {stdout}=await execute(dotnet,[installer,'--host-fingerprint'],{windowsHide:true,timeout:8000});
  const id=stdout.trim();
  if(!/^[a-f0-9]{64}$/.test(id))throw Error('Не удалось определить компьютер.');
  return id;
}
async function health(node=current()){
  if(!node)return false;
  try{return (await json(node.url+'/health/live',{signal:AbortSignal.timeout(1500)})).node===node.id}
  catch{return false}
}
async function readAuth(){
  if(!actor)return null;
  if(Date.now()<actor.expiration-45000)return actor;
  if(!refreshing){
    const previous=actor;
    const generation=accountGeneration;
    refreshing=async()=>{
      const data=await json(previous.central+'/api/auth/refresh',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({refreshToken:previous.refreshToken})});
      if(generation!==accountGeneration)return actor;
      actor={...previous,token:data.accessToken,refreshToken:data.refreshToken,expiration:Date.parse(data.expiresAt)};
      if(!isAgent&&data.user)actor.ownerProfile=data.user.id===previous.id?captureOwnerProfile(data.user):null;
      return actor;
    };
    refreshing=refreshing().catch(async error=>{if(generation===accountGeneration&&[401,403].includes(error.status))await clearRevokedAccount(generation);return actor&&Date.now()<actor.expiration?actor:null}).finally(()=>{refreshing=null});
  }
  return refreshing;
}
async function authorized(){
  const state=await readAuth();
  if(!state)throw Error('Сначала войдите в учётную запись.');
  return state;
}
async function topology(){
  if(!actor)return [];
  const generation=accountGeneration;
  const {token,central}=await authorized();
  if(generation!==accountGeneration)return [];
  const rows=await orchestra.json(central+'/api/v1/managed/topology',{headers:{Authorization:'Bearer '+token}});
  if(generation!==accountGeneration)return [];
  playerGlobals=rows.filter(row=>row.node.kind==='global'&&row.node.publicUrl&&row.report?.healthy?.includes('global')).map(row=>row.node);
  return playerGlobals;
}
let lastTopology=0;
async function registrationDocuments(central){
  const base=address(central);
  const response=await fetch(base+'/api/auth/audit/registration-documents',{
    cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)
  });
  if(!response.ok)throw Error('Документы регистрации недоступны.');
  const documents=await response.json();
  if(documents.required===true){
    for(const item of [documents.terms,documents.privacy,documents.license]){
      const url=new URL(item.url);
      if(!item.version||url.protocol!=='https:'||url.username||url.password)
        throw Error('Сервер вернул неверную ссылку на документы.');
    }
    if(!documents.permissionPolicyVersion||!Array.isArray(documents.scopes))throw Error('Invalid permission policy');
  }else throw Error('Registration documents unavailable');
  return documents;
}

async function userSession(input){
  const base=address(input?.central);
  const login=String(input?.login??'').trim(),password=String(input?.password??'');
  if(login.length<2||login.length>100||password.length<1||password.length>128)throw Error('Проверьте логин и пароль.');
  if(input.register===true){
    if(isAgent)throw Error('Регистрация доступна в AuditDesktop.');
    const nickname=String(input?.nickname??'').trim();
    await json(base+'/api/auth/audit/register',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({login,password,nickname,termsVersion:input.termsVersion,privacyVersion:input.privacyVersion,licenseVersion:input.licenseVersion,permissionPolicyVersion:input.permissionPolicyVersion,enabledScopes:input.enabledScopes})});
  }
  const data=await json(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({login,password})});
  messageNotices?.reset();
  stopHearing();
  resetPrivateMemory();
  duplicateSearch.cancel();
  chat?.reset();avatar.detach();devices?.clear();speechOutput?.reset();accountGeneration++;
  actor={id:data.user?.id,login:data.user?.login||login,token:data.accessToken,refreshToken:data.refreshToken,expiration:Date.parse(data.expiresAt),central:base};
  if(!isAgent)actor.ownerProfile=captureOwnerProfile(data.user);
  void messageNotices?.poll();
  const generation=accountGeneration;
  if(!isAgent){lastTopology=Date.now();void topology().catch(()=>{})}
  teamStatus=null;teamChecked=0;
  void refreshTeam();
  lastCentral=base;
  await fs.writeFile(path.join(home,'connection.json'),JSON.stringify({central:base}),{mode:0o600});
  if(generation!==accountGeneration||closing)throw Error('Учётная запись изменилась.');
  // The shared chat must be usable even if local node enrolment takes a while.
  if(!isAgent)void activateHome().catch(error=>{if(generation===accountGeneration)log(error.message)});
  return 'Вход выполнен';
}
async function start(options={},passive=false){
  if(runner)throw Error('Узел уже запущен в этом окне.');
  const node=current();if(!node)throw Error('Выберите конфигурацию узла.');
  if(!passive)await authorized();
  if(passive&&node.kind!=='agent')throw Error('Автоматический запуск доступен для клубного Agent.');
  if(await health())return;
  const input=String(options?.processes??features.processes).split(/[;,]/).map(s=>s.trim()).filter(Boolean);
  if(input.length>25||input.some(item=>!/^[a-z0-9_.-]{2,80}$/i.test(item)))throw Error('Введите имена процессов через запятую, например notepad, paint.');
  features={...features,allow:options?.allow??features.allow,processes:input.join(', ')};
  if(!passive)await fs.writeFile(path.join(home,'preferences.json'),JSON.stringify(features),{mode:0o600});
  runner=launchStation(node,profileFile,{sharedModel:!!personalRunner});
  const started=runner;
  started.done.catch(error=>log(error.message)).finally(()=>{if(runner===started)runner=null});
}
function launchStation(node,file,{sharedModel=false}={}){
  const argv=[installer,'--join',file,'--no-browser','--parent-stdin','--root',root,'--output',path.join(node.kind==='agent'&&file.startsWith(legacyHome+path.sep)?legacyHome:home,node.id)];
  if(sharedModel)argv.push('--no-lm');
  return launch(dotnet,argv,root,line=>log(node.kind+': '+line),{
    MYSTICEGO_DOTNET:dotnet,MYSTICEGO_GUI_SESSION:'1',
    MYSTICEGO_ALLOW_AUTOMATION:String(features.allow&&process.platform==='win32'&&['agent','audit'].includes(node.kind)),
    MYSTICEGO_AUTOMATION_PROCESSES:features.processes.split(',').map(item=>item.trim()).join(';'),
    MYSTICEGO_LAUNCH_ALLOWLIST_JSON:JSON.stringify(features.apps||{})
  });
}
function stop(){return stopRunner(runner)}
async function stopRunner(process){
  if(!process)return;
  process.child.stdin.end('stop\n');await process.done.catch(()=>{});
}
function activateHome(){
  if(isAgent)throw Error('Для личного профиля запустите AuditDesktop.');
  const generation=accountGeneration;
  if(openingAudit?.generation===generation)return openingAudit.task;
  const task=openPersonal(generation).finally(()=>{if(openingAudit?.task===task)openingAudit=null});
  openingAudit={generation,task};
  return task;
}
async function openPersonal(generation){
  const session=await authorized();
  if(generation!==accountGeneration||closing)throw Error('Учётная запись изменилась.');
  if(personalProfile?.endpoints.ownerLogin!==session.login||personalProfile.endpoints.orchestraUrl!==session.central){
    await stopRunner(personalRunner);
    const machine=await fingerprint();
    if(generation!==accountGeneration||closing)throw Error('Учётная запись изменилась.');
    const added=parseProfile(await json(session.central+'/api/v1/managed/home/connect',{method:'POST',headers:{'Content-Type':'application/json',
      Authorization:'Bearer '+session.token},body:JSON.stringify({machine})}));
    if(added.credentials[0].kind!=='audit'||added.endpoints.ownerLogin!==session.login||added.endpoints.orchestraUrl!==session.central)
      throw Error('Orchestra вернула неподходящую конфигурацию Audit.');
    if(generation!==accountGeneration||closing)throw Error('Учётная запись изменилась.');
    const file=path.join(home,'personal-'+added.credentials[0].identityId+'.json');
    await storeProfile(added,file);
    if(generation!==accountGeneration||closing)throw Error('Учётная запись изменилась.');
    personalFile=file;
    personalProfile=added;
  }
  const node=current(personalProfile);
  const ready=await health(node);
  if(generation!==accountGeneration||closing)throw Error('Учётная запись изменилась.');
  if(!personalRunner&&!ready){
    const started=launchStation(node,personalFile,{sharedModel:!!runner});
    personalRunner=started;
    started.done.catch(error=>log(error.message)).finally(()=>{if(personalRunner===started)personalRunner=null});
  }
  const deadline=Date.now()+16000;
  while(!await health(node)){
    if(generation!==accountGeneration||closing)throw Error('Учётная запись изменилась.');
    if(Date.now()>deadline||!personalRunner)throw Error('Audit пока запускается. Проверьте журнал запуска.');
    await new Promise(resolve=>setTimeout(resolve,500));
  }
  if(generation!==accountGeneration||closing)throw Error('Учётная запись изменилась.');
  return 'Личный узел Audit запущен.';
}
async function followClub(){
  if(!isAgent||discovering||closing||savingInvitation)return;
  discovering=true;
  try{
    if(current()?.kind==='agent'){
      if(!agentPaused&&!runner&&!await health())await start({},true);
      try{
        // The Agent can spend up to two seconds on each parent, Local first.
        const status=await json(current().url+'/api/v1/guest/availability',{signal:AbortSignal.timeout(5000)});
        clubAvailable=status.available===true&&status.localId===profile.endpoints.localId&&status.globalId===profile.endpoints.globalId;
        clubSource=clubAvailable&&['local','global'].includes(status.source)?status.source:null;
        beacon=clubAvailable?'Подключён к клубу':'Local или Global временно недоступен';
      }catch{clubAvailable=false;beacon=agentPaused?'Agent приостановлен':runner?'Запускает Agent':'Ожидает клубную сеть'}
      return;
    }
    if(!assignment||current()||runner)return;
    const local=address(assignment.localUrl,assignment.allowLanHttp===true);
    const info=await json(local+'/api/v1/public/club',{signal:AbortSignal.timeout(2000)});
    if(info.localId!==assignment.localId||info.globalId!==assignment.globalId)throw Error('Адрес отвечает за другую площадку.');
    beacon='Обнаружен Local';
    const entry=parseProfile(await json(local+'/api/v1/public/club/enroll',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({invitationId:assignment.invitationId,code:assignment.code,machine:await fingerprint(),name:os.hostname()})}));
    if(entry.credentials[0].kind!=='agent'||entry.endpoints.localId!==assignment.localId||entry.endpoints.globalId!==assignment.globalId)
      throw Error('Ответ площадки относится к другой конфигурации.');
    if(address(entry.endpoints.localUrl,assignment.allowLanHttp===true)!==local||closing)
      throw Error('Local вернул профиль с другим адресом.');
    // Local attaches optional advisory names. Never copy the invitation code to the station profile.
    entry.downloadNames=assignment.downloadNames;
    const file=path.join(home,'station.json');await storeProfile(entry,file);profile=entry;profileFile=file;
    assignment=undefined;
    await fs.rm(path.join(home,'club-assignment.json'),{force:true}).catch(()=>{});
    await start({},true);log('Agent зарегистрирован · '+info.name);
  }catch{clubAvailable=false;beacon='Проверьте подключение к клубу';}
  finally{discovering=false;tray?.setToolTip((product+' · '+(beacon||'Ожидает подключения')).slice(0,120))}
}
function parseInvitation(text){
  if(typeof text!=='string'||Buffer.byteLength(text)>65536)throw Error('Приглашение Local должно быть меньше 64 КиБ.');
  let kit;
  try{kit=JSON.parse(text)}catch{throw Error('Вставьте приглашение Local целиком.')}
  const id=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  if(!kit||![kit.localId,kit.globalId,kit.invitationId].every(value=>typeof value==='string'&&id.test(value))
    ||!/^[a-f0-9]{64}$/i.test(kit.code??'')||!(Date.parse(kit.validUntil)>Date.now()))
    throw Error('Приглашение Local недействительно или истекло.');
  const url=new URL(address(kit.localUrl,kit.allowLanHttp===true));
  if(url.protocol==='http:'&&!/^(?:10[.]|192[.]168[.]|172[.](?:1[6-9]|2[0-9]|3[01])[.])/.test(url.hostname))
    throw Error('Для HTTP укажите частный IPv4 Local. Для DNS-имени используйте HTTPS.');
  kit.downloadNames=downloadNames(kit.downloadNames);
  return kit;
}
let savingInvitation=false;
async function acceptInvitation(text){
  if(!isAgent||runner||current()||discovering||savingInvitation)throw Error('Дождитесь завершения подключения Agent.');
  const kit=parseInvitation(text);
  savingInvitation=true;
  try{
    await storeProfile(kit,path.join(home,'club-assignment.json'));
    assignment=kit;
  }finally{savingInvitation=false}
  void followClub();
  return 'Приглашение принято. Получаем конфигурацию у Local.';
}
// Account-level feature consent is not sufficient: a matching local grant generation
// must exist in the current OS user's application data, and Auth must still allow it.
let companionGrant=null, checkingAccount=false;
async function localGrantIdentity(auth,scope){
  if(!auth.id||!/^[0-9a-f-]{36}$/i.test(auth.id))throw Error('Account ID unavailable');
  const machine=await fingerprint();
  const hash=createHash('sha256').update('MysticEgo-device-v1:'+machine+':'+dataRoot).digest('hex');
  const deviceId=hash.slice(0,8)+'-'+hash.slice(8,12)+'-'+hash.slice(12,16)+'-'+hash.slice(16,20)+'-'+hash.slice(20,32);
  const key=createHash('sha256').update(JSON.stringify([auth.central,auth.id,deviceId,scope])).digest('hex');
  return {deviceId,scope,file:path.join(dataRoot,'device-grants',key+'.json')};
}
// Avoid launching the fingerprint helper for every scope on every USB scan.
// Auth refresh/relogin replaces the account object. The grant file, server
// record and policy are always read again, never cached with this path.
const peripheralIdentities=new WeakMap();
function peripheralIdentity(auth,scope){
  if(!peripheralIdentities.has(auth))peripheralIdentities.set(auth,new Map());
  const paths=peripheralIdentities.get(auth);
  if(!paths.has(scope)){
    paths.set(scope,localGrantIdentity(auth,scope).catch(error=>{paths.delete(scope);throw error}));
  }
  return paths.get(scope);
}
async function accountSecurityRequest(auth,route,body){
  return fetch(auth.central+'/api/auth/'+route,{
    method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+auth.token,...(body===undefined?{}:{'Content-Type':'application/json'})},
    body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(6000),redirect:'error',cache:'no-store'
  });
}
// Personal Audit only. The optional switch can disable memory, never grant it to a station.
const knowledgeEnabled=!isAgent&&process.env.MYSTICEGO_AUDIT_KNOWLEDGE!=='0';
const memoryGeneration=()=>!isAgent&&!closing&&!screenLocked&&actor?.id!=null&&actor.token&&Date.now()<actor.expiration?accountGeneration:null;
const memoryOwner=()=>({id:actor.id,central:actor.central});
const openObsidian=knowledgeEnabled?createObsidian({
  hasHandler:()=>app.getApplicationNameForProtocol('obsidian:').trim(),
  openExternal:uri=>shell.openExternal(uri),
  openFolder:folder=>shell.openPath(folder),
  showLocation:(folder,language)=>dialog.showMessageBox(window,{
    type:'info',title:'Audit · Obsidian',detail:folder,
    message:({ru:'Папка локальных заметок',en:'Local notes folder','zh-CN':'本地笔记文件夹',ko:'로컬 노트 폴더'})[language]
  })
}):null;
// Clearing history also removes records made before memory was disabled.
const decisions=isAgent?null:createDecisions({
  identity:memoryOwner, generation:memoryGeneration, history:chat.history,
  store:createDecisionStore({directory:path.join(home,'decisions'),safeStorage}),
  openObsidian,
  async chooseParent(language,count){
    const labels={
      ru:'Новая папка с незашифрованными заметками',
      en:'New folder of unencrypted notes',
      'zh-CN':'新建未加密的笔记文件夹',
      ko:'암호화되지 않은 새 노트 폴더'
    };
    const result=await dialog.showOpenDialog(window,{
      title:'Audit · '+labels[language]+' ('+count+')',
      properties:['openDirectory','createDirectory','dontAddToRecent']
    });
    return result.canceled?undefined:result.filePaths[0];
  },
  async chooseExport(){
    const result=await dialog.showSaveDialog(window,{
      defaultPath:'Audit-decision-'+Date.now()+'.json',
      filters:[{name:'JSON',extensions:['json']}],properties:['dontAddToRecent']
    });
    return result.canceled?undefined:result.filePath;
  }
});
function resetPrivateMemory(){
  knowledge?.reset();
  decisions?.reset();
}
const knowledge=knowledgeEnabled?createKnowledgeSession({
  credentials:createCredentialStore({safeStorage,directory:path.join(home,'lm-studio-keys')}),
  identity:memoryOwner,openObsidian,
  generation:memoryGeneration,
  async choose(){
    const result=await dialog.showOpenDialog(window,{properties:['openDirectory','dontAddToRecent']});
    return result.canceled?undefined:result.filePaths[0];
  }
}):null;

async function grantStatus(auth,scope){
  const identity=await localGrantIdentity(auth,scope);
  const response=await accountSecurityRequest(auth,'consents');
  if(!response.ok)throw Error('Account permissions unavailable');
  const consent=await response.json();
  if(!consent.accepted||!consent.enabledScopes?.includes(scope))return {identity,consent,allowed:false,enabled:false};
  let saved;
  try{saved=JSON.parse(await fs.readFile(identity.file,'utf8'))}catch{}
  const allowed=!!saved&&consent.grants?.some(g=>g.deviceId===identity.deviceId&&g.scope===scope&&g.grantId===saved.grantId&&g.policyVersion===consent.permissionPolicyVersion&&saved.policyVersion===g.policyVersion);
  return {identity,consent,allowed,enabled:true};
}
// A separate tray lives for exactly one microphone session. The Agent tray and
// the station's ordinary close/quit behavior must remain independent.
function createMicIndicator(){
  const contents=window.webContents;
  let icon,notice,timer;
  function active(){return !!icon&&!icon.isDestroyed()&&!contents.isDestroyed()}
  function close(){
    clearInterval(timer);
    if(!contents.isDestroyed())contents.setBackgroundThrottling(true);
    notice?.close();
    if(icon&&!icon.isDestroyed())icon.destroy();
  }
  try{
    // White stop square in a red disc, at twice the usual panel resolution.
    const pixels=Buffer.alloc(32*32*4);
    for(let i=0;i<32*32;i++){
      const x=Math.abs(i%32-15.5),y=Math.abs(Math.floor(i/32)-15.5);
      if(x*x+y*y<=240)pixels.writeUInt32LE(x<6&&y<6?0xffffffff:0xffdc2545,i*4);
    }
    const image=nativeImage.createFromBitmap(pixels,{width:32,height:32});
    icon=new Tray(image);
    icon.setToolTip('AuditDesktop · Микрофон включён');
    icon.setContextMenu(Menu.buildFromTemplate([
      {label:'Отключить микрофон',click:stopHearing},
      {label:'Открыть AuditDesktop',click:showStation}
    ]));
    icon.on('click',stopHearing);
    if(!active()||!Notification.isSupported())throw Error();
    notice=new Notification({title:'AuditDesktop · Микрофон включён',
      body:'Распознавание продолжится при сворачивании. Нажмите здесь или на красный значок в трее, чтобы остановить.',icon:image});
    notice.on('click',stopHearing);
    notice.on('failed',()=>{if(active())stopHearing()});
    notice.show();
    contents.setBackgroundThrottling(false);
    timer=setInterval(()=>{if(!active()||powerMonitor.getSystemIdleState(1)==='locked')stopHearing()},1500);
    return {active,close};
  }catch{close();return null}
}
const hearing=createHearing({
  indicator:createMicIndicator,mode:()=>chat?.mode,
  allowed:generation=>!isAgent&&!closing&&!screenLocked&&actor?.expiration>Date.now()&&
    actor.central.startsWith('https://')&&generation===accountGeneration,
  authorize:async generation=>{
    const auth=await authorized();
    if(generation!==accountGeneration)return false;
    const session=await accountSecurityRequest(auth,'sessions/current');
    return session.ok&&(await session.json()).active===true;
  },
  confirm:async (questions,background,mode)=>{
    const destination=mode==='offline'
      ?'Запрос обработает LM Studio на этом ПК (127.0.0.1:1234). В общий чат текст не отправляется. Для проверки входа нужна связь с сервером.'
      :'Текст запроса отправится в общий чат Orchestra.';
    const {response}=await dialog.showMessageBox(window,{type:'question',title:'AuditDesktop · Микрофон',
      message:background?'Разрешить доступ к микрофону и при свёрнутом AuditDesktop?':'Включить голосовое участие до остановки или сворачивания?',
      detail:(background?'Для остановки нажмите красный значок в трее. При блокировке компьютера микрофон отключится. ':'')+
        'Речь распознаёт локальная служба Whisper на 127.0.0.1:1237. Убедитесь, что она ваша, и получите согласие собеседников. '+
        (questions?'Распознаются обращения к Мистику и короткие вопросы без имени. ':'Для запроса скажите «Мистик» перед фразой. ')+destination,
      buttons:['Отмена','Включить микрофон'],defaultId:0,cancelId:0});
    return response===1;
  }
});
function stopHearing(){
  const notify=hearing.engaged;
  hearing.stop();
  if(notify&&window&&!window.isDestroyed()&&!window.webContents.isCrashed())window.webContents.send('station:hearing-ended');
}
const duplicateSearch = createDuplicateSearch({
  async authorize() {
    if (isAgent || closing || process.platform !== 'linux') throw Error('Поиск доступен в AuditDesktop на Linux.');
    const generation = accountGeneration;
    const auth = await authorized();
    const session = await accountSecurityRequest(auth, 'sessions/current');
    if (!session.ok || !(await grantStatus(auth, 'desktop-control')).enabled ||
        generation !== accountGeneration || closing) {
      throw Error('Для поиска нужна действующая сессия и разрешение «Управление приложениями» в настройках безопасности.');
    }
    return generation;
  },
  async choose() {
    const choice = await dialog.showOpenDialog(window, {title:'Выберите каталог для поиска дубликатов', properties:['openDirectory']});
    return choice.canceled ? undefined : choice.filePaths[0];
  }
});
async function approveAvatarGrant(auth,generation){
  return approveLocalFeature(auth,generation,'avatar-desktop');
}
async function approveLocalFeature(auth,generation,scope){
  const state=await grantStatus(auth,scope);
  if(generation!==accountGeneration||closing)return false;
  const launch=scope==='desktop-control';
  if(launch&&!state.enabled)return false;
  if(!state.enabled)throw Error('Enable desktop avatar in Account Security and accept current documents first.');
  if(state.allowed)return true;
  const answer=await dialog.showMessageBox(window,launch?{
    type:'question',title:'Audit · Управление на этом ПК',
    message:'Разрешить управление рабочим столом для этого аккаунта на этом ПК?',
    detail:'Разрешение сохраняется до отзыва в разделе безопасности аккаунта. Каждый запуск приложения потребует отдельного подтверждения.',
    buttons:['Отмена','Разрешить на этом ПК'],defaultId:0,cancelId:0,noLink:true
  }:{type:'question',title:'MysticEgo · VRM',
    message:'Allow this account to move the avatar onto this desktop?',
    detail:'This device approval is remembered for this account. You can revoke it in Account Security. It does not grant keyboard, mouse, screen capture or administrator access.',
    buttons:['Cancel','Allow on this device'],defaultId:0,cancelId:0});
  if(answer.response!==1||closing||generation!==accountGeneration)return false;
  const grantId=randomUUID(),policyVersion=state.consent.permissionPolicyVersion;
  const response=await accountSecurityRequest(auth,'device-grants/approve',{deviceId:state.identity.deviceId,scope,grantId,policyVersion});
  if(!response.ok||generation!==accountGeneration)return false;
  await fs.mkdir(path.dirname(state.identity.file),{recursive:true,mode:0o700});
  const tmp=state.identity.file+'.'+randomUUID()+'.tmp';
  try{await fs.writeFile(tmp,JSON.stringify({grantId,policyVersion}),{mode:0o600,flag:'wx'});await fs.rename(tmp,state.identity.file)}
  finally{await fs.rm(tmp,{force:true}).catch(()=>{})}
  return (await grantStatus(auth,scope)).allowed;
}
async function clearRevokedAccount(generation){
  if(generation!==accountGeneration)return;
  messageNotices?.reset();
  stopHearing();
  resetPrivateMemory();
  duplicateSearch.cancel();
  chat?.reset();avatar.detach();devices?.clear();speechOutput?.reset();accountGeneration++;actor=null;playerGlobals=[];teamStatus=null;teamChecked=0;
  if(recording)recording.child.stdin.end('\n');
  if(companion)companion.child.kill();companionGrant=null;
  personalProfile=undefined;personalFile=undefined;
  await stopRunner(personalRunner);
}
async function checkAccountSecurity(){
  if(checkingAccount||!actor||closing)return;
  checkingAccount=true;
  const generation=accountGeneration;
  try{
    const auth=await authorized();
    const response=await accountSecurityRequest(auth,'sessions/current');
    if(generation!==accountGeneration)return;
    if(!response.ok)stopHearing();
    if(response.status===401||response.status===403){await clearRevokedAccount(generation);return;}
    if(response.ok)void messageNotices?.poll();
    else messageNotices?.pause();
    if(devices?.active&&generation===accountGeneration){
      if(!response.ok)devices.clear();
      else await devices.recheck(generation);
    }
    if(duplicateSearch.active&&(!response.ok||!(await grantStatus(auth,'desktop-control')).enabled)&&
        generation===accountGeneration)duplicateSearch.cancel();
    if(companionGrant&&companion&&(!response.ok||!(await grantStatus(auth,companionGrant)).allowed)){companion.child.kill();companionGrant=null;}
  }catch{
    if(generation===accountGeneration){
      messageNotices?.pause();
      stopHearing();
      duplicateSearch.cancel();
      devices?.clear();
      if(companionGrant&&companion){companion.child.kill();companionGrant=null;}
    }
  }
  finally{checkingAccount=false;}
}

let handoffBusy=false;
async function pollAvatarHandoff(){
  if(handoffBusy||closing||!actor)return;
  handoffBusy=true;
  try{
    const generation=accountGeneration;
    const auth=await authorized();
    const node=isAgent?current():personalProfile?current(personalProfile):null;
    if(!node||!['agent','audit'].includes(node.kind)||!await health(node))return;
    const base=node.url+'/api/v1/managed/avatar-handoff';
    const post=(route,body)=>fetch(base+route,{method:'POST',headers:{Authorization:'Bearer '+auth.token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(4000),redirect:'error'});
    const response=await post('/claim');
    if(response.status!==200)return;
    const {request,proof}=await response.json();
    const complete=async started=>{const r=await post('/'+request.id+'/complete',{proof,started});if(!r.ok)throw Error('Запрос перехода истёк.')};
    if(companion||closing||generation!==accountGeneration){await complete(false);return;}
    const granted=await approveAvatarGrant(auth,generation).catch(error=>{log(error.message);return false});
    if(!granted||companion||closing||generation!==accountGeneration||Date.parse(request.expiresAt)<=Date.now()){await complete(false).catch(()=>{});return;}
    const child=launch(process.execPath,[path.join(root,'desktop')],root,log,{
      MYSTICEGO_DOTNET:dotnet,MYSTICEGO_DESKTOP_API_URL:node.url,MYSTICEGO_DESKTOP_AUTH_URL:node.url,MYSTICEGO_DESKTOP_SCOPE:node.kind,MYSTICEGO_AVATAR_HANDOFF:'1'
    });
    companion=child;companionGrant='avatar-desktop';
    child.done.catch(error=>log(error.message)).finally(()=>{if(companion===child){companion=null;companionGrant=null}});
    const started=await new Promise(resolve=>{
      let tail='';
      const finish=value=>{clearTimeout(timer);child.child.stdout.off('data',onData);child.child.off('close',onClose);resolve(value)};
      const onClose=()=>finish(false);
      const onData=chunk=>{tail=(tail+chunk.toString()).slice(-4096);if(tail.includes('MYSTICEGO_AVATAR_HANDOFF_READY'))finish(true)};
      const timer=setTimeout(()=>finish(false),18000);
      child.child.stdout.on('data',onData);child.child.once('close',onClose);
      child.child.stdin.end(JSON.stringify({token:auth.token,motion:request.motion,horizontal:request.horizontal,phaseSeconds:request.phaseSeconds??0,mood:request.mood??'neutral'})+'\n');
    });
    if(!started||closing||generation!==accountGeneration){child.child.kill();await complete(false).catch(()=>{});return;}
    try{await complete(true)}catch(error){child.child.kill();throw error;}
  }catch(error){log('VRM: '+error.message)}
  finally{handoffBusy=false;}
}
let activeOperations=0;
function handle(name,action){
  ipcMain.handle('station:'+name,async(event,...args)=>{
    if(event.sender!==window.webContents||event.senderFrame!==window.webContents.mainFrame||event.senderFrame?.url!==launcher)throw Error('Недопустимый источник запроса.');
    if(name==='snapshot'||name==='release-highlights-dismiss')return action(...args);
    if(updatesController?.restarting())throw Error('Приложение перезапускается.');
    activeOperations++;try{return await action(...args)}finally{activeOperations--}
  });
}
function showStation(){
  if(!window||window.isDestroyed())return;
  if(window.isMinimized())window.restore();
  window.show();window.focus();
}
function setupAgentTray(){
  if(!isAgent||process.platform!=='win32')return;
  tray=new Tray(path.join(here,'agent-icon.png'));
  tray.setToolTip('MysticEgo · AgentDesktop');
  tray.setContextMenu(Menu.buildFromTemplate([
    {label:'MysticEgo Agent',enabled:false},
    {label:'Открыть панель',click:showStation},
    {label:'Свернуть в трей',click:()=>window?.hide()},
    {type:'separator'},
    {label:'Завершить AgentDesktop…',click:async()=>{
      const result=await dialog.showMessageBox({type:'warning',title:product,message:'Завершить AgentDesktop?',detail:'Будет остановлен агент, запущенный этим приложением. Отдельная системная служба не останавливается.',buttons:['Отмена','Завершить'],defaultId:0,cancelId:0});
      if(result.response===1)app.quit();
    }}
  ]));
  tray.on('double-click',showStation);
}
async function open(){
  Menu.setApplicationMenu(null);
  await highlights.load();
  await fs.mkdir(home,{recursive:true,mode:0o700});
  const local=path.join(home,'station.json');
  if(isAgent)for(const file of [local,path.join(legacyHome,'station.json')]){
    try{const entry=await readProfile(file);if(entry.credentials[0].kind==='agent'){profile=entry;profileFile=file;break;}}
    catch(error){if(error.code!=='ENOENT')log(error.message)}
  }
  try{features={...features,...JSON.parse(await fs.readFile(path.join(home,'preferences.json'),'utf8'))}}catch{}
  const nearby=localPresence();
  try{
    const saved=JSON.parse(await fs.readFile(path.join(home,'connection.json'),'utf8'));
    lastCentral=address(saved.central);
  }catch{} // Ignore legacy LAN HTTP profiles, keep the default Orchestra address.
  if(isAgent)try{
    const kit=await fs.readFile(path.join(home,'club-assignment.json'),'utf8').catch(()=>fs.readFile(path.join(root,'club-assignment.json'),'utf8'));
    assignment=parseInvitation(kit);
    beacon='Ищем Local';
  }catch(error){if(error.code!=='ENOENT')log(error.message)}
  window=new BrowserWindow({title:product+' · MysticEgo',icon:path.join(here,isAgent?'agent-icon.png':'audit-icon.png'),...frameOptions(screen,1090,795),backgroundColor:'#15131e',
    webPreferences:{preload:path.join(here,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,
      additionalArguments:knowledgeEnabled?['--audit-private-memory']:[]}});
  installWindowFrame(window,ipcMain,launcher);
  setupAgentTray();
  window.on('minimize',()=>speechOutput?.reset());
  window.webContents.on('did-start-loading',()=>speechOutput?.reset());
  if(!isAgent){
    const minimize=()=>{if(!hearing.inBackground)stopHearing()};
    window.on('minimize',minimize);
    window.on('hide',minimize);
    powerMonitor.on('lock-screen',()=>{screenLocked=true;resetPrivateMemory();devices.clear();if(chat.mode==='offline')chat.cancel();speechOutput.reset();avatar.stop()});
    powerMonitor.on('unlock-screen',()=>{screenLocked=false});
    powerMonitor.on('suspend',()=>devices.clear());
    window.webContents.on('render-process-gone',()=>devices.clear());
    window.webContents.on('did-start-loading',()=>devices.clear());
    powerMonitor.on('lock-screen',stopHearing);
    powerMonitor.on('suspend',stopHearing);
    powerMonitor.on('lock-screen',messageNotices.reset);
    powerMonitor.on('suspend',messageNotices.reset);
    window.webContents.on('render-process-gone',stopHearing);
    window.webContents.on('did-start-loading',stopHearing);
    const micAllowed=(contents,permission,details)=>permission==='media'&&hearing.active&&
      contents===window.webContents&&details.isMainFrame&&contents.getURL()===launcher;
    window.webContents.session.setPermissionCheckHandler((contents,permission,_origin,details)=>
      micAllowed(contents,permission,details)&&details.mediaType==='audio');
    window.webContents.session.setPermissionRequestHandler((contents,permission,callback,details)=>{
      const media=details.mediaTypes;
      callback(micAllowed(contents,permission,details)&&media?.length===1&&media[0]==='audio');
    });
  }
  window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  window.webContents.on('will-attach-webview',event=>event.preventDefault());
  window.webContents.on('will-navigate',event=>event.preventDefault());
  window.webContents.on('did-start-loading',resetPrivateMemory);
  window.webContents.on('render-process-gone',resetPrivateMemory);
  const discovery=setInterval(()=>void followClub(),6000);
  const handoffs=setInterval(()=>void pollAvatarHandoff(),2500);
  const accountChecks=setInterval(()=>void checkAccountSecurity(),10000);
  window.on('close',async event=>{
    if(closing)return;
    if(tray&&!quitRequested){event.preventDefault();window.hide();return;}
    messageNotices?.reset();
    event.preventDefault();stopHearing();chat?.reset();avatar.detach();devices?.clear();speechOutput?.reset();closing=true;clearInterval(discovery);clearInterval(handoffs);clearInterval(accountChecks);
    resetPrivateMemory();
    duplicateSearch.cancel();
    if(recording)recording.child.stdin.end('\n');
    if(companion)companion.child.kill();
    await Promise.all([stop(),stopRunner(personalRunner)]);tray?.destroy();tray=null;window.close();
  });
  handle('release-highlights-dismiss',tag=>highlights.dismiss(tag));
  handle('snapshot',async()=>{
    void refreshTeam();
    if(actor&&Date.now()-lastTopology>18000){lastTopology=Date.now();void topology().catch(()=>{})}
    const [online,personalOnline]=await Promise.all([health(),personalProfile?health(current(personalProfile)):false]);
    return {chatMode:chat?.mode,companionRunning:!isAgent&&!!companion,
      orchestraOnline:!isAgent&&actor?(actor.expiration>Date.now()?orchestra.online:false):null,
      releaseHighlights:highlights.get(),knowledgeReady:knowledge?.ready()===true,isAgent,node:current(),online,running:!!runner,personalOnline,personalRunning:!!personalRunner,recording:!!recording,features,
      agentPaused,hasInvitation:!!assignment,invitationExpired:!!assignment&&Date.parse(assignment.validUntil)<=Date.now(),
      clubAvailable:isAgent&&online&&clubAvailable,clubSource:isAgent&&online&&clubAvailable?clubSource:null,
      downloadNames:isAgent&&actor&&online&&clubAvailable?profile?.downloadNames:null,
      actor:actor?.login,accountGeneration,team:actor?teamStatus:null,globals:playerGlobals.map(({id,name})=>({id,name})),central:current()?.central||assignment?.orchestraUrl||lastCentral,
      nearbyLocal:!isAgent&&!actor&&nearby(),platform:process.platform,logs:[...logs]};
  });
  pairing.installBrowserPairing({product,window:()=>window,
    getSession:()=>actor?.refreshToken&&Date.now()<actor.expiration?{origin:actor.central,login:actor.login,identity:actor.token,refreshToken:actor.refreshToken}:null,
    approve:pairing.approveSession});
  handle('presentation',async (expected,patch)=>{
    const generation=accountGeneration;
    if(expected!==generation)throw Error('Account changed');
    const session=await authorized();
    if(generation!==accountGeneration)throw Error('Account changed');
    const value=await json(session.central+'/api/auth/presentation',{
      method:patch?'POST':'GET',headers:{Authorization:'Bearer '+session.token,...(patch?{'Content-Type':'application/json'}:{})},body:patch?JSON.stringify(patch):undefined
    });
    if(generation!==accountGeneration)throw Error('Account changed');
    return value;
  });
  handle('auth',userSession);
  handle('logout',async()=>{
    messageNotices?.reset();
    stopHearing();
    resetPrivateMemory();
    duplicateSearch.cancel();
    chat?.reset();avatar.detach();devices?.clear();speechOutput?.reset();accountGeneration++;
    const old=actor;actor=null;playerGlobals=[];teamStatus=null;teamChecked=0;
    if(recording)recording.child.stdin.end('\n');
    if(companion)companion.child.kill();
    personalProfile=undefined;personalFile=undefined;
    await stopRunner(personalRunner);
    if(current()?.kind==='audit')await stop();
    if(old)void fetch(old.central+'/api/auth/logout',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({refreshToken:old.refreshToken}),signal:AbortSignal.timeout(3000)}).catch(()=>{});
  });
  handle('import',async()=>{
    if(!isAgent||runner||current())throw Error('Комплект можно загрузить в ещё не подключённом AgentDesktop.');
    const pick=await dialog.showOpenDialog(window,{properties:['openFile'],filters:[{name:'Комплект Local',extensions:['json']}]});
    if(pick.canceled)return '';
    const file=pick.filePaths[0];
    if((await fs.stat(file)).size>65536)throw Error('Выберите комплект Local до 64 КиБ.');
    return acceptInvitation(await fs.readFile(file,'utf8'));
  });
  handle('club-join',acceptInvitation);
  handle('start',async options=>{await authorized();agentPaused=false;return start(options)});
  handle('stop',async()=>{await authorized();if(isAgent)agentPaused=true;return stop()});
  handle('home',activateHome);
  if(!isAgent){
    for(const action of ['list','install','activate','apply','revoke'])handle('devices-'+action,devices[action]);
    handle('audit-environment',createEnvironmentCheck({root,dotnet,installer,offline}));
    handle('hearing-start',hearing.start);
    handle('hearing-stop',stopHearing);
    handle('hearing-segment',hearing.hear);
    let commandEpoch=0;
    const ownerActive=g=>!closing&&!screenLocked&&actor?.expiration>Date.now()&&actor?.central?.startsWith('https://')&&
      g===accountGeneration&&!window.isDestroyed()&&window.isVisible()&&!window.isMinimized();
    const ownerPanel=createOwnerPanel({isAgent,active:ownerActive,authorized,request:accountSecurityRequest,home});
    handle('message-notices',async(g,enabled)=>{
      if(!ownerActive(g)||!window.isFocused()||typeof enabled!=='boolean')throw Error('Проверьте вход в Audit.');
      if(!enabled)messageNotices.reset();
      const previous=features.messageNotices;
      features.messageNotices=enabled;
      try{
        await fs.writeFile(path.join(home,'preferences.json'),JSON.stringify(features),{mode:0o600});
      }catch{
        features.messageNotices=previous;
        throw Error('Не удалось сохранить настройку уведомлений.');
      }
      if(enabled&&ownerActive(g))void messageNotices.poll();
    });
    handle('owner-profile',ownerPanel.profile);
    handle('pc-stats',ownerPanel.stats);
    const canAim=g=>ownerActive(g)&&window.isFocused()&&!window.isFullScreen();
    handle('assistant-current',canAim);
    for(const event of ['lock-screen','suspend'])powerMonitor.on(event,()=>{commandEpoch++});
    for(const event of ['render-process-gone','did-start-loading'])window.webContents.on(event,()=>{commandEpoch++});
    const launchApp=createAssistantLaunch({
      epoch:()=>commandEpoch,apps:()=>features.apps,
      active:ownerActive,
      authorize:async(g,first)=>{
        const auth=await authorized();
        if(!ownerActive(g)||!(await accountSecurityRequest(auth,'sessions/current')).ok||!ownerActive(g))return false;
        return first?approveLocalFeature(auth,g,'desktop-control'):(await grantStatus(auth,'desktop-control')).allowed;
      },
      confirm:async(alias,file)=>(await dialog.showMessageBox(window,{
        type:'question',title:'Audit · Команда помощника',message:'Запустить «'+alias+'» на этом компьютере?',
        detail:file,buttons:['Отмена','Запустить'],defaultId:0,cancelId:0,noLink:true
      })).response===1
    });
    handle('assistant-launch',launchApp);
    handle('chat-mode',chat.select);
    handle('chat-history',chat.history);
    handle('chat-send',(text,generation,mode)=>speechOutput.send((input,g)=>chat.send(input,g,mode),text,generation));
    handle('tts-options',generation=>{
      const options=speechOutput.options(generation);
      return chat.mode==='offline'?{...options,orchestra:null,cloud:null}:options;
    });
    handle('tts-enable',(kind,generation,language)=>{
      if(chat.mode==='offline'&&!['system','espeak','local'].includes(kind))return false;
      return speechOutput.enable(kind,generation,language);
    });
    handle('tts-disable',speechOutput.disable);
    handle('tts-speak',generation=>avatar.speak(speechOutput,generation));
    handle('tts-frame',avatar.frame);
    handle('vrm-setting',createVrmSettings({
      active:g=>ownerActive(g)&&personalProfile?.endpoints.ownerLogin===actor.login&&
        personalProfile.endpoints.orchestraUrl===actor.central,
      target:()=>companion?.child,epoch:()=>commandEpoch,
      pick:async()=>{
        const choice=await dialog.showOpenDialog(window,{properties:['openFile'],filters:[{name:'VRM',extensions:['vrm']}]});
        return choice.canceled?null:choice.filePaths[0];
      }
    }));
    handle('avatar-command',(g,motion,mood,point)=>{
      if(!ownerActive(g))return {ok:false};
      if(point===undefined)return avatar.command(g,motion,mood);
      if(!canAim(g))return {ok:false};
      const target=buttonPosition(point,window.getContentBounds(),window.webContents.getZoomFactor());
      return target?avatar.command(g,motion,mood,target):{ok:false};
    });
    handle('chat-clear',(generation=accountGeneration,mode='online')=>{
      if(generation===accountGeneration)avatar.stop();
      return clearPersonalHistory(chat,decisions,generation,mode);
    });
    if(knowledgeEnabled)handle('decisions',payload=>decisions.request(payload));
    handle('cloud-voice',createCloudVoice({
      isAgent,authorized,json,generation:()=>!closing&&actor?accountGeneration:null,
      confirm:options=>dialog.showMessageBox(window,options),
      openExternal:url=>shell.openExternal(url)
    }));
  }
  handle('audit-stop',async()=>{
    await authorized();
    avatar.stop();
    return stopRunner(personalRunner);
  });
  handle('team-apply',async()=>{
    const result=await development.apply(await authorized());
    await refreshTeam(true);
    return result;
  });
  handle('orchestra',async()=>{
    const generation=accountGeneration;
    const session=await authorized();
    const target=await development.orchestra(session);
    if(!actor||accountGeneration!==generation)throw Error('Учётная запись изменилась. Повторите действие.');
    return shell.openExternal(address(target));
  });
  handle('global',async id=>{
    await authorized();const org=playerGlobals.find(node=>node.id===id);
    if(!org)throw Error('Организация ещё не готова.');
    return shell.openExternal(address(org.publicUrl));
  });
  handle('registration-documents',registrationDocuments);
  handle('registration-document-open',async(kind,central)=>{
    if(!['terms','privacy','license'].includes(kind))throw Error('Неизвестный документ.');
    const documents=await registrationDocuments(central);
    if(documents.required)await shell.openExternal(documents[kind].url);
  });
  handle('account-security',async value=>{
    const base=address(!isAgent&&actor?actor.central:value,false);
    if(new URL(base).protocol!=='https:')throw Error('Для безопасности аккаунта требуется HTTPS.');
    await shell.openExternal(base+(isAgent?'/account-security':'/audit-portal/account-security'));
  });
  handle('companion',async role=>{
    const node=role==='audit'?(personalProfile?current(personalProfile):null):current();
    if(!node||!['audit','agent'].includes(node.kind)||!await health(node))throw Error('Для аватара требуется Audit или Agent.');
    const generation=accountGeneration;
    const auth=node.kind==='audit'?await authorized():null;
    if(companion||closing||generation!==accountGeneration)return;
    const personalOwner=!isAgent&&role==='audit'&&auth&&personalProfile?.endpoints.ownerLogin===auth.login&&
      personalProfile.endpoints.orchestraUrl===auth.central;
    companion=launch(process.execPath,[path.join(root,'desktop')],root,log,{
      MYSTICEGO_AUDIT_BRIDGE:personalOwner?'1':'0',
      MYSTICEGO_PERSONAL_COMPANION:personalOwner?'1':'0', MYSTICEGO_COMPANION_OWNER:personalOwner?auth.login:'',
      MYSTICEGO_PERSONAL_AUTH:personalOwner?auth.central:'',
      MYSTICEGO_DOTNET:dotnet,MYSTICEGO_DESKTOP_API_URL:node.url,MYSTICEGO_DESKTOP_AUTH_URL:node.url,MYSTICEGO_DESKTOP_SCOPE:node.kind
    });
    if(personalOwner)avatar.attach(companion.child,generation);
    companion.done.catch(error=>log(error.message)).finally(()=>{avatar.detach();companion=null});
  });
  handle('app',async(name,remove)=>{
    await authorized();
    if(runner||personalRunner)throw Error('Остановите локальные роли перед изменением списка приложений.');
    name=String(name??'').trim().toLowerCase();
    if(!/^[a-z0-9_.-]{1,40}$/.test(name))throw Error('Введите псевдоним латиницей, например warp или notepad.');
    if(remove)delete features.apps[name];
    else{
      const chosen=await dialog.showOpenDialog(window,{title:'Выберите установленное приложение',properties:['openFile']});
      if(chosen.canceled)return '';
      const target=chosen.filePaths[0];
      if(process.platform==='win32'&&path.extname(target).toLowerCase()!=='.exe')throw Error('Выберите установленный файл EXE.');
      if(process.platform!=='win32'&&!((await fs.stat(target)).mode&0o111))throw Error('Выберите исполняемый файл.');
      features.apps[name]=target;
    }
    await fs.writeFile(path.join(home,'preferences.json'),JSON.stringify(features),{mode:0o600});
    return remove?'Псевдоним удалён.':'Приложение добавлено.';
  });
  handle('record',async value=>{
    const auth=await authorized();
    if(process.platform!=='win32'||recording)throw Error('Запись доступна в интерактивной сессии Windows.');
    const name=String(value??'').trim();
    if(!/^[a-zA-Z0-9_.-]{2,80}$/.test(name))throw Error('Укажите имя процесса, например notepad.');
    const file=await dialog.showSaveDialog(window,{defaultPath:name+'-automation.json',filters:[{name:'Сценарий',extensions:['json']}]});
    if(file.canceled)return '';
    recording=launch(dotnet,[path.join(runtime,'MysticEgo.AutomationRecorder.dll'),'record',name,file.filePath],root,log,{
      MYSTICEGO_RECORDER_SESSION:auth.token,MYSTICEGO_RECORDER_SERVER:auth.central
    });
    recording.done.then(()=>log('Сценарий сохранён.')).catch(error=>log(error.message)).finally(()=>{recording=null});
    return 'Запись включена. Перейдите в выбранное приложение.';
  });
  handle('finish-record',async()=>{await authorized();if(recording){recording.child.stdin.end('\n');await recording.done;return 'Запись завершена.'}});
  if (!isAgent) {
    handle('personal-diagnostics', expected => readPersonalDiagnostics(
      expected,
      () => actor && !closing ? accountGeneration : null,
      async () => {
        const session = await accountSecurityRequest(await authorized(), 'sessions/current');
        return session.ok && (await session.json()).active === true;
      }
    ));
  }
  if(knowledgeEnabled)handle('knowledge',payload=>knowledge.request(payload));
  handle('duplicate-scan',()=>duplicateSearch.start());
  handle('duplicate-cancel',()=>duplicateSearch.cancel());
  handle('folder',async()=>{await authorized();const result=await shell.openPath(current()?path.join(home,current().id):home);if(result)throw Error(result)});
  updatesController=updater.startDesktopUpdates({app,root,product,window:()=>window,canRestart:()=>!closing&&!activeOperations&&!recording&&!savingInvitation&&!discovering&&!openingAudit&&!handoffBusy&&!checkingAccount});
  updater.registerUpdateIpc(ipcMain,()=>window,updatesController);
  await window.loadFile(layout);
  interfaceMcp.installInterfaceMcp(window,product,0,{updates:()=>updatesController});
  const menu=Menu.getApplicationMenu()?.items.find(item=>item.label==='MCP')?.submenu;
  window.setMenu(null);
  window.setMenuBarVisibility(false);
  handle('mcp-menu',()=>{menu?.popup({window})});
  void followClub();
}
if(!claimStation(app,product))app.quit();
else{
  app.on('second-instance',showStation);
  app.on('before-quit',()=>{quitRequested=true});
  app.whenReady().then(async()=>{
    // Keep the launcher and updates available on all supported desktop environments.
    // The separate native executor enforces its own Windows/X11 restriction.
    await open();
  }).catch(error=>{dialog.showErrorBox(product,error.message);app.quit()});
  app.on('window-all-closed',()=>app.quit());
}


