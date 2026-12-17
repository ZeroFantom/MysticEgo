const {app, BrowserWindow, dialog, Tray} = require('electron');
const assert = require('node:assert/strict');
const {execFile,execFileSync} = require('node:child_process');
const {promisify} = require('node:util');
const runFile=promisify(execFile);
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const {setTimeout: wait} = require('node:timers/promises');
const scratch = process.env.MYSTIC_TEST_SCRATCH;
if (!scratch || process.env.XAUTHORITY !== path.join(scratch,'Xauthority')) throw Error('Use companion-input.sh');
app.setPath('userData', path.join(scratch, 'profile'));
function mouse(...steps) {
  const points = steps.map(step => {
    if (!step.includes(',')) return step;
    const [x,y] = step.split(',').map(Number);
    const physical = require('electron').screen.dipToScreenPoint({x,y});
    return [physical.x,physical.y].join(',');
  });
  return runFile('/usr/bin/python3', ['-I', path.join(__dirname,'fixture-pointer.py'), ...points]);
}
async function until(check, reason, timeout=15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await wait(40);
  }
  throw Error(reason);
}
async function serve(handler) {
  const server = http.createServer(handler);
  await new Promise(done => server.listen(0,'127.0.0.1',done));
  server.unref();
  return 'http://127.0.0.1:' + server.address().port;
}
async function run() {
  const vrm = fs.readFileSync(path.join(scratch,'sample.vrm'));
  const auth = await serve((request,response) => {
    assert.equal(request.url,'/api/auth/login');
    response.end(JSON.stringify({accessToken:'fixture-session',expiresAt:new Date(Date.now()+300000),user:{login:'owner'}}));
  });
  const api = await serve((request,response) => {
    if (request.url === '/bundled/mysticego.vrm') return response.end(vrm);
    if (request.url.endsWith('/profile')) return response.end(JSON.stringify({selection:null,assets:[]}));
    if (request.url.endsWith('/persona')) return response.end(JSON.stringify({moveDesktop:true}));
    response.writeHead(404).end();
  });
  Object.assign(process.env, {MYSTICEGO_PERSONAL_AUTH:auth, MYSTICEGO_PERSONAL_COMPANION:'1',
    MYSTICEGO_COMPANION_OWNER:'owner', MYSTICEGO_DESKTOP_SCOPE:'audit', MYSTICEGO_DESKTOP_AUTH_URL:api, MYSTICEGO_DESKTOP_API_URL:api});
  let menu, tip = '';
  const setTip = Tray.prototype.setToolTip;
  Tray.prototype.setToolTip = function(value) { tip=value; return setTip.call(this,value); };
  const setMenu = Tray.prototype.setContextMenu;
  Tray.prototype.setContextMenu = function(value) { menu=value; return setMenu.call(this,value); };
  let silhouette = [];
  const setShape = BrowserWindow.prototype.setShape;
  BrowserWindow.prototype.setShape = function(rects) {
    silhouette=rects;
    return setShape.call(this,rects);
  };
  dialog.showMessageBox = async (_window,options) => { assert.match(options.title,/Прогулка/); return {response:1}; };
  await import('../../desktop/main.mjs');
  await until(() => BrowserWindow.getAllWindows().length, 'Companion failed to launch');
  const win = BrowserWindow.getAllWindows()[0], js = code => win.webContents.executeJavaScript(code);
  await until(() => js("!!document.querySelector('button[title=Настройки]')").catch(()=>false), 'Missing settings');
  await wait(350);
  await js("if(!document.querySelector('input[autocomplete=username]'))document.querySelector('button[title=Настройки]').click()");
  await until(() => js("!!document.querySelector('input[autocomplete=username]')"), 'Missing login');
  // The isolated Xvfb fixture has no second display. Exercise the real preload
  // and IPC path both before login and after ownership has been established.
  assert.equal(require('electron').screen.getAllDisplays().length,1);
  const nextMonitor = () => js("window.mysticDesktop.monitor('next')");
  assert.equal(await nextMonitor(),false,'Monitor transfer was accepted before login');
  await js(`for(const [selector,value] of [['input[autocomplete=username]','owner'],['input[type=password]','fixture']]){
    const el=document.querySelector(selector); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,value);
    el.dispatchEvent(new Event('input',{bubbles:true}));
  }`);
  const button = name => `Array.from(document.querySelectorAll('button')).find(b=>b.textContent===${JSON.stringify(name)})`;
  await js(button('Войти')+'.click()');
  const walk = button('Гулять по элементам окон');
  await until(() => js(`Boolean(${walk} && !${walk}.disabled)`), 'VRM or owner login failed', 30000);
  // Manual tempo and style must work without enabling audio capture.
  await js(`{
    const panel=document.querySelector('[data-dance-controls]');
    panel.open=true;
    for(const [i,value] of ['manual','lively'].entries()){
      const input=panel.querySelectorAll('select')[i];
      input.value=value;input.dispatchEvent(new Event('change',{bubbles:true}));
    }
  }`);
  await until(()=>js("document.querySelector('[data-dance-controls] input[type=range]')?.value==='110'"),'Missing manual tempo slider');
  assert.equal(await js("document.querySelectorAll('[data-dance-controls] select')[1].value"),'lively');
  await js("document.querySelector('[data-dance-controls]').open=false");
  const original = win.getBounds();
  assert.equal(await nextMonitor(),false,'Monitor transfer was accepted without a destination');
  assert.deepEqual(win.getBounds(),original,'An unavailable monitor moved the window');
  // Split the private Xvfb desktop logically. Only monitor enumeration is
  // simulated, so the button, IPC, window movement and canvas stay real.
  const display=require('electron').screen;
  const {getAllDisplays,getDisplayMatching}=display;
  const area=display.getPrimaryDisplay().workArea, split=Math.floor(area.width/2);
  const screens=[0,1].map(id=>{
    const rect={...area,x:area.x+split*id,width:split};
    return {id,bounds:rect,workArea:rect,scaleFactor:id?1:1.75};
  });
  const control="document.querySelector('[aria-label=\"Перейти на другой монитор\"]')";
  await js("window.testCanvas=document.querySelector('canvas')");
  try {
    display.getAllDisplays=()=>screens;
    display.getDisplayMatching=rect=>screens[rect.x<split?0:1];
    await js(control+'.click()');
    await until(()=>win.getBounds().x<split,'Monitor button did not move the figure');
    assert.equal(await js("window.mysticDesktop.monitor('return')"),true);
    await until(()=>Math.abs(win.getBounds().x-original.x)<=1,'Monitor return did not restore placement');
    assert.ok(await js("window.testCanvas===document.querySelector('canvas')"),'Monitor switch restarted the renderer');
  } finally {
    display.getAllDisplays=getAllDisplays;
    display.getDisplayMatching=getDisplayMatching;
  }
  await js(`${walk}.click()`);
  await until(() => menu && js("!!document.querySelector('[data-surface=figure]')"), 'Figure mode did not start');
  const transfer = menu.items.find(item=>item.label==='Перейти на другой монитор');
  assert.ok(transfer,'Missing monitor transfer action in the figure tray');
  assert.equal(transfer.enabled,false,'A single display must disable monitor transfer');
  const {width,height} = require('electron').screen.getPrimaryDisplay().workArea;
  const bg = new BrowserWindow({width:width-5,height:height-5,x:0,y:0,frame:false,webPreferences:{sandbox:true}});
  await bg.loadURL('data:text/html,<button style="position:fixed;inset:0">Fixture</button><script>window.count=0;document.onclick=()=>count++</script>');
  bg.show(); bg.focus(); await wait(500);
  // Openbox gives the active fullscreen client priority over ABOVE.
  // A covered figure should wait, without stealing focus or moving unseen.
  const backgroundId=bg.getNativeWindowHandle().readUInt32LE();
  const activeId=()=>Number(execFileSync('xprop',['-root','_NET_ACTIVE_WINDOW'],{encoding:'utf8'}).trim().split(' ').at(-1));
  const torsoSpan=()=>silhouette.find(r=>r.y>80 && r.y<160 && r.width>12);
  await until(torsoSpan, 'No silhouette before fullscreen');
  const body=torsoSpan();
  bg.setFullScreen(true);
  await until(()=>tip.includes('Фигура за активным окном'), 'Fullscreen did not pause the covered figure');
  const parked=win.getBounds();
  await mouse([parked.x+body.x+Math.floor(body.width/2),parked.y+body.y].join(','),'down','up');
  await until(async()=>await bg.webContents.executeJavaScript('count')===1, 'Covered figure intercepted the foreground click');
  await bg.webContents.executeJavaScript('count=0');
  await mouse('8,8');
  await wait(450);
  assert.deepEqual(win.getBounds(),parked);
  assert.equal(activeId(),backgroundId);
  bg.setFullScreen(false);
  await until(()=>tip.includes('Прогулка'), 'Figure did not resume after fullscreen');
  // Move directly from transparent space to a visible point and press within
  // a single gesture. No waiting for a hover response or a renderer GPU probe.
  await until(torsoSpan, 'Missing visible body');
  const corner=win.getBounds();
  await mouse([corner.x+3,corner.y+3].join(','),'down','up');
  await until(async () => (await bg.webContents.executeJavaScript('count')) === 1, 'Transparent corner intercepted the click');
  await js("window.released=false;addEventListener('pointerup',()=>{window.released=true},{once:true})");
  const start=win.getBounds(), dx=start.x>250?-160:160, dy=start.y>140?-90:90;
  const torso=silhouette.filter(r=>r.y>80 && r.y<160).sort((a,b)=>b.width-a.width)[0];
  const grab=[start.x+torso.x+Math.floor(torso.width/2),start.y+torso.y];
  const steps=Array.from({length:6},(_,i)=>[
    grab[0]+Math.round(dx*(i+1)/6),grab[1]+Math.round(dy*(i+1)/6)
  ].join(','));
  // The private XTest helper sleeps 15 ms between events. This gesture lasts about 135 ms.
  await mouse(grab.join(','), 'down', ...steps, steps.at(-1), steps.at(-1), 'up');
  await until(() => js('window.released'), 'Pointer capture was not released');
  const end=win.getBounds();
  assert.ok(Math.abs(end.x-start.x-dx)<26 && Math.abs(end.y-start.y-dy)<26, 'Mesh drag did not move the native window: '+JSON.stringify({start,end,dx,dy,grab}));
  assert.equal(await bg.webContents.executeJavaScript('count'),1);
  assert.equal(activeId(),backgroundId, 'The figure took focus from the active application');
  await mouse('8,8'); await wait(300);
  assert.ok(Math.abs(win.getBounds().x-end.x)<90, 'Released figure followed the pointer');
  menu.items.find(item=>item.label==='Остановить прогулку').click();
  await until(() => js("!!document.querySelector('.floating-controls')"), 'Tray stop did not restore controls');
  // X11 may round the restored DIP bounds by one pixel at fractional scales.
  const tolerance = Number.isInteger(require('electron').screen.getPrimaryDisplay().scaleFactor) ? 0 : 1;
  const restored = win.getBounds();
  for (const key of Object.keys(original)) {
    assert.ok(Math.abs(restored[key]-original[key]) <= tolerance, 'Incorrect restored ' + key);
  }
  assert.deepEqual(silhouette,[]);
  assert.ok(await js("window.testCanvas===document.querySelector('canvas') && document.querySelector('.mystic-avatar-stage').dataset.phase==='ready'"));
  console.log('Passed fullscreen pause/resume, native input, focus, mesh drag, release, tray stop and VRM continuity');
}
run().then(()=>app.exit(0)).catch(error=>{console.error(error);app.exit(1);});
