import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {readFileSync} from 'node:fs';
import {frameHeight,frameOptions,installWindowFrame} from './window-frame.mjs';

test('launcher uses logical desktop coordinates',()=>{
  const screen={getCursorScreenPoint:()=>({x:-10,y:15}),
    getDisplayNearestPoint:p=>({workArea:{width:p.x<0?360:1920,height:310}})};
  const options=frameOptions(screen,1090,795);
  assert.equal(options.frame,false);
  assert.equal(options.width,360);
  assert.equal(options.minHeight,310);
  const css=readFileSync(new URL('window-frame.css',import.meta.url),'utf8');
  assert.ok(css.includes('--frame-height:'+frameHeight+'px'));
});

test('only the exact local main frame can request window commands',()=>{
  const frame={url:'file:///app/index.html'};
  const sender={mainFrame:frame,send(){},isDestroyed:()=>false};
  const event={sender,senderFrame:frame};
  let command,closed=false;
  const ipc={
    handle:(_,fn)=>command=fn,
    removeHandler:()=>command=null
  };
  const win=Object.assign(new EventEmitter(),{
    webContents:sender,setMenu(){},isDestroyed:()=>false,
    isFullScreen:()=>false,isMaximized:()=>false,close:()=>{closed=true}
  });
  installWindowFrame(win,ipc,frame.url);
  assert.deepEqual(command(event,'state'),{maximized:false});
  assert.throws(()=>command({...event,sender:{}},'close'));
  assert.throws(()=>command({...event,senderFrame:{...frame}},'close'));
  assert.throws(()=>command(event,'destroy'));
  frame.url='https://panel.invalid/';
  assert.throws(()=>command(event,'close'));
  assert.equal(closed,false);
  frame.url='file:///app/index.html';
  command(event,'close');
  assert.equal(closed,true);
  win.emit('closed');
  assert.equal(command,null);
});

test('Local packages every shared launcher dependency referenced by AgentDesktop',()=>{
  const source=path=>readFileSync(new URL('../../'+path,import.meta.url),'utf8');
  const controller=source('services/Api.Local/Controllers/ClubDeploymentController.cs');
  for(const file of ['main.mjs','index.html','view.js']){
    for(const [,dependency] of source('desktop/station/'+file).matchAll(/["']\.\.\/([\w./-]+)["']/g)){
      if(dependency==="..")continue;
      assert.ok(controller.includes('"desktop/'+dependency+'"'),'Missing '+dependency+' in Agent package');
    }
  }
});

test('station UI is bundled, browser destinations are external, and chat belongs to Audit',()=>{
  const read=file=>readFileSync(new URL('../station/'+file,import.meta.url),'utf8');
  assert.doesNotMatch(read('main.mjs'),/WebContentsView|loadURL\(|openPanel\(/);
  assert.match(read('main.mjs'),/if\(!isAgent\)\{\s+const chat=createPersonalChat/);
  assert.match(read('main.mjs'),/shell\.openExternal\(address\(target\)\)/);
  assert.match(read('main.mjs'),/shell\.openExternal\(address\(org\.publicUrl/);
  assert.doesNotMatch(read('index.html'),/<(iframe|webview)|id="(embedded|panel|portal)"/);
});
