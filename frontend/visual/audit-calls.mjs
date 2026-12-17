// Run from frontend with node visual/audit-calls.mjs after installing frontend + visual dependencies.
// Actual Chromium peers and fake capture devices, no external signaling, account, camera or microphone.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {build} from 'vite';
import {chromium} from 'playwright';

const root=fileURLToPath(new URL('../',import.meta.url));
const entry=root+'call-fixture.mjs';
const bundle=await build({root,configFile:false,logLevel:'error',build:{
 write:false,rollupOptions:{input:entry,output:{inlineDynamicImports:true}}
},plugins:[{
 name:'audit-calls-test',resolveId:id=>id===entry?id:undefined,
 load:id=>id===entry?`
  import {createElement as h} from 'react';
  import {createRoot} from 'react-dom/client';
  import {NodeApi} from './packages/sdk/src/index.ts';
  import {CTX} from './packages/ui/src/app/context.tsx';
  import {AuditCalls} from './packages/ui/src/pages/AuditCalls.tsx';
  const api=new NodeApi(location.origin,()=>'fixture');
  const app=createRoot(document.body);
  window.mount=(preferenceScope)=>app.render(h(CTX.Provider,{value:{api,preferenceScope}},h(AuditCalls)));
  window.mount('first');
 `:undefined
}]});
const js=bundle.output.find(file=>file.type==='chunk').code;
const peer='ae5ee260-ed17-4cb7-b1df-e074adab420c';
const origin='http://127.0.0.1:38088';
const direct={iceServers:[],iceTransportPolicy:'all'};
const browser=await chromium.launch({
 executablePath:process.env.CHROMIUM_PATH,
 args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--mute-audio']
});
const errors=[];
const button=(page,name)=>page.getByRole('button',{name,exact:true});
const connect=page=>button(page,/^Подключить/);
const end=page=>button(page,'Завершить');
const idle=page=>page.getByText('Нет активных звонков.').waitFor();
async function open(fixture,incoming,permission='accept'){
 const page=await browser.newPage({viewport:{width:390,height:844}});
 page.setDefaultTimeout(13000);
 page.on('pageerror',e=>errors.push(e.message));
 if(permission!=='accept')await page.clock.install();
 await page.addInitScript(permission=>{
  localStorage.setItem('mysticego.guest.presentation',JSON.stringify({language:'ru'}));
  const get=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  window.captured=[];
  window.peers=[];
  const Peer=window.RTCPeerConnection;
  window.RTCPeerConnection=class extends Peer {
   constructor(options){super(options);window.peers.push(this)}
  };
  navigator.mediaDevices.getUserMedia=async constraints=>{
   if(permission==='hold')await new Promise(resolve=>{window.allow=resolve});
   if(permission==='deny')throw new DOMException('secret error','NotAllowedError');
   const stream=await get(constraints);
   window.captured.push(...stream.getTracks());return stream;
  };
 },permission);
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin!==origin)return route.abort();
  if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><body><script type=module src="/app.js"></script>'});
  if(url.pathname==='/app.js')return route.fulfill({contentType:'text/javascript',body:js});
  const path=url.pathname.slice('/api/v1/collective/'.length);
  if(path==='contacts')return route.fulfill({json:[{status:'accepted',person:{id:peer,displayName:peer,nickname:'Тестовый контакт'}}]});
  if(path==='calls'&&req.method()==='POST'&&fixture.ended&&!incoming){
   const {kind,peer:recipient}=req.postDataJSON();
   assert.equal(recipient,peer);
   Object.assign(fixture,{id:crypto.randomUUID(),kind,phase:'ringing',ended:false,offer:null,answer:null});
   return route.fulfill({status:204});
  }
  const id=fixture.id??'active';
  if(path==='calls')return route.fulfill({json:{enabled:true,call:fixture.ended?null:{
   peer,incoming,id,kind:fixture.kind??'video',phase:fixture.phase??'accepted',remoteSdp:incoming?fixture.offer:fixture.answer
  }}});
  if(path==='calls/'+id+'/accept'&&incoming)fixture.phase='accepted';
  else if(path==='calls/'+id+'/ice')return route.fulfill({json:fixture.ice??direct});
  else if(path==='calls/'+id+'/signal'){
   const {type,sdp}=req.postDataJSON();
   if(fixture.ended||type!==(incoming?'answer':'offer')||fixture[type])errors.push('invalid or duplicate signal');
   fixture[type]=sdp;
  }else if(path==='calls/'+id+'/end')fixture.ended=true;
  else return route.fulfill({status:404});
  return route.fulfill({status:204});
 });
 await page.goto(origin);
 await page.getByText('Тестовый контакт',{exact:true}).waitFor();
 assert.ok(!(await page.locator('body').innerText()).includes(peer));
 return page;
}
const stopped=page=>page.waitForFunction(()=>window.captured.length&&window.captured.every(track=>track.readyState==='ended'));
try{
 if(process.env.AUDIT_CALLS_NO_UDP==='1'){
  // Explicit mode for managed Chromium with disabled direct UDP. No playback assertion here.
  for(const incoming of [false,true]){
   const fixture={phase:incoming?'ringing':'accepted'};
   const p=await open(fixture,incoming);
   if(incoming){
    await button(p,'Принять').click();
    await connect(p).click();
    await p.getByText(/Ждём, пока собеседник/).waitFor();
    fixture.offer=await p.evaluate(async()=>{
     const pc=new RTCPeerConnection();
     pc.addTransceiver('audio');pc.addTransceiver('video');
     try{return (await pc.createOffer()).sdp}finally{pc.close()}
    });
   }else await connect(p).click();
   await p.getByText(/Прямое соединение недоступно/).waitFor();
   await idle(p);await stopped(p);
   assert.ok(fixture.ended&&!fixture.answer&&(incoming||!fixture.offer));
   await p.close();
   console.log('PASS direct connection unavailable for',incoming?'recipient':'caller');
  }
  console.log('SKIP network playback in explicit no-UDP mode');
 }else{
  const call={ended:true};
  const a=await open(call,false),b=await open(call,true);
  for(const kind of ['audio','video','audio']){
   await Promise.all([idle(a),idle(b)]);
   await button(a,kind==='video'?'Видео':'Позвонить').click();
   await button(b,'Принять').click();
   for(const p of [a,b]){
    await connect(p).waitFor();
    assert.equal(await p.evaluate(()=>window.captured.some(t=>t.readyState==='live')),false);
   }
   const [first,second]=kind==='video'?[b,a]:[a,b];
   await connect(first).click();
   await first.getByText(/Ждём, пока собеседник/).waitFor();
   await connect(second).click();
   for(const p of [a,b]){
    await p.getByText('На связи',{exact:true}).waitFor();
    const mediaState=async video=>{
     const player=document.querySelector(video?'video[controls]':'audio[controls]');
     const stream=player?.srcObject;
     const pc=window.peers.at(-1);
     if(!player||!stream||!pc)return {ready:false,player:!!player,stream:!!stream};
     const inbound=[...(await pc.getStats()).values()].filter(r=>r.type==='inbound-rtp');
     const audio=inbound.find(r=>r.kind==='audio');
     const decoded=inbound.find(r=>r.kind==='video')?.framesDecoded??0;
     const samples=audio?.totalSamplesReceived??0;
     const playing=!player.paused&&!player.muted&&player.readyState>=2;
     const track=stream.getAudioTracks().some(t=>t.readyState==='live'&&!t.muted);
     const picture=video?player.videoWidth>0&&player.currentTime>0&&decoded>0:!stream.getVideoTracks().length;
     return {ready:playing&&track&&picture&&samples>0,playing,track,samples,decoded,picture,time:player.currentTime};
    };
    let state,baseline,deadline=Date.now()+13000;
    do{
     state=await p.evaluate(mediaState,kind==='video');
     if(state.ready){
      if(baseline!==undefined&&state.samples>baseline)break;
      baseline=state.samples;
     }
     await new Promise(resolve=>setTimeout(resolve,150));
    }while(Date.now()<deadline);
    console.log(kind,p===a?'caller':'recipient',state);
    assert.ok(state.ready&&state.samples>baseline,'remote player must run and keep receiving decoded media');
   }
   await end(a).click();
   await Promise.all([idle(a),idle(b),stopped(a),stopped(b)]);
   console.log('PASS',kind,'two-way playback and teardown in the same session');
  }
  await a.close();await b.close();
 }
 for(const reason of ['end','timeout','account']){
  const fixture={},page=await open(fixture,true,'hold');
  await connect(page).click();await page.waitForFunction(()=>!!window.allow);
  if(reason==='end')await end(page).click();
  if(reason==='timeout'){
   await page.clock.fastForward(31000);
   await page.getByText(/Время ожидания разрешения истекло/).waitFor();
  }
  if(reason==='account'){await page.evaluate(()=>window.mount('second'));await connect(page).waitFor()}
  else await idle(page);
  await page.evaluate(()=>window.allow());await stopped(page);
  assert.equal(fixture.ended,reason==='account'?undefined:true);
  assert.ok(!fixture.offer&&!fixture.answer);
  await page.close();
  console.log('PASS late permission after',reason);
 }
 const disconnected={},page=await open(disconnected,true,'wait');
 await connect(page).click();await page.getByText(/Ждём, пока собеседник/).waitFor();
 await page.clock.fastForward(61000);
 await page.getByText(/Собеседник не подключился/).waitFor();
 await idle(page);await stopped(page);await page.close();
 console.log('PASS no peer timeout');
 for(const [fixture,permission,problem] of [
  [{},'deny',/Доступ запрещён/],
  [{ice:{iceTransportPolicy:'relay',expiresAt:'bad',iceServers:[{urls:['turn:example.invalid:3478'],username:'x',credential:'y'}]}},'accept',/Сервер звонков недоступен/]
 ]){
  const page=await open(fixture,false,permission);
  await connect(page).click();await page.getByText(problem).waitFor();await idle(page);
  assert.equal(await page.evaluate(()=>window.captured.length),0);
  assert.doesNotMatch(await page.locator('body').innerText(),/secret error|NotAllowedError/);
  assert.ok(!fixture.offer&&!fixture.answer);
  await page.close();
  console.log('PASS',permission==='deny'?'permission denied':'invalid relay configuration');
 }
 assert.deepEqual(errors,[]);
}finally{await browser.close()}
