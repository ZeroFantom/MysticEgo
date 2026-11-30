import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {readFile,mkdir,writeFile,realpath} from 'node:fs/promises';
import {resolve,dirname,basename,join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {firefox} from 'playwright';

const root=fileURLToPath(new URL('../../',import.meta.url));
const out=resolve(process.env.VISUAL_OUTPUT||join(root,'frontend/visual/artifacts/runtime'));
await mkdir(out,{recursive:true});
const roles={auth:15400,orchestra:15500,global:15100,local:15200,agent:15300,audit:15350};
const origin=role=>'http://127.0.0.1:'+roles[role];
const allowed=new Set(Object.keys(roles).map(origin));
const results=[];
let child,browser,exit,fixture;
let phase='startup';
const checked=async(label,fn)=>{
 phase=label;
 try{await fn();results.push({label,passed:true});console.log('PASS '+label)}
 catch{results.push({label,passed:false});throw Error('Acceptance failed: '+label)}
};
async function runLab(){
 const dll=join(root,'runtime/app/bin/MysticEgo.Installer.dll');
 child=spawn('dotnet',[dll,'--root',root,'--lab','--acceptance-lab','--parent-stdin','--no-lm','--no-browser'],{
  cwd:root,stdio:['pipe','pipe','pipe'],windowsHide:true
 });
 exit=new Promise(ok=>{child.once('exit',(code,signal)=>ok({code,signal}));child.once('error',()=>ok({code:-1}))});
 child.stderr.resume(); // Never copy raw service diagnostics or credentials into CI artifacts.
 child.stdin.on('error',()=>{});
 const lines=createInterface({input:child.stdout});
 let timer;
 const report=await Promise.race([
  new Promise(ok=>lines.on('line',line=>{
   const prefix='Отчёт запуска: ';
   if(line.startsWith(prefix))ok(line.slice(prefix.length).trim());
  })),
  exit.then(()=>{throw Error('Lab exited before startup report')}),
  new Promise((_,fail)=>{timer=setTimeout(()=>fail(Error('Lab startup timeout')),300000)})
 ]).finally(()=>clearTimeout(timer));
 const dir=await realpath(dirname(report));
 const temp=await realpath(tmpdir());
 assert.equal(dirname(dir),temp);assert.match(basename(dir),/^mysticego-r335-/);
 assert.equal(basename(report),'acceptance-report.json');
 assert.equal(await realpath(report),join(dir,'acceptance-report.json'));
 const data=JSON.parse(await readFile(report,'utf8'));
 assert.equal(data.mode,'local-six-role-startup');assert.equal(data.services.length,6);
 for(const [role] of Object.entries(roles)){
  const rows=data.services.filter(x=>x.role===role);
  assert.equal(rows.length,1);assert.equal(rows[0].url,origin(role));assert.equal(rows[0].health,'passed');
 }
 assert.equal(data.auditPortal,'html-served');
 fixture=dir;
 return (await readFile(join(dir,'owner-password.txt'),'utf8')).trim();
}
async function stopLab(){
 if(!child)return;
 if(child.exitCode!==null||child.signalCode!==null){await exit;return}
 child.stdin.end('stop\n');
 let timer;
 const done=await Promise.race([exit,new Promise(ok=>{timer=setTimeout(()=>ok(null),30000)})]).finally(()=>clearTimeout(timer));
 if(!done){child.kill();await exit;throw Error('Lab did not stop gracefully')}
 assert.equal(done.code,0,'Lab exit code');
}
function responseFor(response,path,method){
 const url=new URL(response.url());
 return allowed.has(url.origin)&&url.pathname===path&&response.request().method()===method;
}
async function verifyBrowser(role,base,password,width){
 const context=await browser.newContext({viewport:{width,height:900},locale:'ru-RU',serviceWorkers:'block',reducedMotion:'reduce'});
 try{
  // Restrict browser requests; never fulfill or mock API responses.
  await context.route('**/*',route=>allowed.has(new URL(route.request().url()).origin)?route.continue():route.abort());
  const page=await context.newPage();
  const errors=[];
  page.on('pageerror',()=>errors.push('page-error'));
  await page.goto(origin(role)+base+'/account-security',{waitUntil:'domcontentloaded',timeout:30000});
  await page.locator('#auth-login').waitFor({state:'visible',timeout:20000});
  await page.locator('#auth-login').fill('developer');
  await page.locator('#auth-password').fill(password);
  const login=page.waitForResponse(r=>responseFor(r,'/api/auth/login','POST'),{timeout:25000});
  const sessions=page.waitForResponse(r=>responseFor(r,'/api/auth/sessions','GET')&&r.ok(),{timeout:35000});
  // Attach handlers before clicking to avoid unhandled rejections if startup fails.
  const reads=Promise.all([login,sessions]);reads.catch(()=>{});
  await page.locator('.auth-submit').click();
  const [signedIn,current]=await reads;
  assert.equal(signedIn.ok(),true);
  const data=await current.json();
  assert.ok(Array.isArray(data)&&data.some(s=>s.current===true),'Real current session missing');
  await page.locator('.mystic-workspace').waitFor({state:'visible',timeout:20000});
  await page.locator('.account-security-page .account-session-card[data-current="true"]').waitFor({state:'visible',timeout:20000});
  // The HTTP lab must not expose the opt-in HTTPS identity panels.
  assert.equal(await page.getByText('Identity Center · Личность',{exact:true}).count(),0);
  assert.equal(await page.getByText('Identity Operations Center',{exact:true}).count(),0);
  const geometry=await page.evaluate(()=>({w:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
  assert.ok(geometry.scroll<=geometry.w+2,'Horizontal page overflow');
  assert.equal(errors.length,0,'Uncaught browser error');
  const label=role+(base?'-portal':'')+'-'+width;
  await page.screenshot({path:join(out,label+'.png'),animations:'disabled',timeout:10000});
  const account=page.locator('.account-trigger');
  await account.click();
  const logout=page.waitForResponse(r=>responseFor(r,'/api/auth/logout','POST'),{timeout:20000});
  logout.catch(()=>{});
  await page.locator('.account-popover button').filter({hasText:'Выйти'}).click();
  assert.ok((await logout).ok(),'Logout failed');
  await page.locator('#auth-login').waitFor({state:'visible',timeout:20000});
 }finally{await context.close()}
}
async function topology(password){
 const response=await fetch(origin('auth')+'/api/auth/login',{method:'POST',redirect:'error',
  headers:{'Content-Type':'application/json'},body:JSON.stringify({login:'developer',password}),signal:AbortSignal.timeout(10000)});
 assert.ok(response.ok);
 const token=(await response.json()).accessToken;
 assert.ok(typeof token==='string'&&token.length>0);
 const edges=[['orchestra','global'],['orchestra','audit'],['global','local'],['local','agent']];
 const deadline=Date.now()+90000;
 const found=new Set();
 while(Date.now()<deadline){
  for(const [parent,role] of edges){
   if(found.has(parent+'>'+role))continue;
   const reply=await fetch(origin(parent)+'/api/v1/nodes',{redirect:'error',headers:{Authorization:'Bearer '+token},
    signal:AbortSignal.timeout(8000)});
   assert.ok(reply.ok,'Node list rejected');
   const nodes=await reply.json();
   assert.ok(Array.isArray(nodes));
   if(nodes.some(n=>typeof n.kind==='string'&&n.kind.toLowerCase()===(role==='audit'?'auditorchestra':role)
    &&n.url===origin(role)))found.add(parent+'>'+role);
  }
  if(found.size===edges.length)break;
  await delay(2000);
 }
 assert.equal(found.size,edges.length,'Missing direct node announcements');
}
let failure=false;
try{
 let password;
 await checked('six-role-startup',async()=>{password=await runLab()});
 await checked('node-announcements',()=>topology(password));
 browser=await firefox.launch({headless:true});
 for(const [role,base] of [['orchestra',''],['orchestra','/audit-portal'],['global',''],['local',''],['agent',''],['audit','']])
  for(const width of [390,1440])await checked(role+(base?'-portal':'')+'-'+width,()=>verifyBrowser(role,base,password,width));
}catch{
 failure=true;
 if(!results.some(x=>x.label===phase&&!x.passed))results.push({label:phase,passed:false});
 console.error('FAIL '+phase);
}finally{
 await browser?.close().catch(()=>{failure=true});
 try{await stopLab();if(child)results.push({label:'owned-lab-stop',passed:true})}
 catch{failure=true;results.push({label:'owned-lab-stop',passed:false})}
 await writeFile(join(out,'runtime-results.json'),JSON.stringify({mode:'real-local-http',results,identityHttps:'not-run',physicalClients:'not-run',
  systemCommands:'not-run',model:'not-run'},null,2));
}
if(failure)process.exitCode=1;
