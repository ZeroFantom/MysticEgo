import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// The browser half of the Android integration. Only the native host is a
// recording stub; the real Audit application handles login, polling and UI.
export async function auditNotices(browser,files,origin,key){
 const context=await browser.newContext({userAgent:'Mozilla/5.0 (Linux; Android 14) Chrome/133.0 MysticEgoAndroid/1'});
 try{
  const owner=randomUUID(),first=randomUUID(),second=randomUUID(),foreign=randomUUID();
  const token='x.'+Buffer.from(JSON.stringify({sub:owner})).toString('base64url')+'.fixture';
  const notice=(senderId,recipient=owner)=>({id:randomUUID(),senderId,recipient,kind:'message',
   messageId:randomUUID(),read:false,at:new Date().toISOString(),text:'private fixture'});
  const feed=[notice(first)],errors=[];
  let polls=0,status=200;
  await context.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url()),p=url.pathname;
   if(url.origin!==origin)return route.abort();
   if(req.isNavigationRequest())return route.fulfill({contentType:'text/html',body:files.get('/index.html')});
   if(p==='/mystic-config.js')return route.fulfill({contentType:'text/javascript',body:''});
   if(files.has(p))return route.fulfill({contentType:p.endsWith('.js')?'text/javascript':p.endsWith('.css')?'text/css':'application/octet-stream',body:files.get(p)});
   if(!p.startsWith('/api/'))return route.fulfill({status:404});
   if(p==='/api/auth/browser/refresh')return route.fulfill({json:{accessToken:token,user:{login:'owner'}}});
   if(p==='/api/auth/presentation')return route.fulfill({json:{language:'ru',font:'modern'}});
   if(p.endsWith('/collective/me'))return route.fulfill({json:{profile:{id:owner,displayName:'owner'},game:{id:owner,nickname:'owner'}}});
   if(p.endsWith('/collective/notifications')){
    polls++;
    if(req.headers().authorization!=='Bearer '+token)errors.push('unexpected account');
    return route.fulfill({status,json:status===200?feed:{error:'fixture'}});
   }
   if(p.endsWith('/browser/status')||p.endsWith('/collective/calls'))return route.fulfill({json:{enabled:false}});
   return route.fulfill({json:[]});
  });
  const page=await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(key=>{
   window.forwarded=[];
   window.MysticEgoAuditNotices={postMessage:key=>window.forwarded.push(key)};
   localStorage.setItem('mysticego.browser-consent.v1',JSON.stringify({version:1,desktopDiscovery:false,at:'fixture'}));
   sessionStorage.setItem(key,JSON.stringify({url:location.origin,authUrl:location.origin,username:'owner',browserSession:true}));
   // Shorten the normal 10 s polling period, leaving requests and rendering asynchronous.
   const timeout=window.setTimeout.bind(window);
   window.setTimeout=(fn,ms,...args)=>timeout(fn,ms===10000?120:ms,...args);
   Object.defineProperty(document,'visibilityState',{get:()=>window.background?'hidden':'visible'});
  },key);
  await page.goto(origin+'/audit-portal/creator-hub');
  await page.locator('.bell-button').waitFor();
  async function twoPolls(){
   const before=polls;
   await Promise.all([0,1].map((_,i)=>page.waitForResponse(r=>r.url().endsWith('/collective/notifications')&&polls>=before+i+1)));
  }
  const deliveries=()=>page.evaluate(()=>window.forwarded.filter(key=>key!=='reset'));
  await twoPolls();
  feed.unshift(notice(first));
  await twoPolls();
  await page.evaluate(()=>window.background=true);
  feed.unshift(notice(second,foreign),{...notice(first),read:true},{...notice(first),senderId:null});
  await twoPolls();
  assert.deepEqual(await deliveries(),[],'baseline, visible, foreign, read and legacy events must stay silent');
  const incoming=notice(second);
  feed.unshift(incoming);
  await page.waitForFunction(()=>window.forwarded.some(key=>key.startsWith('message:')));
  feed.unshift({...incoming,id:randomUUID()});
  await twoPolls();
  assert.deepEqual(await deliveries(),['message:'+incoming.messageId],'send a single opaque message key');
  const resets=await page.evaluate(()=>window.forwarded.filter(key=>key==='reset').length);
  status=401;
  await page.waitForFunction(before=>window.forwarded.filter(key=>key==='reset').length>before,resets);
  assert.deepEqual(await deliveries(),['message:'+incoming.messageId]);
  assert.deepEqual(errors,[]);
  console.log('Audit Android bridge passed: hidden portal, second contact, single opaque key, reset after 401');
 }finally{await context.close()}
}
