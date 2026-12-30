import {app,shell} from 'electron';
import {serveAdmin,UserError} from './admin-web.mjs';
import updater from '../desktop-updates.cjs';
import {signIn,readInventory,origin,validateProfile,fetchProfile} from './site-inventory.mjs';
import {launch,json} from '../control/center.mjs';
import {getDotnet} from '../launch-runtime.mjs';
import {mkdirSync} from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(here,'../..');
const home=path.join(process.env.LOCALAPPDATA||process.env.XDG_DATA_HOME||path.join(app.getPath('home'),'.local','share'),'MysticEgo','LocalDesktop');
const profileFile=path.join(home,'site.json');
mkdirSync(home,{recursive:true,mode:0o700});
app.setName('Local');
app.setPath('userData',path.join(home,'electron'));
let updatesController;
const highlights=updater.createReleaseHighlights({app,root,product:'LocalDesktop'});

let serial=0;
let admin,connection,profile,runner,closing=false,busy=false;
const logs=[];
function log(line){
  logs.push(String(line).slice(0,500));
  if(logs.length>50)logs.shift();
}
function context(){
  if(connection&&Date.now()>=connection.expiresAt)connection=undefined;
  const session=connection;
  const id=profile?.credentials[0]?.identityId;
  const available=session&&id&&profile.endpoints.globalId===session.globalId&&
    origin(profile.endpoints.globalUrl,true)===session.base&&session.sites.some(site=>site.id===id);
  return {session,siteId:available?id:null};
}
async function globalRequest(url,options){
  const current=connection;
  try{return await json(url,options)}
  catch(error){
    if(current===connection&&[401,403].includes(error.status))connection=undefined;
    if(error.status===404||error instanceof SyntaxError)throw new UserError('Площадка недоступна. Проверьте назначение и версию Orchestra.');
    throw error;
  }
}
function localUrl(){
  const url=new URL(profile.endpoints.publicUrl);
  return 'http://127.0.0.1:'+(url.protocol==='http:'?url.port||80:5200);
}
async function health(){
  if(!profile)return false;
  try{return (await json(localUrl()+'/health/live',{signal:AbortSignal.timeout(1200)})).node===profile.credentials[0].identityId}
  catch{return false}
}
function start(){
  if(closing||runner||!profile)return;
  const exe=getDotnet(root);
  const id=profile.credentials[0].identityId;
  const installer=path.join(root,'runtime','app','bin','MysticEgo.Installer.dll');
  log('Запуск сервиса Local…');
  const process=launch(exe,[installer,'--join',profileFile,'--parent-stdin','--no-lm','--root',root,'--output',path.join(home,id)],root,()=>{},{
    MYSTICEGO_DOTNET:exe,MYSTICEGO_GUI_SESSION:'1'
  });
  runner=process;
  process.done.then(()=>log('Сервис остановлен.'),()=>log('Ошибка запуска или остановки сервиса. Проверьте профиль и среду .NET.')).finally(()=>{if(runner===process)runner=null});
}
async function stop(){
  if(runner){runner.child.stdin.end('stop\n');await runner.done.catch(()=>{});}
}
async function connect({global,login,password},active){
  connection=undefined;
  const base=origin(global,true);
  const session=await signIn(base,{login,password},globalRequest);
  if(!active())return;
  const sites=session.sites.map(site=>({...site,publicUrl:origin(site.publicUrl)}));
  connection={...session,sites,serial:++serial};
  return {serial,sites};
}
async function provision({id,serial},active){
  if(runner||await health())throw new UserError('Остановите текущий Local перед сменой площадки.');
  if(!context().session||serial!==connection.serial)throw new UserError('Войдите в Global повторно.');
  const session=connection;
  const entry=await fetchProfile(session,id,globalRequest);
  if(closing||!active())return;
  if(context().session!==session)throw new UserError('Войдите в Global повторно.');
  await fs.writeFile(profileFile+'.tmp',JSON.stringify(entry),{mode:0o600});
  await fs.rename(profileFile+'.tmp',profileFile);
  profile=entry;
  log('Профиль площадки получен.');
  start();
}
const actions=new Map();
function handle(name,action,mutating=true){
  actions.set(name,async(input,active)=>{
    if(closing)throw new UserError('Сервис завершает работу.');
    if(!mutating)return action(input,active);
    if(updatesController.restarting()||updatesController.status().phase==='installing')throw new UserError('Идёт обновление Local.');
    if(busy)throw new UserError('Дождитесь завершения текущей операции.');
    busy=true;
    try{return await action(input,active)}finally{busy=false}
  });
}
async function open(){
  await highlights.load();
  try{profile=validateProfile(JSON.parse(await fs.readFile(profileFile,'utf8')))}
  catch(error){if(error.code!=='ENOENT')log('Не удалось загрузить сохранённый профиль. Подключитесь к Global повторно.')}
  handle('connect',connect);
  handle('account-security',async value=>{await shell.openExternal(origin(value,true)+'/account-security')});
  handle('provision',provision);
  handle('inventory',expected=>readInventory(expected,context,globalRequest),false);
  handle('release-highlights-dismiss',tag=>highlights.dismiss(tag),false);
  handle('status',async()=>{
    const online=await health();
    const {session,siteId}=context();
    return {serial:session?.serial??null,siteId,releaseHighlights:highlights.get(),online,running:!!runner,name:profile?.name,global:session?.base||profile?.endpoints.globalUrl,address:profile?.endpoints.publicUrl,logs};
  },false);
  handle('start',async()=>{if(!await health())start()});
  handle('stop',stop);
  handle('panel',async()=>{if(await health())await shell.openExternal(localUrl())});
  handle('update-status',()=>updatesController.status(),false);
  handle('update-action',action=>updatesController.action(action),false);
  handle('quit',()=>{setImmediate(()=>app.quit())});
  admin=await serveAdmin({home,openPath:file=>shell.openPath(file),actions,onSessionEnd:()=>{connection=undefined}});
  updatesController=updater.startDesktopUpdates({app,root,product:'LocalDesktop',
    serviceActive:admin.listening,canRestart:()=>!closing&&!busy&&!runner});
  await admin.open();
  if(!await health())start();
}
if(!app.requestSingleInstanceLock())app.quit();
else{
  app.on('second-instance',()=>{
    if(!closing)void admin?.open().catch(()=>console.error('Не удалось открыть браузер Local.'));
  });
  app.on('before-quit',event=>{
    if(closing)return;
    event.preventDefault();
    closing=true;
    void Promise.all([admin?.close(),stop()]).finally(()=>app.quit());
  });
  app.whenReady().then(open).catch(()=>{console.error('Не удалось запустить Local.');app.quit()});
}
