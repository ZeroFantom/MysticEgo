import test from 'node:test';
import {runInNewContext} from 'node:vm';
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
  const main=read('main.mjs');
  // Both services live across window recreation. Only Audit may construct them
  // or expose their IPC channels, even when the pilot flag is set for Agent.
  assert.match(main,/const chat=isAgent\?null:createPersonalChat\(/);
  assert.match(main,/const decisions=isAgent\?null:createDecisions\(/);
  const channels=source=>Array.from(source.matchAll(/handle\('(chat-[^']+|decisions)'/g),m=>m[1]).sort();
  const auditBlocks=Array.from(main.matchAll(/^  if\(!isAgent\)\{([\s\S]*?)^  \}/gm),m=>m[1]).join('\n');
  assert.deepEqual(channels(auditBlocks),['chat-clear','chat-history','chat-mode','chat-send','decisions']);
  assert.deepEqual(channels(main),channels(auditBlocks));
  assert.match(auditBlocks,/if\(knowledgeEnabled\)handle\('decisions'/);
  // The account-scoped chat is now constructed before the window, so that
  // revocation and locking can cancel it. The Agent must never construct one.
  assert.match(main,/const chat=isAgent\?null:createPersonalChat\(\{/);
  const routes=source=>[...source.matchAll(/handle\('(chat-[\w-]+)'/g)].map(match=>match[1]).sort();
  const personal=[...main.matchAll(/^  if\(!isAgent\)\{\r?\n[\s\S]*?^  \}/gm)].map(match=>match[0]);
  const expected=['chat-clear','chat-history','chat-mode','chat-send'];
  assert.deepEqual(personal.flatMap(routes).sort(),expected,'Missing Audit-only IPC registration');
  assert.deepEqual(routes(main),expected,'Unexpected chat handler outside Audit');
  assert.match(read('main.mjs'),/shell\.openExternal\(address\(target\)\)/);
  assert.match(read('main.mjs'),/shell\.openExternal\(address\(org\.publicUrl/);
  assert.doesNotMatch(read('index.html'),/<(iframe|webview)|id="(embedded|panel|portal)"/);
});

test('only personal Audit gets the private memory bridge and handlers by default',()=>{
  const read=file=>readFileSync(new URL('../station/'+file,import.meta.url),'utf8');
  const main=read('main.mjs');
  assert.match(main,/const knowledgeEnabled=!isAgent&&process.env.MYSTICEGO_AUDIT_KNOWLEDGE!=='0'/);
  assert.match(main,/additionalArguments:knowledgeEnabled\?\['--audit-private-memory'\]:\[\]/);
  assert.match(main,/const knowledge=knowledgeEnabled\?createKnowledgeSession/);
  assert.match(main,/if\(knowledgeEnabled\)handle\('knowledge'/);
  assert.match(main,/actor\?\.id!=null&&actor.token&&Date.now\(\)<actor.expiration/);
  function preload(argv) {
    const bridge={};
    const contextBridge={exposeInMainWorld:(name,value)=>{bridge[name]=value}};
    const ipcRenderer={invoke:(channel,body)=>[channel,body]};
    runInNewContext(read('preload.cjs'),{process:{argv},require:()=>({contextBridge,ipcRenderer})});
    assert.equal(bridge.station.knowledge,undefined);
    assert.equal(bridge.station.decisions,undefined);
    return bridge.auditKnowledge;
  }
  assert.equal(preload([]),undefined);
  assert.equal(preload(['--agent-desktop']),undefined);
  const api=preload(['--audit-private-memory']);
  assert.deepEqual(Object.keys(api).sort(),['decisions','knowledge']);
  for(const name of Object.keys(api)) assert.deepEqual(api[name](42),['station:'+name,42]);
});
