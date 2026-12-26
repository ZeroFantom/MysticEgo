// Run with node frontend/visual/session-restore.mjs after installing frontend and visual dependencies.
// Serve an in-memory Audit build over a synthetic HTTPS origin. No real account or traffic.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {build} from 'vite';
import {chromium} from 'playwright';
import {auditNotices} from './audit-notices.mjs';

const path=relative=>fileURLToPath(new URL('../'+relative,import.meta.url));
const {output}=await build({
 root:path('apps/audit'),publicDir:false,logLevel:'error',
 resolve:{alias:[
  {find:'@mysticego/ui/styles.css',replacement:path('packages/ui/src/styles.css')},
  {find:'@mysticego/ui',replacement:path('packages/ui/src/index.tsx')},
  {find:'@mysticego/sdk',replacement:path('packages/sdk/src/index.ts')}
 ]},
 build:{write:false,minify:false}
});
const files=new Map(output.map(asset=>['/'+asset.fileName,asset.code??asset.source]));
const origin='https://restore.invalid',key='mysticego.session.v1.audit.portal';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{
 await auditNotices(browser,files,origin,key);
 const context=await browser.newContext({viewport:{width:1366,height:820}});
 const requests=[],errors=[];
 let login='owner',status=200,modelReady=false;
 const token='x.'+Buffer.from(JSON.stringify({sub:'owner'})).toString('base64url')+'.fixture';
 await context.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url()),p=url.pathname;
  if(url.origin!==origin)return route.abort();
  if(p==='/lock')return route.fulfill({contentType:'text/html',body:'<p>Lock holder</p>'});
  if(req.isNavigationRequest())return route.fulfill({contentType:'text/html',body:files.get('/index.html')});
  if(p==='/mystic-config.js')return route.fulfill({contentType:'text/javascript',body:''});
  if(files.has(p))return route.fulfill({contentType:p.endsWith('.js')?'text/javascript':p.endsWith('.css')?'text/css':'application/octet-stream',body:files.get(p)});
  if(!p.startsWith('/api/'))return route.fulfill({status:404});
  requests.push(p);
  if(p==='/api/auth/browser/refresh')return route.fulfill({status,json:{accessToken:token,user:{login}}});
  if(p==='/api/auth/presentation')return route.fulfill({json:{language:'ru',font:'modern'}});
  if(p.endsWith('/assistant/workbench'))return route.fulfill({json:modelReady?{
   service:{ready:true,message:'Готов к диалогу'},model:'fixture',
   character:{name:'Эхо',tone:'friendly',detail:'balanced',initiative:2,interests:'',mood:'calm',music:'auto',voice:false,moveDesktop:false,version:'character-v2'}
  }:[]});
  if(p.endsWith('/collective/me'))return route.fulfill({json:{profile:{id:login,displayName:login},game:{nickname:login}}});
  if(p.endsWith('/browser/status')||p.endsWith('/collective/calls'))return route.fulfill({json:{enabled:false}});
  return route.fulfill({json:[]});
 });
 const holder=await context.newPage();
 await holder.goto(origin+'/lock');
 const hold=()=>holder.evaluate(()=>new Promise(resolve=>{
  void navigator.locks.request('mysticego-browser-auth',()=>new Promise(release=>{window.release=release;resolve()}));
 }));
 const release=()=>holder.evaluate(()=>window.release());
 const page=await context.newPage();
 page.setDefaultTimeout(15000);
 page.on('pageerror',error=>errors.push(error.message));
 await page.addInitScript(key=>{
  Object.defineProperty(navigator,'userAgentData',{value:{brands:[{brand:'Google Chrome'}]}});
  localStorage.setItem('mysticego.browser-consent.v1',JSON.stringify({version:1,desktopDiscovery:false,at:'fixture'}));
  // English guest, Russian account. An access token in storage must be ignored.
  if(!sessionStorage.getItem('seeded')){
   sessionStorage.setItem(key,JSON.stringify({url:location.origin,authUrl:location.origin,username:'owner',browserSession:true,token:'stale'}));
   sessionStorage.setItem('seeded','1');
  }
 },key);
 const go=pageName=>page.goto(origin+'/audit-portal/'+pageName);
 await go('creator-hub');
 await page.getByRole('heading',{name:'Кабинет автора',level:1}).waitFor();
 assert.equal(await page.locator('[data-interface-path="/creator-hub"]').getAttribute('aria-label'),'Кабинет автора');
 assert.match(await page.locator('.bell-button').getAttribute('aria-label'),/^Уведомления/);
 assert.equal(await page.evaluate(k=>sessionStorage.getItem(k+'.language'),key),'ru');
 assert.equal(requests.filter(p=>p.endsWith('/refresh')).length,1);
 await page.setViewportSize({width:390,height:844});
 const rail=page.locator('#workspace-navigation');
 assert.equal(await rail.evaluate(el=>getComputedStyle(el).visibility),'hidden');
 await page.locator('.mobile-toggle').click();
 await page.locator('.sidebar.open').waitFor();
 await page.keyboard.press('Escape');
 await rail.waitFor({state:'hidden'});

 await hold();
 const count=()=>requests.filter(p=>p.endsWith('/refresh')).length;
 const before=count();
 await go('assistant');
 await page.getByRole('heading',{name:'Восстановление входа'}).waitFor();
 await page.getByText('Повторим проверку автоматически.',{exact:false}).waitFor({timeout:30000});
 assert.equal(count(),before,'no unlocked refresh');
 await release();
 await page.locator('.mystic-workspace').waitFor().catch(async error=>{console.error({requests,errors});throw error});
 assert.equal(count(),before+1,'exactly one retry after release');

 // A 200 response with a malformed model status must leave the page usable.
 await page.locator('.assistant-workspace-status[data-ready="false"]').waitFor();
 const send=page.getByRole('button',{name:'Отправить ассистенту'});
 await page.locator('.assistant-main-chat textarea').fill('Проверка');
 assert.ok(await send.isDisabled());
 assert.deepEqual(errors,[]);
 modelReady=true;
 await go('assistant');
 await page.locator('.assistant-workspace-status[data-ready="true"]').waitFor();
 await page.locator('.assistant-main-chat textarea').fill('Проверка');
 assert.ok(await send.isEnabled());
 const refreshed=count();
 assert.equal(refreshed,before+2);
 await hold();
 await go('avatars');
 await page.getByRole('button',{name:'Войти заново'}).click();
 await page.locator('form.auth-form').waitFor();
 await release();
 await page.waitForFunction(k=>!sessionStorage.getItem(k)&&!sessionStorage.getItem(k+'.language'),key);
 assert.equal(count(),refreshed);
 assert.equal(requests.includes('/api/auth/browser/logout'),false,'never log out a shared unverified cookie');

 for(const code of [200,401,403]){
  login='another-user';status=code;
  await page.evaluate(k=>sessionStorage.setItem(k,JSON.stringify({url:location.origin,authUrl:location.origin,username:'owner',browserSession:true})),key);
  const profiles=requests.filter(p=>p==='/api/auth/presentation').length;
  await go('avatars');
  await page.locator('form.auth-form').waitFor();
  assert.equal(await page.evaluate(k=>sessionStorage.getItem(k),key),null);
  assert.equal(requests.filter(p=>p==='/api/auth/presentation').length,profiles,'no transfer to another account');
 }
 assert.deepEqual(errors,[]);
 console.log('Audit restore passed: language, navigation, lock timeout, retry, cancellation, account switch, 401 and 403');
}finally{await browser.close()}
