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
let phase='startup',checkpoint='begin';
const checked=async(label,fn)=>{
 phase=label;checkpoint='begin';
 try{await fn();results.push({label,passed:true});console.log('PASS '+label)}
 catch{results.push({label,passed:false,checkpoint});console.error('FAIL '+label+' at '+checkpoint);throw Error('Acceptance failed: '+label)}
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
  checkpoint='navigation';
  await page.goto(origin(role)+base+'/account-security',{waitUntil:'domcontentloaded',timeout:30000});
  checkpoint='privacy-consent';
  // A fresh browser must explicitly decline optional desktop discovery before interacting with login.
  await page.locator('dialog.browser-consent[open]').waitFor({state:'visible',timeout:15000});
  await page.locator('dialog.browser-consent[open] .actions button').first().click();
  await page.locator('dialog.browser-consent[open]').waitFor({state:'hidden',timeout:10000});
  // Release notes are optional and can appear immediately after consent or later.
  await page.addLocatorHandler(page.locator('dialog.release-highlights-panel[open]'),async dialog=>{
   await dialog.locator('.release-dismiss').click();
  });
  checkpoint='login-form';
  await page.locator('#auth-login').waitFor({state:'visible',timeout:20000});
  await page.locator('#auth-login').fill('developer');
  await page.locator('#auth-password').fill(password);
  const login=page.waitForResponse(r=>responseFor(r,'/api/auth/login','POST'),{timeout:25000});
  const sessions=page.waitForResponse(r=>responseFor(r,'/api/auth/sessions','GET')&&r.ok(),{timeout:35000});
  // Attach handlers before clicking to avoid unhandled rejections if startup fails.
  const reads=Promise.all([login,sessions]);reads.catch(()=>{});
  checkpoint='login-submit';
  await page.locator('.auth-submit').click();
  checkpoint='login-response';
  const signedIn=await login;
  assert.equal(signedIn.ok(),true);
  checkpoint='sessions-response';
  const current=await sessions;
  checkpoint='current-session';
  const data=await current.json();
  assert.ok(Array.isArray(data)&&data.some(s=>s.current===true),'Real current session missing');
  checkpoint='workspace-render';
  await page.locator('.mystic-workspace').waitFor({state:'visible',timeout:20000});
  await page.locator('.account-security-page .account-session-card[data-current="true"]').waitFor({state:'visible',timeout:20000});
  checkpoint='pilot-hidden';
  // The HTTP lab must not expose the opt-in HTTPS identity panels.
  assert.equal(await page.getByText('Identity Center · Личность',{exact:true}).count(),0);
  assert.equal(await page.getByText('Identity Operations Center',{exact:true}).count(),0);
  checkpoint='viewport';
  const geometry=await page.evaluate(()=>({w:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
  assert.ok(geometry.scroll<=geometry.w+2,'Horizontal page overflow');
  assert.equal(errors.length,0,'Uncaught browser error');
  const label=role+(base?'-portal':'')+'-'+width;
  checkpoint='screenshot';
  await page.screenshot({path:join(out,label+'.png'),animations:'disabled',timeout:10000,mask:[page.locator('input[type=password], .session-agent')]});
  checkpoint='logout-open-menu';
  const account=page.locator('.account-trigger');
  await account.click();
  const popover=page.locator('.account-popover[data-motion-open="true"]');
  await popover.waitFor({state:'visible',timeout:10000});
  // AccountMenu has exactly one button; use its semantic structure, not the current account language.
  const exitButton=popover.locator('button');
  assert.equal(await exitButton.count(),1);
  checkpoint='logout-click';
  const logout=page.waitForResponse(r=>responseFor(r,'/api/auth/logout','POST'),{timeout:20000});
  logout.catch(()=>{});
  await exitButton.click();
  checkpoint='logout-response';
  assert.ok((await logout).ok(),'Logout failed');
  checkpoint='logout-form';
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
// Deliberately only one fixed, documented read-only command on the owned synthetic Agent.
async function commandsAndMcp(password){
 checkpoint='owner-login';
 const login=await fetch(origin('auth')+'/api/auth/login',{method:'POST',redirect:'error',
  headers:{'Content-Type':'application/json'},body:JSON.stringify({login:'developer',password}),signal:AbortSignal.timeout(10000)});
 assert.ok(login.ok);
 const account=await login.json(),token=account.accessToken;
 assert.ok(typeof token==='string'&&token.length>0);
 const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
 async function get(role,path){
  const res=await fetch(origin(role)+path,{headers,redirect:'error',signal:AbortSignal.timeout(10000)});
  assert.ok(res.ok);return await res.json();
 }
 async function post(role,path,body,authenticated=true){
  return await fetch(origin(role)+path,{method:'POST',redirect:'error',headers:authenticated?headers:{'Content-Type':'application/json'},
   body:JSON.stringify(body),signal:AbortSignal.timeout(25000)});
 }
 try{
  checkpoint='owned-agent-id';
  const meta=await get('agent','/api/v1/meta');
  assert.equal(meta.kind.toLowerCase(),'agent');
  const target=meta.id;
  assert.match(target,/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i);
  const command={targetId:target,commandId:'system.info',rawArgs:'',timeoutSeconds:15,confirmedByHuman:false};
  for(const role of ['local','global']){
   checkpoint=role+'-agent-capability';
   const deadline=Date.now()+60000;
   let available=false;
   while(Date.now()<deadline){
    const agents=await get(role,'/api/v1/agents');
    if(agents.some(a=>a.clientId===target&&a.online===true)){
     const caps=await get(role,'/api/v1/agents/'+target+'/capabilities');
     if(caps.some(c=>c.id==='system.info')){available=true;break}
    }
    await delay(2000);
   }
   assert.ok(available,'Read-only command not registered on owned Agent');
   checkpoint=role+'-anonymous-denied';
   const denied=await post(role,'/api/v1/commands/dispatch',command,false);
   assert.ok([401,403].includes(denied.status));
   checkpoint=role+'-read-only-dispatch';
   const reply=await post(role,'/api/v1/commands/dispatch',command);
   assert.ok(reply.ok);
   const result=await reply.json();
   assert.equal(result.success,true);
   assert.ok(result.executionId);
   assert.ok(result.structuredOutput!=null||typeof result.output==='string'&&result.output.length>0);
   // No hardware inventory or raw output in the report.
  }
  checkpoint='mcp-anonymous-denied';
  const list={jsonrpc:'2.0',id:1,method:'tools/list',params:{}};
  const denied=await post('orchestra','/mcp',list,false);
  assert.ok([401,403].includes(denied.status));
  checkpoint='mcp-read-only-list';
  const listing=await post('orchestra','/mcp',list);
  assert.ok(listing.ok);
  const listed=await listing.json();
  assert.ok(Array.isArray(listed.result?.tools));
  assert.ok(listed.result.tools.some(t=>t.name==='node.status'&&t.annotations?.readOnlyHint===true));
  assert.ok(listed.result.tools.every(t=>['auth.credential_policy','node.status','system.info','system.health','system.drives','rgb.status','integrations.status'].includes(t.name)));
  checkpoint='mcp-node-status';
  const status=await post('orchestra','/mcp',{jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'node.status',arguments:{}}});
  assert.ok(status.ok);
  const rpc=await status.json();
  assert.equal(rpc.id,2);assert.ok(rpc.result&&!rpc.error&&rpc.result.isError!==true);
  assert.ok(Array.isArray(rpc.result.content)&&rpc.result.content.length>0);
  checkpoint='mcp-unknown-tool-denied';
  const invalid=await post('orchestra','/mcp',{jsonrpc:'2.0',id:3,method:'tools/call',params:{name:'acceptance.invalid-tool',arguments:{}}});
  assert.ok(invalid.ok);
  const rejected=await invalid.json();
  assert.ok(rejected.error||rejected.result?.isError===true);
 }finally{
  if(typeof account.refreshToken==='string')
   await fetch(origin('auth')+'/api/auth/logout',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({refreshToken:account.refreshToken}),signal:AbortSignal.timeout(10000)}).catch(()=>{});
 }
}

let failure=false;
try{
 let password;
 await checked('six-role-startup',async()=>{password=await runLab()});
 await checked('node-announcements',()=>topology(password));
 // Independent groups: a command failure must not hide a browser regression, or vice versa.
 try{await checked('read-only-commands-and-mcp',()=>commandsAndMcp(password))}catch{failure=true}
 browser=await firefox.launch({headless:true});
 for(const [role,base] of [['orchestra',''],['orchestra','/audit-portal'],['global',''],['local',''],['agent',''],['audit','']])
  for(const width of [390,1440]){
   try{await checked(role+(base?'-portal':'')+'-'+width,()=>verifyBrowser(role,base,password,width))}catch{failure=true}
  }
}catch{
 failure=true;
 if(!results.some(x=>x.label===phase&&!x.passed))results.push({label:phase,passed:false});
 console.error('FAIL '+phase);
}finally{
 await browser?.close().catch(()=>{failure=true});
 try{await stopLab();if(child)results.push({label:'owned-lab-stop',passed:true})}
 catch{failure=true;results.push({label:'owned-lab-stop',passed:false})}
 await writeFile(join(out,'runtime-results.json'),JSON.stringify({mode:'real-local-http',results,identityHttps:'not-run',physicalClients:'not-run',
  systemCommands:'fixed-read-only-system.info-only',model:'not-run'},null,2));
}
if(failure)process.exitCode=1;
