import {app,BrowserWindow,dialog,ipcMain,Menu,screen,shell,Tray} from 'electron';
import {execFile,execFileSync} from 'node:child_process';
import {endianness} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import path from 'node:path';
import {personalSession, watchPlayback} from './player-status.mjs';
import {createRoamingPointer} from './roaming-pointer.mjs';
import {companionLoginOrigin, monitorSession, readGeometry, startRoaming, supportsRoaming} from './desktop-roaming.mjs';
const home=path.dirname(fileURLToPath(import.meta.url));
let window,walkTimer,monitors;
let handoff = null, handoffShown = false;
const handoffInput = process.env.MYSTICEGO_AVATAR_HANDOFF === '1' ? new Promise(resolve=>{
  let input='';
  const finish=value=>{clearTimeout(timer);process.stdin.removeListener('data',data);process.stdin.removeListener('end',end);resolve(value)};
  const data=chunk=>{input+=chunk.toString();if(input.length>12000)finish(null)};
  const end=()=>{try{
    const value=JSON.parse(input);
    if(typeof value.token!=='string'||!value.token||value.token.length>8192||!['walk','perch'].includes(value.motion)||!Number.isFinite(value.horizontal)||value.horizontal<0||value.horizontal>1||!Number.isFinite(value.phaseSeconds)||value.phaseSeconds<0||value.phaseSeconds>3600||!['neutral','happy','sad','angry','surprised'].includes(value.mood))throw Error();
    finish(value);
  }catch{finish(null)}};
  const timer=setTimeout(()=>finish(null),4000);
  process.stdin.on('data',data);process.stdin.once('end',end);process.stdin.resume();
}) : Promise.resolve(null);
const allowedHosts=['127.0.0.1','localhost'];
const configuredApi = process.env.MYSTICEGO_DESKTOP_API_URL || '';
function isLocal(value){try{const u=new URL(value);return ['http:','https:'].includes(u.protocol)&&allowedHosts.includes(u.hostname)}catch{return false}}
function create(){
 window=new BrowserWindow({width:340,height:440,transparent:true,backgroundColor:'#00000000',frame:false,hasShadow:false,alwaysOnTop:true,skipTaskbar:true,resizable:true,show:false,
  webPreferences:{preload:path.join(home,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true}});
 window.setVisibleOnAllWorkspaces(true,{visibleOnFullScreen:false});
 window.webContents.setWindowOpenHandler(({url})=>{if(isLocal(url))shell.openExternal(url);return {action:'deny'}});
 window.webContents.on('will-navigate',(event,url)=>{if(canRoam||process.env.MYSTICEGO_AVATAR_HANDOFF==='1'||(!url.startsWith('file:')&&!isLocal(url)))event.preventDefault()});
 const url=process.env.MYSTICEGO_AVATAR_HANDOFF==='1'?'':process.env.MYSTICEGO_DESKTOP_DEV_URL;
 if(url&&isLocal(url))window.loadURL(url);else window.loadFile(path.join(home,'dist','index.html'));
 if(canWatchPlayer) installMonitors();
 window.once('closed',stopRoaming);
 window.once('closed',stopPlayer);
 window.webContents.on('did-start-loading',stopPlayer);
 window.webContents.on('render-process-gone',()=>window.close());
 window.once('ready-to-show',()=>{if(!handoffShown){dockTaskbar();if(process.env.MYSTICEGO_AVATAR_HANDOFF!=='1')window.show()}});
}
const canRoam = supportsRoaming(process.platform, process.env);
const bundledPage = pathToFileURL(path.join(home,'dist','index.html')).href;
let tray, cancelRoaming, savedBounds, ownerTimer, ownerExpires = 0, askingToRoam = false;
let pointer, pointerTimer, previousFigureHint;
const canWatchPlayer=personalSession(process.platform,process.env);
let playerPlaying=false, playerCancel, playerPending=false;
function monitorAllowed(){
 return canWatchPlayer && ownerExpires>Date.now() && window && !window.isDestroyed() &&
   window.isVisible() && window.webContents.getURL()===bundledPage;
}
function monitorMenu(items){
 const menu=Menu.buildFromTemplate(items);
 menu.on('menu-will-show',()=>monitors?.menu(true));
 menu.on('menu-will-close',()=>monitors?.menu(false));
 return menu;
}
function refreshTray(){
 if(!tray)return;
 tray.setContextMenu(monitorMenu([
  {label:'Остановить прогулку',click:stopRoaming},
  ...(monitors?.actions()??[]),
  {label:'Закрыть аватар',click:()=>window.close()}
 ]));
}
function installMonitors(){
 monitors=monitorSession({window,screen,allowed:monitorAllowed,
  getSaved:()=>savedBounds,setSaved:bounds=>{savedBounds=bounds},
  changed:moved=>{
   refreshTray();
   if(moved)window.webContents.send('avatar:monitor-moved');
  }});
 const events=['display-added','display-removed','display-metrics-changed'];
 for(const name of events)screen.on(name,monitors.reconnect);
 window.webContents.on('context-menu',(event,params)=>{
  if(!monitorAllowed()||params.isEditable)return;
  event.preventDefault();
  monitorMenu(monitors.actions()).popup({window});
 });
 window.once('closed',()=>{
  for(const name of events)screen.off(name,monitors.reconnect);
  monitors=null;
 });
}
ipcMain.handle('avatar:monitor',(event,action)=>{
 if(!monitorAllowed()||event.sender!==window.webContents||event.senderFrame!==window.webContents.mainFrame)return false;
 return monitors.request(action,items=>monitorMenu(items).popup({window}));
});
function stopPlayer(){
 playerCancel?.();playerCancel=undefined;playerPlaying=false;
}
ipcMain.handle('avatar:player',async(event,enabled)=>{
 const trusted=()=>canWatchPlayer&&window&&!window.isDestroyed()&&event.sender===window.webContents&&
   event.senderFrame===window.webContents.mainFrame&&window.webContents.getURL()===bundledPage;
 if(!trusted())return false;
 if(enabled!==true){stopPlayer();return false}
 if(playerPending||playerCancel||!(ownerExpires>Date.now()))return false;
 const expiry=ownerExpires;
 const valid=()=>trusted()&&ownerExpires===expiry&&expiry>Date.now();
 playerPending=true;
 try{
  const {response}=await dialog.showMessageBox(window,{type:'question',title:'Реакция на плеер',
   message:'Реагировать на воспроизведение в системном плеере?',
   detail:'До выхода из аккаунта ассистент проверяет только состояние воспроизведения. Видео тоже может вызвать танец. Звук и названия треков не запрашиваются.',
   buttons:['Отмена','Включить'],defaultId:0,cancelId:0});
  if(response!==1||!valid())return false;
  playerCancel=watchPlayback({platform:process.platform,valid,update:state=>{
   playerPlaying=state==='playing';
   if(state==='off'||state==='unavailable')playerCancel=undefined;
   if(trusted())window.webContents.send('avatar:player-status',state);
  }});
  return true;
 }finally{playerPending=false}
});
function figureWindowId() {
 // Only the main-process BrowserWindow handle is accepted. No renderer or IPC supplies the XID.
 const handle=window.getNativeWindowHandle();
 return endianness()==='LE'?handle.readUInt32LE():handle.readUInt32BE();
}
function figureFocusHint(mode) {
 return execFileSync('/usr/bin/python3',['-I',path.join(home,'native','figure_focus.py'),String(figureWindowId()),mode],
   {timeout:1500,maxBuffer:1024,encoding:'utf8'}).trim();
}
function fromCompanion(event) {
 return canRoam && event.sender === window?.webContents && event.senderFrame === window.webContents.mainFrame && event.senderFrame?.url === bundledPage;
}
ipcMain.handle('avatar:roaming-drag',(event,enabled,u,v)=>
 fromCompanion(event) && ownerExpires > Date.now() && (pointer?.drag(enabled,u,v) ?? false));
function stopRoaming() {
 clearInterval(pointerTimer);
 pointer?.reset(); pointer = null;
 clearTimeout(ownerTimer);
 if (!savedBounds) return;
 cancelRoaming?.(); cancelRoaming = null;
 tray?.destroy(); tray = null;
 if (!window.isDestroyed()) {
  window.setIgnoreMouseEvents(false); window.setFocusable(true);
  if(previousFigureHint!==undefined){
   try{figureFocusHint(previousFigureHint)}catch{console.error('Не удалось восстановить подсказку фокуса X11.')}
  }
  window.setBounds(savedBounds); window.webContents.send('avatar:roaming-motion','off');
  window.show();
 }
 previousFigureHint=undefined;
 savedBounds = null;
}
ipcMain.handle('avatar:roaming', async (event, enabled) => {
 if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || event.senderFrame.url !== bundledPage) return false;
 if (enabled !== true) { ownerExpires = 0; monitors?.reset(); stopRoaming(); return false; }
 if (!canRoam) return false;
 if (!(ownerExpires > Date.now())) throw Error('Войдите в Companion с действующей учётной записью владельца AuditDesktop.');
 if (cancelRoaming || askingToRoam) return Boolean(cancelRoaming);
 askingToRoam = true;
 try {
  const {response} = await dialog.showMessageBox(window, {type:'question', title:'Прогулка по рабочему столу',
   message:'Разрешить аватару подходить к элементам активного окна?',
   detail:'На время прогулки Companion читает координаты доступных элементов через AT-SPI на этом ПК. Остановить прогулку или закрыть аватар можно из системного лотка.',
   buttons:['Отмена','Начать прогулку'], defaultId:0, cancelId:0});
  if (response !== 1 || window.isDestroyed() || !(ownerExpires > Date.now())) return false;
  stopWalk(); savedBounds = window.getBounds();
  tray = new Tray(path.join(home,'station','audit-icon.png'));
  refreshTray();
  tray.setToolTip('MysticEgo · Прогулка');
  const area = screen.getDisplayMatching(savedBounds).workArea;
  // Keep an explicit logical size during motion. Repeated setPosition calls on
  // X11 can round the current size up on every move at fractional display scales.
  const size = {width:Math.min(180,area.width),height:Math.min(235,area.height)};
  const move = (x,y) => window.setBounds({x,y,...size},false);
  move(savedBounds.x,savedBounds.y);
  window.setIgnoreMouseEvents(true); window.setFocusable(false); window.showInactive();
  previousFigureHint=figureFocusHint('enter');
  pointer = createRoamingPointer({window,screen,move});
  pointerTimer = setInterval(()=>pointer?.tick(),25);
  let lastStatus;
  cancelRoaming = startRoaming({window, screen, move, paused:()=>monitors?.paused()||pointer?.paused()||playerPlaying, snapshot:signal => readGeometry(path.join(home,'native','linux_geometry.py'),signal,figureWindowId()),
   onMotion:motion => window.webContents.send('avatar:roaming-motion',motion),
   onStatus:status => { if (status !== lastStatus) { lastStatus = status; tray?.setToolTip('MysticEgo · ' + status); } }});
  ownerTimer = setTimeout(stopRoaming, Math.min(ownerExpires - Date.now(), 2147483647));
  return true;
 } catch (error) {
  stopRoaming(); throw error;
 } finally { askingToRoam = false; }
});
function stopWalk(){if(walkTimer){clearInterval(walkTimer);walkTimer=null}}
function dockTaskbar(){stopWalk();const display=screen.getDisplayMatching(window.getBounds());const w=window.getBounds().width,h=window.getBounds().height;window.setPosition(display.workArea.x+display.workArea.width-w-10,display.workArea.y+display.workArea.height-h)}
const geoBinary=process.env.MYSTICEGO_GEOMETRY_PATH||path.join(home,'native','published','MysticEgo.DesktopGeometry'+(process.platform==='win32'?'.exe':''));
function geometry(){return new Promise((resolve,reject)=>{execFile(process.env.MYSTICEGO_DOTNET||geoBinary,process.env.MYSTICEGO_DOTNET?[path.join(home,'..','runtime','app','bin','MysticEgo.DesktopGeometry.dll'),'--json']:['--json'],{timeout:3500,maxBuffer:262144},(error,stdout)=>{if(error)return reject(error);try{resolve(JSON.parse(stdout))}catch(e){reject(e)}})})}
ipcMain.handle('avatar:login',async(event,login,password)=>{
 if(event.sender!==window.webContents || event.senderFrame!==window.webContents.mainFrame)throw Error('Недопустимый источник');
 ownerExpires=0;monitors?.reset();stopPlayer();stopRoaming();
 if(typeof login!=='string'||typeof password!=='string'||login.length>160||password.length>256)throw new Error('Некорректные данные входа');
 const auth=companionLoginOrigin(process.env,event.senderFrame.url===bundledPage);
 const response=await fetch(auth.replace(/\/$/,'')+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({login,password}),redirect:'error',signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw new Error('Ошибка входа: '+response.status);
 const result=await response.json();
 if(canWatchPlayer&&event.senderFrame?.url===bundledPage&&result.user?.login&&result.user.login===process.env.MYSTICEGO_COMPANION_OWNER)ownerExpires=Date.parse(result.expiresAt);
 return result.accessToken;
});
ipcMain.handle('avatar:request',async(event,params)=>{
 if(event.sender!==window.webContents)throw new Error('Недопустимый источник');
 const {api,path:route,token='',guest='',method='GET',body}=params||{};
 if(!isLocal(api)||typeof route!=='string'||!['GET','POST'].includes(method)||
    typeof token!=='string'||token.length>8192||typeof guest!=='string'||guest.length>64)throw new Error('Запрос не разрешён');
 const endpoint=new URL(api);
 if(!['5300','5350'].includes(endpoint.port)&&endpoint.origin!==configuredApi)throw new Error('Недопустимый порт');
 const url=new URL(route,endpoint);
 if(url.origin!==endpoint.origin||url.search||url.hash)throw new Error('Недопустимый маршрут');
 const routes=/^\/api\/v1\/(avatars\/((personal|account)\/(profile|asset\/[a-f0-9]{32})|theme(\/assets\/[a-f0-9]{32})?)|assistant\/(persona|workbench\/(chat|proposals\/[0-9a-f-]{36}\/confirm))|guest\/(login|assistant|logout))$/i;
 if(!routes.test(url.pathname)&&url.pathname!=='/bundled/mysticego.vrm')throw new Error('Недопустимый маршрут');
 const headers={};
 if(token)headers.Authorization='Bearer '+token;
 if(guest)headers['X-Guest-Session']=guest;
 if(method==='POST')headers['Content-Type']='application/json';
 const response=await fetch(url,{method,headers,body:method==='POST'?String(body||'{}').slice(0,32768):undefined,signal:AbortSignal.timeout(155000),redirect:'error'});
 const bytes=await response.arrayBuffer();if(bytes.byteLength>34*1024*1024)throw new Error('Ответ слишком велик');
 return {status:response.status,ok:response.ok,data:Buffer.from(bytes)};
});
ipcMain.handle('avatar:walk',(event,enabled)=>{
 if(event.sender!==window.webContents)throw new Error('Недопустимый источник');
 if(cancelRoaming)return false;
 stopWalk();if(enabled!==true)return true;
 let direction=-1;
 walkTimer=setInterval(()=>{
  if(!window||window.isDestroyed()){stopWalk();return}
  if(playerPlaying||monitors?.paused())return;
  const {x,y,width}=window.getBounds();
  const work=screen.getDisplayMatching(window.getBounds()).workArea;
  const left=work.x+6,right=Math.max(left,work.x+work.width-width-6);
  let position=x+direction*4;
  if(position<=left||position>=right){direction*=-1;position=Math.max(left,Math.min(right,position));window.webContents.send('avatar:edge')}
  window.setPosition(position,y);
 },55);
 return true;
});
ipcMain.handle('avatar:approved-link',(event,raw)=>{
 if(event.sender!==window.webContents)throw new Error('Недопустимый источник');
 const url=new URL(raw);
 if(url.protocol!=='https:'||!['www.google.com','www.youtube.com'].includes(url.host)||url.username||url.password)throw new Error('Адрес не разрешён');
 return shell.openExternal(url.href);
});
ipcMain.handle('avatar:context',async event=>{
 if(event.sender!==window.webContents)throw Error('Недопустимый источник');
 if(!handoffShown)handoff=await handoffInput;
 return {api:configuredApi,canRoam,canWatchPlayer,scope:process.env.MYSTICEGO_DESKTOP_SCOPE||'audit',handoff};
});
ipcMain.handle('avatar:handoff-ready',event=>{
 if(event.sender!==window.webContents||!handoff||handoffShown) return false;
 const bounds=window.getBounds(), area=screen.getDisplayMatching(bounds).workArea;
 window.setPosition(area.x+Math.round(Math.max(0,area.width-bounds.width)*handoff.horizontal),area.y+Math.max(0,area.height-bounds.height));
 window.showInactive();
 handoffShown=true;
 handoff=null;
 console.log('MYSTICEGO_AVATAR_HANDOFF_READY');
 return true;
});
ipcMain.handle('avatar:dock-taskbar',()=>{dockTaskbar();return true});
ipcMain.handle('avatar:windows',async()=>{try{return await geometry()}catch{return []}});
ipcMain.handle('avatar:anchor',async(_event,title)=>{
 stopWalk();
 if(cancelRoaming)return false;
 if(typeof title!=='string'||title.length>160)throw new Error('Bad title');
 const revision=monitors?.revision();
 if(monitors?.paused())return false;
 const windows=await geometry().catch(()=>[]);
 const match=windows.find(x=>x.title===title&&x.width>100&&x.height>100);
 if(cancelRoaming||!match||revision!==monitors?.revision()||monitors?.paused())return false;
 const display=screen.getDisplayMatching({x:match.x,y:match.y,width:match.width,height:match.height});
 const bounds=display.workArea;const w=window.getBounds().width,h=window.getBounds().height;
 window.setPosition(Math.max(bounds.x,Math.min(bounds.x+bounds.width-w,match.x+match.width-w)),Math.max(bounds.y,Math.min(bounds.y+bounds.height-h,match.y-h+52)));
 return true;
});
ipcMain.handle('avatar:click-through',(_event,ignore)=>{window.setIgnoreMouseEvents(Boolean(ignore),{forward:true});return true});
ipcMain.handle('avatar:close',()=>{window.close();return true});
app.whenReady().then(()=>{create();app.on('activate',()=>{if(BrowserWindow.getAllWindows().length===0)create()})});
app.on('window-all-closed',()=>{stopWalk();app.quit()});
