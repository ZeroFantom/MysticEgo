// Built Audit UI, synthetic account and an in-memory camera. Never request a real device.
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium,devices} from 'playwright';

const root=process.env.MOBILE_AUDIT_DIST||fileURLToPath(new URL('../apps/audit/dist/',import.meta.url));
const origin='https://mobile.test';
const token='fixture.'+Buffer.from(JSON.stringify({sub:'tester'})).toString('base64url')+'.fixture';
const errors=[];
const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
 args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const device=devices['Pixel 7'];
const page=await browser.newPage({...device,userAgent:device.userAgent+' MysticEgoAndroid/1 MysticChibi/1',viewport:{width:390,height:844},deviceScaleFactor:1,locale:'ru-RU',reducedMotion:'reduce'});
page.setDefaultTimeout(25000);
async function shot(name){
 if(!process.env.MOBILE_SHOTS)return;
 await mkdir(process.env.MOBILE_SHOTS,{recursive:true});
 await page.screenshot({path:resolve(process.env.MOBILE_SHOTS,'mobile-'+name+'.png'),animations:'disabled'});
}
try{
 page.on('pageerror',e=>errors.push(e.message));
 await page.addLocatorHandler(page.getByRole('dialog',{name:'Что нового'}),async dialog=>{
  await dialog.getByRole('button',{name:'Ознакомился'}).click();
 });
 await page.addInitScript(()=>{
  localStorage.setItem('mysticego.guest.presentation',JSON.stringify({language:'ru',font:'modern'}));
  localStorage.setItem('mysticego.browser-consent.v1',JSON.stringify({version:1,desktopDiscovery:false,at:new Date().toISOString()}));
  // The actual APK owns permission and rendering. Emulate only its private port.
  window.overlayEvents=[];
  window.offerChibi=skin=>{
   const channel=new MessageChannel();
   window.androidPort=channel.port1;
   channel.port1.onmessage=({data})=>{
    window.overlayEvents.push(data);
    if(data==='ready')channel.port1.postMessage('enabled');
   };
   window.dispatchEvent(new MessageEvent('message',{data:'mysticego-chibi-v1:'+skin,ports:[channel.port2]}));
  };
  document.addEventListener('click',e=>{
   const link=e.target.closest('a[href^="mysticego://chibi/"]');
   if(!link)return;
   e.preventDefault();
   const skin=link.getAttribute('href').split('/').pop();
   setTimeout(()=>window.offerChibi(skin),0);
  });
  window.calls=[];
  window.tracks=[];
  Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async options=>{
   window.calls.push(options);
   if(window.blocked)throw Error('Permission denied');
   const canvas=document.createElement('canvas');
   canvas.width=360;canvas.height=640;
   const ctx=canvas.getContext('2d');
   ctx.fillStyle='#61848b';ctx.fillRect(0,0,360,450);
   ctx.fillStyle='#b89a84';ctx.fillRect(0,450,360,190);
   ctx.fillStyle='#efebc2';ctx.fillRect(20,25,136,208);
   ctx.fillStyle='#273247';ctx.font='16px sans-serif';ctx.fillText('Тест камеры',38,128);
   const stream=canvas.captureStream(5);
   window.tracks.push(...stream.getTracks());
   if(window.hold)await new Promise(ok=>window.releaseCamera=ok);
   return stream;
  }});
 });
 await page.route('**/*',async route=>{
  const url=new URL(route.request().url()),path=url.pathname;
  if(url.origin!==origin)return route.abort();
  if(path==='/mystic-config.js')return route.fulfill({contentType:'text/javascript',
    body:'window.__MYSTIC_CONFIG__='+JSON.stringify({apiUrl:origin,authUrl:origin})});
  if(path.startsWith('/api/')){
   const session={accessToken:token,refreshToken:'fixture-only',user:{login:'tester'},expiresAt:new Date(Date.now()+3600000).toISOString()};
   const routes={
    '/api/auth/login':session,'/api/auth/browser/login':session,'/api/auth/presentation':{language:'ru',font:'modern'},
    '/api/auth/sessions/current':{active:true},'/api/v1/public/runtime':{nodeId:'test',authUrl:origin},
    '/api/v1/collective/me':{profile:{id:'tester',displayName:'Тест'},game:{nickname:'Тест'}},
    '/api/v1/collective/notifications':[],'/api/v1/avatars/account/profile':{assets:[]},
    '/api/v1/assistant/workbench':{service:{ready:true,message:'Готов'},model:'fixture',
     character:{name:'Мика',initiative:1,voice:false,moveDesktop:false,tone:'',detail:'',interests:'',music:'',mood:'neutral',version:'1'}},
    '/api/v1/assistant/workbench/history':[],
    '/api/v1/assistant/workbench/chat':{received:{id:'1',role:'assistant',text:'Отлично получилось, спасибо, подруга.',avatar:{motion:'dance',mood:'happy'}}},
   };
   return route.fulfill({status:path in routes?200:404,json:routes[path]??{}});
  }
  const file=resolve(root,path.startsWith('/audit-portal/assistant')?'index.html':'.'+path);
  if(!file.startsWith(resolve(root)+sep))return route.abort();
  return route.fulfill({path:file}).catch(()=>route.abort());
 });
 await page.goto(origin+'/audit-portal/assistant');
 await page.locator('#auth-login').fill('tester');
 await page.locator('#auth-password').fill('fixture-password');
 await page.locator('.auth-submit').click();
 const button=name=>page.getByRole('button',{name,exact:true});
 const openAvatar=page.locator('.assistant-main-chat .scene-switch');
 await openAvatar.waitFor();
 assert.equal(await openAvatar.getAttribute('aria-pressed'),'false');
 assert.equal(await page.locator('.assistant-main-chat .mystic-avatar-stage canvas').count(),0);
 await openAvatar.click();
 await page.locator('.assistant-main-chat [data-phase=ready]').waitFor();
 assert.equal(await page.locator('.mystic-avatar-stage canvas').count(),1);
 await page.locator('.assistant-main-chat textarea').fill('Привет!');
 await page.locator('.assistant-main-chat button[aria-label="Отправить ассистенту"]').click();
 await page.locator('.assistant-main-chat [data-motion="dance"][data-mood="happy"]').waitFor();
 await page.locator('.assistant-main-chat button[aria-label="Остановить реакцию"]').click();
 assert.equal(await page.evaluate(()=>window.calls.length),0);
 await button('AR').click();
 await page.locator('.mobile-chibi-options button').first().click();
 const chibi=page.locator('.mobile-chibi');
 await chibi.waitFor();
 for(const width of [320,390,680,390]){
  await page.setViewportSize({width,height:844});
  const rect=await chibi.boundingBox();
  assert(rect&&rect.x>=0&&rect.x+rect.width<=width&&rect.y+rect.height<750);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 }
 await page.locator('.mobile-scene').evaluate(node=>node.scrollIntoView({block:'center'}));
 await shot('chibi');
 const dock=await chibi.boundingBox();
 await page.mouse.move(dock.x+dock.width/2,dock.y+dock.height/2);
 await page.mouse.down();
 await page.mouse.move(2,2,{steps:4});
 await page.mouse.up();
 const moved=await chibi.boundingBox();
 assert(moved.x>=0&&moved.x<dock.x&&moved.y>=0&&moved.y<dock.y);
 assert.equal(await page.locator('.mobile-chibi-menu').count(),0);
 const offer=page.getByRole('link',{name:'Поверх других приложений'});
 const disable=button('Выключить поверх приложений');
 const enable=async()=>{
  await offer.click();
  await disable.waitFor();
 };
 assert.equal(await offer.getAttribute('href'),'mysticego://chibi/mica');
 await page.evaluate(()=>window.offerChibi('mica'));
 await enable();
 assert.deepEqual(await page.evaluate(()=>window.overlayEvents),['ready']);
 await page.evaluate(()=>window.androidPort.postMessage('closed'));
 await offer.waitFor();
 await enable();
 await disable.click();
 await offer.waitFor();
 await enable();
 await page.locator('.mobile-chibi-options button').nth(1).click();
 await offer.waitFor();
 assert.equal(await offer.getAttribute('href'),'mysticego://chibi/ember');
 await enable();
 await button('Примерить без камеры').click();
 await page.waitForFunction(()=>window.overlayEvents.at(-1)==='stop');
 await page.locator('.mobile-ar [data-phase=ready]').waitFor();
 await chibi.waitFor({state:'hidden'});
 await button('Чат в AR').click();
 assert.equal(await page.locator('.mystic-avatar-stage canvas').count(),1);
 assert.equal(await page.locator('.mobile-ar canvas').count(),1);
 await page.locator('.mobile-scene textarea').fill('Привет!');
 await page.locator('.mobile-scene button[aria-label="Отправить ассистенту"]').click();
 await page.locator('.mobile-ar [data-motion="dance"][data-mood="happy"]').waitFor();
 await page.locator('.mobile-scene button[aria-label="Остановить реакцию"]').click();
 await page.locator('.mobile-ar [data-motion="idle"][data-mood="neutral"][data-viseme=""]').waitFor();
 const hero=await page.locator('.mobile-ar canvas').boundingBox();
 await page.touchscreen.tap(hero.x+hero.width*.5,hero.y+hero.height*.37);
 await page.locator('.mobile-ar [data-motion="wave"][data-mood="happy"]').waitFor();
 await shot('reaction');
 await button('Чат в AR').click();
 await button('Танец').click();
 assert.equal(await page.evaluate(()=>window.calls.length),0);
 await button('Вернуться').click();
 await page.evaluate(()=>window.blocked=true);
 await button('Открыть камеру').click();
 await page.locator('.mobile-scene [role=alert]').waitFor();
 await page.evaluate(()=>window.blocked=false);
 await button('Открыть камеру').click();
 await page.locator('[data-scene=camera] [data-phase=ready]').waitFor();
 const scene=page.locator('.mobile-ar');
 await scene.click({position:{x:12,y:12}});
 const frame=await scene.boundingBox(),model=await page.locator('.mobile-ar-avatar').boundingBox();
 assert(frame&&model&&model.x>=frame.x-.1&&model.y>=frame.y-.1);
 await button('В центр').click();
 await page.locator('.mobile-scene').evaluate(node=>node.scrollIntoView({block:'center'}));
 await shot('camera');
 await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
 await chibi.waitFor();
 assert(await page.evaluate(()=>window.tracks[0].readyState==='ended'));
 await page.evaluate(()=>window.hold=true);
 await button('Открыть камеру').click();
 await page.waitForFunction(()=>window.releaseCamera!==undefined);
 await button('Закрыть камеру').click();
 await page.evaluate(()=>window.releaseCamera());
 await page.waitForFunction(()=>window.tracks.every(t=>t.readyState==='ended'));
 assert(await page.evaluate(()=>window.calls.every(call=>call.audio===false)));
 await chibi.click();
 await page.locator('.mobile-chibi-menu a').first().click();
 await page.locator('.assistant-main-chat textarea').first().focus();
 await chibi.waitFor({state:'hidden'});
 await page.evaluate(()=>document.activeElement.blur());
 await chibi.click();
 await page.locator('.mobile-chibi-menu button').click();
 await chibi.waitFor({state:'hidden'});
 await button('AR').click();
 await page.locator('.mobile-chibi-options button').first().click();
 await enable();
 await page.locator('.account-trigger').click();
 await page.locator('.account-popover button').filter({hasText:'Выйти'}).click();
 await page.locator('#auth-login').waitFor();
 await page.waitForFunction(()=>window.overlayEvents.at(-1)==='stop');
 assert.deepEqual(errors,[]);
 console.log('PASS single VRM in chat and AR, touch greeting, reply cancellation, mobile chibi, Android port consent, disable, logout, responsive layout, focus, camera denial, VRM preview, page hide and late stream cleanup');
}catch(error){
 await shot('failed');console.error(errors);
 throw error;
}finally{await browser.close()}
