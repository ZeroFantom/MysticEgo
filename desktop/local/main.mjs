import {app,shell} from 'electron';
import {serveAdmin,UserError} from './admin-web.mjs';
import updater from '../desktop-updates.cjs';
import {siteInventory} from './site-inventory.mjs';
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

const guid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
let admin,connection,profile,runner,closing=false,busy=false;
const logs=[];
function log(line){
  logs.push(String(line).slice(0,500));
  if(logs.length>50)logs.shift();
}
function origin(value,https=false){
  if(typeof value!=='string'||!URL.canParse(value))throw new UserError('Введите адрес узла.');
  const url=new URL(value);
  if(url.username||url.password||url.search||url.hash||url.pathname!=='/'||
    !(url.protocol==='https:'||!https&&url.protocol==='http:'))throw new UserError('Введите адрес узла без пути.');
  return url.origin;
}
function validate(entry,site,global){
  const credential=entry?.credentials?.[0];
  const links=entry?.endpoints;
  if(entry?.credentials?.length!==1||credential.kind!=='local'||!guid.test(credential.identityId)||
    links?.mode!=='native'||!guid.test(links.globalId)||links.globalId!==links.parentId)
    throw new UserError('Получен неподходящий профиль Local.');
  const upstream=origin(links.globalUrl,true);
  const publicUrl=origin(links.publicUrl);
  if(site&&(credential.identityId!==site.id||links.globalId!==site.parentId||upstream!==global||publicUrl!==origin(site.publicUrl)))
    throw new UserError('Профиль не совпадает с выбранной площадкой Global.');
  return entry;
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
  const auth=await json(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({login,password})});
  if(!auth.accessToken||!(Date.now()<Date.parse(auth.expiresAt)))throw new UserError('Войдите в Global повторно.');
  const headers={Authorization:'Bearer '+auth.accessToken};
  const [runtime,rows]=await Promise.all([json(base+'/api/v1/public/runtime'),json(base+'/api/v1/managed/topology',{headers})]);
  if(!rows.some(({node})=>node.kind==='global'&&node.id===runtime.nodeId&&node.enabled))
    throw new UserError('Укажите зарегистрированный Global.');
  const sites=rows.map(row=>row.node).filter(node=>node.kind==='local'&&node.enabled&&node.mode==='native'&&node.parentId===runtime.nodeId);
  if(!active())return;
  connection={base,globalId:runtime.nodeId,headers,sites,expiresAt:Date.parse(auth.expiresAt)};
  return sites.map(({id,name,publicUrl})=>({id,name,publicUrl}));
}
async function provision(id,active){
  if(runner||await health())throw new UserError('Остановите текущий Local перед сменой площадки.');
  if(!connection||!(Date.now()<connection.expiresAt))throw new UserError('Войдите в Global повторно.');
  const site=connection.sites.find(item=>item.id===id);
  if(!site||!guid.test(id))throw new UserError('Выберите площадку из списка Global.');
  const {base,headers}=connection;
  const entry=validate(await json(base+'/api/v1/managed/nodes/'+id+'/profile',{headers}),site,base);
  if(closing||!active())return;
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
  try{profile=validate(JSON.parse(await fs.readFile(profileFile,'utf8')))}
  catch(error){if(error.code!=='ENOENT')log('Не удалось загрузить сохранённый профиль. Подключитесь к Global повторно.')}
  handle('connect',connect);
  handle('account-security',async value=>{await shell.openExternal(origin(value,true)+'/account-security')});
  handle('provision',provision);
  handle('inventory',async()=>{
    const session=connection;
    const siteId=profile?.credentials[0]?.identityId;
    if(!session || !siteId || profile.endpoints.globalId!==session.globalId ||
        origin(profile.endpoints.globalUrl,true)!==session.base || !(Date.now()<session.expiresAt))
      throw new UserError('Подключитесь к Global текущей площадки.');
    const rows=await json(session.base+'/api/v1/managed/topology',{headers:session.headers});
    return siteInventory(rows,siteId,session.globalId);
  });
  handle('release-highlights-dismiss',tag=>highlights.dismiss(tag),false);
  handle('status',async()=>{
    const online=await health();
    return {releaseHighlights:highlights.get(),online,running:!!runner,name:profile?.name,global:profile?.endpoints.globalUrl,address:profile?.endpoints.publicUrl,logs};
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
