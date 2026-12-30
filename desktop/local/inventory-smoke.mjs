// Use the actual loopback service and UI, with a disposable HTTPS Global fixture on loopback.
import {strict as assert} from 'node:assert';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:https';
import {setDefaultCACertificates} from 'node:tls';
import {json} from '../control/center.mjs';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {serveAdmin} from './admin-web.mjs';
import {signIn,readInventory,sitesPath,fetchProfile} from './site-inventory.mjs';
const {chromium}=createRequire(new URL('../../frontend/visual/package.json',import.meta.url))('playwright');
const globalId=randomUUID(),siteId=randomUUID();
const site={id:siteId,enabled:true,name:'Северный зал',publicUrl:'https://club.example.test',mode:'native'};
const stations=['current','issue','stale','missing','disabled','current'].map((reportState,i)=>({
  id:randomUUID(),name:i===5?'PC10':'PC'+(i+1),reportState,enabled:reportState!=='disabled',
  lastReportAt:i===3||i===4?null:new Date(Date.now()-(i===2?600000:6000)).toISOString(),
  inventory:{platform:i?'windows':'linux',architecture:'x64',logicalProcessors:16,serviceVersion:'0.8.0',hostname:'private-host'}
}));
let serial=0,session,grant,profile,fail=false;
const context=()=>({session,siteId:session?profile?.credentials[0].identityId??null:null});
const home=await mkdtemp(join(tmpdir(),'mystic-club-ui-'));
const key=join(home,'key.pem'),cert=join(home,'cert.pem');
execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=127.0.0.1',
  '-addext','subjectAltName=IP:127.0.0.1','-keyout',key,'-out',cert],{stdio:'ignore'});
const certificate=await readFile(cert,'utf8');
setDefaultCACertificates([certificate]);
const gateway=createServer({key:await readFile(key),cert:certificate},async(req,res)=>{
  const ok=body=>res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(body));
  if(req.url==='/api/auth/login'&&req.method==='POST'){
    let body='';
    for await(const chunk of req)body+=chunk;
    assert.deepEqual(JSON.parse(body),{login:'test-owner',password:'fixture'});
    return ok({accessToken:'fixture-credential',expiresAt:new Date(Date.now()+60_000).toISOString()});
  }
  assert.equal(req.method,'GET');
  if(req.url==='/api/v1/public/runtime')return ok({nodeId:globalId});
  assert.equal(req.headers.authorization,'Bearer fixture-credential');
  if(req.url===sitesPath)return ok({globalId,canManageSites:true,sites:[site]});
  if(req.url==='/api/v1/managed/nodes/'+siteId+'/profile')
    return ok({name:site.name,credentials:[{kind:'local',identityId:siteId,secret:'private-profile'}],
      endpoints:{globalUrl:base,globalId,parentId:globalId,publicUrl:site.publicUrl,mode:'native'}});
  assert.equal(req.url,sitesPath+'/'+siteId+'/stations');
  if(fail)return res.writeHead(403).end('private diagnostic');
  return ok({siteId,stations});
});
await new Promise((resolve,reject)=>gateway.once('error',reject).listen(0,'127.0.0.1',resolve));
gateway.unref();
const base='https://127.0.0.1:'+gateway.address().port;
const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
const actions=new Map([
  ['connect',async input=>{
    session={...await signIn(input.global,input,json),serial:++serial};
    return {serial,sites:session.sites};
  }],
  ['provision',async input=>{
    assert.equal(input.serial,session.serial);
    profile=await fetchProfile(session,input.id,json);
  }],
  ['inventory',input=>readInventory(input,context,json)],
  ['status',()=>({global:base,logs:[],serial:session?.serial??null,siteId:context().siteId,
    online:!!profile,running:!!profile,name:profile?.name,address:profile?.endpoints.publicUrl})],
  ['update-status',()=>({phase:'unsupported'})]
]);
const admin=await serveAdmin({home,actions,onSessionEnd:()=>{session=null},openPath:async file=>{
  grant=(await readFile(file,'utf8')).match(/#([a-f0-9]{64})/)[1];
  return '';
}});
try{
  await admin.open();
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(7000);
  await page.goto(admin.origin+'/local/#'+grant);
  await page.fill('[name=login]','test-owner');
  await page.fill('[name=password]','fixture');
  await page.click('#connect button:first-of-type');
  await page.selectOption('[name=site]',siteId);
  await page.click('#provision button');
  const load=page.locator('#inventory-refresh'),list=page.locator('#inventory-list');
  await load.click();
  await list.locator('li:nth-child(6)').waitFor();
  assert.equal(await page.inputValue('[name=password]'),'');
  assert.equal(page.url(),admin.origin+'/local/');
  assert.doesNotMatch(await page.content(),/private-host|fixture-credential|private-profile/);
  assert.match(await list.innerText(),/Agent 0\.8\.0/);
  assert.equal(await list.locator('li').filter({hasText:'Agent 0.8.0'}).count(),3);
  for(const width of [320,375,720,1100,1920]){
    await page.setViewportSize({width,height:850});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Horizontal overflow at '+width);
    if(process.env.LOCAL_SHOTS)await page.screenshot({path:join(process.env.LOCAL_SHOTS,'local-fleet-'+width+'.png'),fullPage:true,animations:'disabled'});
  }
  await page.fill('#inventory-search','pc1');
  assert.equal(await list.locator('li').count(),1);
  assert.equal(await list.locator('li strong').innerText(),'PC1');
  stations.shift();
  await load.click();
  await page.waitForFunction(()=>!document.querySelector('#inventory-list li'));
  await page.fill('#inventory-search','');
  await page.click('[data-filter=stale]');
  assert.equal(await list.locator('li strong').innerText(),'PC3');
  fail=true;
  await load.click();
  await page.waitForFunction(()=>document.querySelector('#inventory-status').textContent.includes('Global отклонил'));
  assert.equal(await list.locator('li').count(),0);
  assert.doesNotMatch(await page.content(),/private diagnostic/);
  fail=false;
  await load.click();
  await list.locator('li:nth-child(5)').waitFor();
  session=null;
  await page.waitForFunction(()=>document.querySelector('#inventory-refresh').disabled);
  assert.equal(await list.locator('li').count(),0);
  assert.equal(await page.locator('[name=site] option').count(),0);
  await page.click('#logout');
  await page.waitForSelector('#local-workspace',{state:'detached'});
  assert.deepEqual(errors,[]);
  console.log('PASS Local web inventory: five widths, TLS sign-in and site profile, exact search, rejection, expiry and logout.');
}finally{
  gateway.close();
  await browser.close();
  await admin.close();
  await rm(home,{recursive:true,force:true});
}
