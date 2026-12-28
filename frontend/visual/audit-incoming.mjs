// Run from frontend with node visual/audit-incoming.mjs. Everything is served from memory.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {build} from 'vite';
import {chromium} from 'playwright';

const root=fileURLToPath(new URL('../',import.meta.url));
const entry=root+'ring-fixture.mjs';
const result=await build({root,configFile:false,logLevel:'error',build:{
 write:false,assetsInlineLimit:0,rollupOptions:{input:entry,output:{inlineDynamicImports:true}}
},plugins:[{
 name:'incoming-call-fixture',enforce:'pre',resolveId:id=>id===entry?id:undefined,
 transform:(code,id)=>id.endsWith('/packages/ui/src/styles.css')?code.split('\n').filter(line=>!line.includes('fonts.googleapis.com')).join('\n'):undefined,
 load:id=>id===entry?`
  import {createElement as h} from 'react';
  import {createRoot} from 'react-dom/client';
  import {MemoryRouter} from 'react-router-dom';
  import {NodeApi} from './packages/sdk/src/index.ts';
  import {CTX} from './packages/ui/src/app/context.tsx';
  import './packages/ui/src/styles.css';
  import './packages/ui/src/app/panel-surface.css';
  import './packages/ui/src/app/appearance.css';
  import {AuditCallNotice} from './packages/ui/src/app/AuditCallNotice.tsx';
  import {AuditCalls} from './packages/ui/src/pages/AuditCalls.tsx';
  const api=new NodeApi(location.origin,()=>'fixture'),app=createRoot(document.getElementById('root'));
  const detail=location.pathname==='/calls';
  const read=api.request.bind(api);
  window.profiles=0;
  api.request=async(path,options)=>{
   const response=await read(path,options);
   if(path.startsWith('/collective/players/')){
    window.profiles++;
    // Simulate a response that has left the network and arrives after a different caller.
    if(window.race&&window.profiles===1)await new Promise(done=>window.release=()=>{
     window.wasCanceled=options.signal.aborted;done();
    });
   }
   if(path==='/collective/contacts')window.contactsReady=true;
   return response;
  };
  app.render(h(CTX.Provider,{value:{api,preferenceScope:'fixture'}},
   h(MemoryRouter,{initialEntries:[location.pathname]},
    h(AuditCallNotice),detail?h(AuditCalls):null)));
 `:undefined,
}]});
const origin='https://audit-fixture.invalid';
const js=result.output.find(x=>x.type==='chunk').code;
const css=result.output.filter(x=>x.fileName.endsWith('.css')).map(x=>x.source).join('\n');
assert.ok(!css.includes('fonts.googleapis.com'));
// Ubuntu hosted runners restrict unprivileged user namespaces for the
// downloaded headless shell. Use the runner's installed Chrome with its
// packaged sandbox. Keep an explicit path available for local verification.
const systemChrome=process.platform==='linux'&&process.env.GITHUB_ACTIONS==='true'&&!process.env.CHROMIUM_PATH;
const browser=await chromium.launch({
 ...(systemChrome?{channel:'chrome'}:{executablePath:process.env.CHROMIUM_PATH}),
 chromiumSandbox:true,
 args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
const errors=[];
async function open(path,scenario){
 const page=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:320,height:680}});
 page.setDefaultTimeout(5000);
 page.on('pageerror',()=>errors.push('page error'));
 if(scenario==='race')await page.clock.install();
 await page.addInitScript(race=>{
  window.race=race;
  window.captureAttempts=0;
  Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia(){window.captureAttempts++;throw Error()},getDisplayMedia(){window.captureAttempts++;throw Error()}}});
  localStorage.setItem('mysticego.guest.presentation',JSON.stringify({language:'ru'}));
 },scenario==='race');
 const call={id:randomUUID(),incoming:true,peer:randomUUID(),phase:'ringing',kind:path==='/'?'audio':'video',expires:new Date(Date.now()+60000).toISOString()};
 const remote='https://outside.invalid/unused.webp';
 const person={id:call.peer,nickname:'Тест',displayName:'Лира',avatarUrl:scenario==='custom'?remote:'/assets/ether-portrait-v1-keeper.webp'};
 const contact={person,status:scenario==='pending'?'pending':'accepted'};
 const card={allowed:scenario!=='private',id:scenario==='mismatch'?randomUUID():call.peer,displayName:scenario==='long'?'Л'.repeat(60):'Лира',rank:scenario==='custom'?null:'SS'};
 const next={status:'accepted',person:{id:randomUUID(),nickname:'Второй'}};
 let contacts=0,players=0;
 await page.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url()),p=url.pathname;
  if(url.origin!==origin||request.method()!=='GET'){errors.push('unexpected network or mutation');return route.abort()}
  if(request.isNavigationRequest())return route.fulfill({contentType:'text/html',body:`<!doctype html><html lang="ru" data-theme="dark" data-interface="immersive"><meta charset="utf-8"><link rel="stylesheet" href="/fixture.css"><body class="mystic-workspace"><main class="content" id="root"></main><script type=module src="/fixture.js"></script>`});
  if(p==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:js});
  if(p==='/fixture.css')return route.fulfill({contentType:'text/css',body:css});
  const file=result.output.find(x=>'/'+x.fileName===p);
  if(file)return route.fulfill({contentType:'image/webp',body:Buffer.from(file.source)});
  const api=p.slice('/api/v1/collective/'.length);
  if(api==='calls'||api==='calls/notice')return route.fulfill({json:{enabled:true,call}});
  if(api==='contacts'){contacts++;return route.fulfill({json:scenario==='race'?[contact,next]:[contact]})}
  if(api==='players/'+next.person.id)return route.fulfill({json:{id:next.person.id,allowed:true,nickname:'Второй'}});
  if(api==='players/'+call.peer){players++;return route.fulfill({json:card})}
  errors.push('unknown request');
  return route.abort();
 });
 await page.goto(origin+path);
 const ring=page.locator('.audit-ringing');
 await ring.waitFor();
 if(scenario==='race'){
  await page.waitForFunction(()=>typeof window.release==='function');
  call.id=randomUUID();call.peer=next.person.id;
  await page.clock.fastForward(3100);
  await ring.getByText('Второй',{exact:true}).waitFor();
  await page.evaluate(()=>window.release());
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  assert.equal(await page.evaluate(()=>window.wasCanceled),true);
  assert.equal(await ring.locator('strong').innerText(),'Второй');
  assert.equal(await ring.locator('img,small').count(),0);
  assert.equal(await page.evaluate(()=>window.captureAttempts),0);
  await page.close();
  return;
 }
 const accepted=contact.status==='accepted';
 if(accepted&&scenario!=='private'&&scenario!=='mismatch')await ring.getByText(card.displayName,{exact:true}).waitFor();
 else{
  await page.waitForFunction(ok=>ok?window.profiles===1:window.contactsReady,accepted);
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  assert.equal(await ring.locator('strong').innerText(),'Контакт Audit');
 }
 assert.equal(contacts,1);
 assert.equal(players,accepted?1:0);
 assert.equal(await ring.locator('small').count(),['valid','long'].includes(scenario)?1:0);
 const photo=ring.locator('img');
 if(['valid','long'].includes(scenario)){
  await photo.waitFor();assert.ok(await photo.evaluate(async img=>{await img.decode();return img.naturalWidth>0}));
 }else assert.equal(await photo.count(),0);
 await ring.getByRole(path==='/'?'link':'button',{name:path==='/'?'Открыть вызов':'Принять',exact:true}).waitFor();
 await ring.getByRole('button',{name:'Отклонить',exact:true}).waitFor();
 for(const width of [320,390,720,1366]){
  await page.setViewportSize({width,height:760});
  const fits=await ring.evaluate(el=>[el,...el.querySelectorAll('a,button,strong')].every(node=>{
   const r=node.getBoundingClientRect();
   return r.x>=0&&r.right<=innerWidth+1&&node.scrollWidth<=node.clientWidth+1&&(!node.matches('a,button')||r.height>=44);
  }));
  assert.ok(fits,'card layout at '+width);
 }
 assert.equal(await page.evaluate(()=>window.captureAttempts),0);
 await page.close();
}
try{
 for(const path of ['/','/calls'])for(const scenario of ['valid','private','pending','mismatch','custom','long','race']){
  await open(path,scenario);
  console.log('PASS',path,scenario);
 }
 assert.deepEqual(errors,[]);
}finally{await browser.close()}
