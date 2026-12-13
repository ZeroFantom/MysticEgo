// Exercise the packaged HTML, sandboxed preloads and real Electron window events
// in a disposable profile. No station accounts or production endpoints are used.
const {app,BrowserWindow,WebContentsView,ipcMain,screen}=require('electron');
const {join,resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {setTimeout:wait}=require('node:timers/promises');
const assert=require('node:assert/strict');

const root=resolve(__dirname,'../../desktop');
const profile=mkdtempSync(join(tmpdir(),'mystic-frame-'));
app.setPath('userData',profile);
app.on('window-all-closed',()=>{});
async function until(test,message){
  for(let i=0;i<100;i++){
    if(await test())return;
    await wait(50);
  }
  throw Error(message);
}

async function run(){
  const {frameOptions,installWindowFrame,panelBounds}=await import('../../desktop/control/window-frame.mjs');
  let agent=false;
  ipcMain.handle('station:snapshot',()=>({isAgent:agent,actor:null,logs:[],globals:[],features:{apps:{}}}));
  ipcMain.handle('local:status',()=>({logs:[]}));
  ipcMain.handle('desktop-update:status',()=>({phase:'unsupported'}));
  for(const name of ['audit','local','agent']){
    agent=name==='agent';
    const dir=join(root,name==='local'?'local':'station');
    const page=join(dir,'index.html');
    const win=new BrowserWindow({...frameOptions(screen,640,460),
      webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,preload:join(dir,'preload.cjs')}});
    const setPanel=installWindowFrame(win,ipcMain,pathToFileURL(page).href);
    const js=code=>win.webContents.executeJavaScript(code);
    const click=action=>js(`document.querySelector('[data-window-action="${action}"]').click()`);
    const caption=()=>js("document.querySelector('[data-window-action=toggle]').title");
    await win.loadFile(page);
    await until(()=>js("document.querySelectorAll('.window-actions button').length===3"),'Missing controls');
    if(name!=='local')await until(()=>js('document.body.dataset.product==='+JSON.stringify(name)),'Wrong station');
    assert.equal(await js("document.querySelector('.window-frame').getBoundingClientRect().height"),40);
    if(name==='audit'){
      const view=new WebContentsView({webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
      win.contentView.addChildView(view);
      const fit=()=>view.setBounds(panelBounds(win));
      win.on('resize',fit);
      await view.webContents.loadURL('data:text/html,<main>Panel</main>');
      assert.equal(await view.webContents.executeJavaScript('typeof window.desktopFrame'),'undefined');
      for(const role of ['Orchestra','Global']){
        setPanel(role);
        await until(()=>js("document.querySelector('#panel-title').textContent").then(label=>label===role),'Missing panel title');
        for(const width of [400,680]){
          win.setSize(width,400);
          await wait(180);
          fit();
          const top=await js("document.querySelector('.window-frame').getBoundingClientRect().bottom");
          assert.equal(view.getBounds().y,top);
          assert.equal(await js("document.querySelector('.window-actions').getBoundingClientRect().right<=innerWidth"),true);
          assert.equal(await js("document.querySelector('#back').getBoundingClientRect().width>0"),true);
        }
      }
      win.removeListener('resize',fit);
      win.contentView.removeChildView(view);
      view.webContents.close();
      setPanel('');
    }
    const original=await caption();
    await click('toggle');
    await until(async()=>win.isMaximized() && (await caption())!==original,'Maximize failed');
    await click('toggle');
    await until(async()=>!win.isMaximized() && (await caption())===original,'Restore failed');
    await click('minimize');
    await until(()=>win.isMinimized(),'Minimize failed');
    win.restore();
    await until(()=>!win.isMinimized(),'Unminimize failed');
    let closed=false;
    win.once('close',e=>{e.preventDefault();closed=true});
    await click('close');
    await until(()=>closed,'Close bypassed the shutdown handler');
    assert.ok(!win.isDestroyed());
    win.destroy();
    console.log('PASS',name,'on',process.platform,screen.getPrimaryDisplay().scaleFactor);
  }
}

app.whenReady().then(run).then(()=>app.exit(0),error=>{console.error(error);app.exit(1)});
app.once('quit',()=>{try{rmSync(profile,{recursive:true,force:true})}catch{/* Chromium may still hold the profile lock on Windows. */}});
