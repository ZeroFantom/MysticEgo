// No external requests or desktop accounts. Exercise the real Electron
// Notification implementation against the test driver's private D-Bus.
const {app,Notification}=require('electron');
const {randomUUID}=require('node:crypto');
const {setTimeout:wait}=require('node:timers/promises');
const assert=require('node:assert/strict');

if(process.env.MYSTIC_NOTICE_FIXTURE!=='1')throw Error('Use the isolated audit-notification.py driver');
const stages=[];
function logsByStage(){return stages.join(' / ')}
app.whenReady().then(async()=>{
  const {createMessageNotices}=await import('../../desktop/station/message-notices.mjs');
  const owner=randomUUID(),first=randomUUID(),second=randomUUID();
  const row=senderId=>({id:randomUUID(),senderId,recipient:owner,kind:'message',messageId:randomUUID(),
    read:false,at:new Date().toISOString(),text:'private fixture'});
  const incoming=row(second),feed=[row(first)];
  const auth={id:owner,generation:1,central:'https://audit.invalid',token:'fixture',expiration:Date.now()+60000};
  const logs=stages;
  const notices=createMessageNotices({
    session:()=>auth,background:()=>true,verify:async()=>true,
    request:async()=>Response.json(feed),Notification,open:()=>{},log:line=>logs.push(line)
  });
  assert.ok(Notification.isSupported(),'Electron notification support requires libnotify');
  await notices.poll();
  feed.unshift(incoming);
  await notices.poll();
  await notices.poll();
  for(let i=0;i<80&&!logs.some(s=>s.endsWith('подтверждён Electron'));i++)await wait(100);
  assert.equal(logs.filter(s=>s.endsWith('показ запрошен')).length,1);
  assert.equal(logs.filter(s=>s.endsWith('подтверждён Electron')).length,1);
  await wait(500);
  notices.reset();
  app.exit(0);
}).catch(error=>{console.error(error.name,error.message,logsByStage());app.exit(1)});
