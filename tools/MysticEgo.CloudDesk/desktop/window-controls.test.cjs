const test=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {installWindowControls,windowBounds}=require('./window-controls.cjs');

function fixture(){
  const win=new EventEmitter(), frame={}, updates=[], events=[];
  let maximized=false, fullscreen=false, handler;
  Object.assign(win,{
    webContents:{send:(channel,value)=>updates.push([channel,value])},
    isMaximized:()=>maximized, isFullScreen:()=>fullscreen,
    maximize(){maximized=true;this.emit('maximize')},
    unmaximize(){maximized=false;this.emit('unmaximize')},
    setFullScreen(value){fullscreen=value;this.emit(value?'enter-full-screen':'leave-full-screen')},
    minimize:()=>events.push('minimized'),close:()=>events.push('close requested')
  });
  const ipc={
    handle(name,callback){assert.equal(name,'desk-window:action');handler=callback},
    removeHandler(name){assert.equal(name,'desk-window:action');handler=null}
  };
  installWindowControls(win,ipc,event=>{if(event!==frame)throw Error('IPC denied')});
  return {win,updates,events,run:(action,event=frame)=>handler(event,action),installed:()=>!!handler};
}

test('controls follow native window changes and use the guarded close path',()=>{
  const {win,updates,events,run,installed}=fixture();
  assert.equal(run('state'),false);
  run('toggle');
  assert.equal(run('state'),true);
  win.unmaximize();
  assert.equal(run('state'),false);
  win.setFullScreen(true);
  run('toggle');
  assert.deepEqual(updates,[true,false,true,false].map(flag=>['desk-window:changed',flag]));
  run('minimize');run('close');
  assert.deepEqual(events,['minimized','close requested']);
  assert.ok(installed());
  win.emit('closed');
  assert.ok(!installed());
});
test('foreign frames and arbitrary actions cannot control CloudDesk',()=>{
  const {run,events}=fixture();
  for(const action of ['close','minimize','toggle','state'])assert.throws(()=>run(action,{}),/IPC denied/);
  assert.throws(()=>run('destroy'),/команда/);
  assert.deepEqual(events,[]);
  assert.equal(run('state'),false);
});

test('initial window fits the available logical desktop without applying scale twice',()=>{
  assert.deepEqual(windowBounds({width:1920,height:1080}),{width:1320,height:900,minWidth:540,minHeight:420});
  assert.deepEqual(windowBounds({width:960,height:512}),{width:960,height:512,minWidth:540,minHeight:420});
  assert.deepEqual(windowBounds({width:480,height:360}),{width:480,height:360,minWidth:480,minHeight:360});
});

test('CloudDesk opens panels only on explicit commands to the external browser',async t=>{
  const fs=require('node:fs/promises');
  const path=require('node:path');
  const {createLocalCenter}=require('./local-center.cjs');
  const dir=await fs.mkdtemp(path.join(require('node:os').tmpdir(),'desk-links-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const opened=[];
  const center=createLocalCenter({root:dir,home:dir,data:path.join(dir,'data'),
    probeService:async()=>true,openExternal:url=>opened.push(url)});
  await center.snapshot();
  await center.start();
  assert.deepEqual(opened,[]);
  await assert.rejects(center.link('https://outside.invalid'));
  await center.link('orchestra');
  await assert.rejects(center.link('audit'));
  assert.deepEqual(opened,['http://127.0.0.1:5500/']);
  await center.close();
});
