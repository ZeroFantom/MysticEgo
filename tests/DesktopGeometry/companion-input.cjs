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
const mouse = (...steps) => runFile('/usr/bin/python3', ['-I', path.join(__dirname,'fixture-pointer.py'), ...steps]);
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
  let menu;
  const setMenu = Tray.prototype.setContextMenu;
  Tray.prototype.setContextMenu = function(value) { menu=value; return setMenu.call(this,value); };
  const input = new WeakMap(), ignore = BrowserWindow.prototype.setIgnoreMouseEvents;
  BrowserWindow.prototype.setIgnoreMouseEvents = function(value,...args) {
    input.set(this,!value); return ignore.call(this,value,...args);
  };
  dialog.showMessageBox = async (_window,options) => { assert.match(options.title,/Прогулка/); return {response:1}; };
  await import('../../desktop/main.mjs');
  await until(() => BrowserWindow.getAllWindows().length, 'Companion failed to launch');
  const win = BrowserWindow.getAllWindows()[0], js = code => win.webContents.executeJavaScript(code);
  await until(() => js("!!document.querySelector('button[title=Настройки]')").catch(()=>false), 'Missing settings');
  await wait(350);
  await js("if(!document.querySelector('input[autocomplete=username]'))document.querySelector('button[title=Настройки]').click()");
  await until(() => js("!!document.querySelector('input[autocomplete=username]')"), 'Missing login');
  await js(`for(const [selector,value] of [['input[autocomplete=username]','owner'],['input[type=password]','fixture']]){
    const el=document.querySelector(selector); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,value);
    el.dispatchEvent(new Event('input',{bubbles:true}));
  }`);
  const button = name => `Array.from(document.querySelectorAll('button')).find(b=>b.textContent===${JSON.stringify(name)})`;
  await js(button('Войти')+'.click()');
  const walk = button('Гулять по элементам окон');
  await until(() => js(`Boolean(${walk} && !${walk}.disabled)`), 'VRM or owner login failed', 30000);
  const original = win.getBounds();
  await js(`window.testCanvas=document.querySelector('canvas');${walk}.click()`);
  await until(() => menu && js("!!document.querySelector('[data-surface=figure]')"), 'Figure mode did not start');
  const bg = new BrowserWindow({width:1100,height:800,x:0,y:0,frame:false,webPreferences:{sandbox:true}});
  await bg.loadURL('data:text/html,<button style="position:fixed;inset:0">Fixture</button><script>window.count=0;document.onclick=()=>count++</script>');
  bg.show(); bg.focus(); await wait(500);
  const point = (u,v) => { const b=win.getBounds();return [b.x+Math.round(b.width*u),b.y+Math.round(b.height*v)]; };
  await mouse(point(.02,.02).join(',')); await wait(150); await mouse('down','up');
  await until(async () => (await bg.webContents.executeJavaScript('count')) === 1, 'Transparent corner intercepted the click');
  let grab;
  for (const v of [.28,.42,.55]) {
    const position=point(.5,v); await mouse(position.join(','));
    const deadline=Date.now()+2200;
    while (!input.get(win) && Date.now()<deadline) await wait(30);
    if (input.get(win)) { grab=position; break; }
  }
  assert.ok(grab, 'No interactive pixel on the visible model');
  await js("window.released=false;addEventListener('pointerup',()=>{window.released=true},{once:true})");
  const start=win.getBounds(), dx=start.x>250?-160:160, dy=start.y>140?-90:90;
  const steps=Array.from({length:6},(_,i)=>[
    grab[0]+Math.round(dx*(i+1)/6),grab[1]+Math.round(dy*(i+1)/6)
  ].join(','));
  // The private XTest helper sleeps 15 ms between events. This gesture lasts about 135 ms.
  await mouse('down', ...steps, steps.at(-1), steps.at(-1), 'up');
  await until(() => js('window.released'), 'Pointer capture was not released');
  const end=win.getBounds();
  assert.ok(Math.abs(end.x-start.x-dx)<26 && Math.abs(end.y-start.y-dy)<26, 'Mesh drag did not move the native window: '+JSON.stringify({start,end,dx,dy,grab}));
  assert.equal(await bg.webContents.executeJavaScript('count'),1);
  const active=execFileSync('xprop',['-root','_NET_ACTIVE_WINDOW'],{encoding:'utf8'}).trim().split(' ').at(-1);
  assert.equal(Number(active),bg.getNativeWindowHandle().readUInt32LE(), 'The figure took focus from the active application');
  await mouse('8,8'); await wait(300);
  assert.ok(Math.abs(win.getBounds().x-end.x)<90, 'Released figure followed the pointer');
  menu.items.find(item=>item.label==='Остановить прогулку').click();
  await until(() => js("!!document.querySelector('.floating-controls')"), 'Tray stop did not restore controls');
  assert.deepEqual(win.getBounds(),original);
  assert.ok(await js("window.testCanvas===document.querySelector('canvas') && document.querySelector('.mystic-avatar-stage').dataset.phase==='ready'"));
  console.log('Passed native input, focus, mesh drag, release, tray stop and VRM continuity');
}
run().then(()=>app.exit(0)).catch(error=>{console.error(error);app.exit(1);});
