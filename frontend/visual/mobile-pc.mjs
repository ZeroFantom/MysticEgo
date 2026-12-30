// Exercise the real panel in memory. All requests are intercepted, including the initial navigation.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {build} from 'vite';
import {chromium} from 'playwright';

const root=fileURLToPath(new URL('../',import.meta.url));
const input=root+'mobile-pc-fixture.tsx';
const bundle=await build({root,configFile:false,logLevel:'error',esbuild:{jsx:'automatic'},
 plugins:[{name:'fixture',resolveId:id=>id===input?id:null,load:id=>id===input?`
  import {createRoot} from 'react-dom/client';
  import {CTX} from './packages/ui/src/app/context';
  import {MobilePcPanel} from './packages/ui/src/app/MobilePcPanel';
  const root=createRoot(document.body);
  window.login=token=>root.render(<CTX.Provider value={{session:{url:location.origin,token},preferenceScope:'fixture'}}><MobilePcPanel/></CTX.Provider>);
  window.login('first');
 `:null}],
 build:{write:false,rollupOptions:{input,output:{format:'iife'}}}});
const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
try{
 const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.setDefaultTimeout(5000);
 await page.route('**/*',route=>route.request().isNavigationRequest()
  ?route.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'}):route.abort());
 await page.goto('https://orchestra.isdarkline.ru');
 await page.evaluate(()=>{
  // Deliberately ignore cancellation to simulate replies arriving after a switch.
  window.requests=[];
  window.fetch=(url,options)=>new Promise(resolve=>{
   const {id,params}=JSON.parse(options.body);
   window.requests.push({url,params,reply:(value,status)=>resolve(Response.json({jsonrpc:'2.0',id,
    result:{isError:false,content:[{type:'text',text:JSON.stringify(value)}]}},{status}))});
  });
 });
 await page.addScriptTag({content:bundle.output[0].code});
 const list=page.getByRole('button',{name:'Получить список разрешённых ПК'});
 const pc=page.getByLabel('Компьютер'),action=page.getByLabel('Диагностика');
 const diagnose=page.getByText('Запросить диагностику'),propose=page.getByText('Предложить запуск на ПК');
 const status=page.getByText('Обновить статус запуска'),alias=page.locator('input');
 const none=async(...locators)=>{for(const element of locators)assert.equal(await element.count(),0)};
 let index=0;
 async function call(button,name,args={}){
  await button.click();
  const i=index++;
  assert.deepEqual(await page.evaluate(i=>{
   const {url,params}=window.requests[i];return {url,params};
  },i),{url:'/api/v1/mobile-pc/mcp',params:{name,arguments:args}});
  return (value,status=200)=>page.evaluate(async({i,value,status})=>{
   window.requests[i].reply(value,status);
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  },{i,value,status});
 }
 const rows=[
  {id:'old',online:true},
  {id:'unknown',online:true,actions:['shell','__proto__',null],canPropose:'true',canReadStatus:1},
  {id:'off',online:false,actions:['system.health'],canPropose:true},
  {id:'a',online:true,actions:['shell','integrations.status','integrations.status'],canPropose:true,canReadStatus:true},
  {id:'b',online:true,actions:['system.health'],canPropose:false,canReadStatus:true},
  {id:'c',online:true,actions:[],canPropose:true,canReadStatus:false}
 ];
 await (await call(list,'pc.list'))(rows);
 await none(action,diagnose,alias,propose,status);
 assert.equal(await pc.locator('[value="off"]').evaluate(option=>option.disabled),true);
 for(const id of ['old','unknown']){
  await pc.selectOption(id);
  await none(action,diagnose,alias,propose,status);
 }
 await pc.selectOption('a');
 assert.deepEqual(await action.locator('option').allTextContents(),['Состояние интеграций ПК']);
 await alias.fill('editor');
 const receipt={targetId:'a',id:'request-1',alias:'editor',state:'pending'};
 await (await call(propose,'pc.launch.propose',{targetId:'a',alias:'editor'}))(receipt);
 const lateStatus=await call(status,'pc.launch.status',{targetId:'a',requestId:'request-1'});
 await pc.selectOption('b');
 assert.deepEqual(await action.locator('option').allTextContents(),['Состояние агента ПК']);
 const health={targetId:'b',action:'system.health'};
 const healthReply=await call(diagnose,'pc.diagnose',health);
 await lateStatus({...receipt,state:'declined'});
 assert.equal(await diagnose.isDisabled(),true);
 await none(alias,propose,status,page.getByText(/Статус предложения/));
 await healthReply({...health,executionId:'health-1',data:{uptimeMs:42}});
 await page.getByText(/health-1/).waitFor();
 await pc.selectOption('c');
 await none(action,diagnose,page.getByText(/health-1/));
 assert.equal(await alias.inputValue(),'');
 await alias.fill('editor');
 await (await call(propose,'pc.launch.propose',{targetId:'c',alias:'editor'}))({...receipt,targetId:'c'});
 await page.getByText(/Ожидает локального подтверждения/).waitFor();
 await none(status);
 await pc.selectOption('b');
 const lateResult=await call(diagnose,'pc.diagnose',health);
 const refresh=await call(list,'pc.list');
 await none(pc,diagnose,alias);
 await refresh(null,403);
 await lateResult({...health,executionId:'obsolete',data:{uptimeMs:42}});
 await none(pc,diagnose,propose,status,page.getByText(/obsolete/));
 await page.getByText('Доступ к диагностике не настроен для этого аккаунта.').waitFor();
 await (await call(list,'pc.list'))(rows);
 await pc.selectOption('b');
 await (await call(diagnose,'pc.diagnose',health))({...health,targetId:'a',executionId:'wrong',data:{uptimeMs:42}});
 await none(pc,diagnose,page.getByText(/wrong/));
 await (await call(list,'pc.list'))(rows);
 await pc.selectOption('a');
 await alias.fill('editor');
 await (await call(propose,'pc.launch.propose',{targetId:'a',alias:'editor'}))(receipt);
 await (await call(status,'pc.launch.status',{targetId:'a',requestId:'request-1'}))({...receipt,id:'other',state:'launch-requested'});
 await none(pc,propose,status,page.getByText(/Статус предложения/));
 const lateList=await call(list,'pc.list');
 await page.evaluate(()=>window.login('second'));
 await lateList(rows);
 await none(pc,diagnose,propose);
 assert.deepEqual(errors,[]);
 console.log('PASS mobile PC capabilities, proposal scope, delayed responses, list errors and session changes');
}finally{await browser.close()}
