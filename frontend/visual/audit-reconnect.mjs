// Run via ops/server-preview/smoke.py --browser. Synthetic credentials only.
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash,X509Certificate} from 'node:crypto';
import {createServer} from 'node:https';
import {request} from 'node:http';
import {chromium,devices} from 'playwright';

const {account,messages,notices}=JSON.parse(readFileSync(0,'utf8'));
const scratch=mkdtempSync(join(tmpdir(),'audit-mobile-'));
const origin='https://preview.invalid';
const refresh='/api/auth/browser/refresh';
const history='/api/v1/assistant/workbench/history';
const login='/api/auth/browser/login';
let browser, proxy;
try {
  // Terminate HTTPS on loopback without adding a CA to the operating system.
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1',
    '-subj','/CN=preview.invalid','-addext','subjectAltName=DNS:preview.invalid',
    '-keyout','key.pem','-out','cert.pem'],{cwd:scratch,stdio:'ignore'});
  const cert=readFileSync(join(scratch,'cert.pem'));
  const spki=new X509Certificate(cert).publicKey.export({format:'der',type:'spki'});
  const pin=createHash('sha256').update(spki).digest('base64');
  proxy=createServer({cert,key:readFileSync(join(scratch,'key.pem'))},(req,res)=>{
    if(req.headers.host!=='preview.invalid'){res.writeHead(400).end();return}
    const upstream=request({agent:false,hostname:'127.0.0.1',port:5500,method:req.method,
      path:req.url,headers:req.headers},out=>{
      res.writeHead(out.statusCode,out.headers);
      out.pipe(res);
    });
    upstream.on('error',()=>res.destroy());
    res.once('close',()=>upstream.destroy());
    req.pipe(upstream);
  });
  await new Promise((ok,fail)=>proxy.once('error',fail).listen(0,'127.0.0.1',ok));
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:[
    '--no-proxy-server','--ignore-certificate-errors-spki-list='+pin,
    '--host-resolver-rules=MAP preview.invalid:443 127.0.0.1:'+proxy.address().port+', MAP * ~NOTFOUND'
  ]});
  const mobile=devices['Pixel 7'];
  const context=await browser.newContext({...mobile,userAgent:mobile.userAgent+' MysticEgoAndroid/1',locale:'ru-RU',serviceWorkers:'block'});
  const page=await context.newPage();
  page.setDefaultTimeout(15000);
  const scriptErrors=[];
  // Network errors are expected during the disconnect. Never log page content or tokens.
  page.on('pageerror',error=>scriptErrors.push(error.name));
  page.on('console',message=>{
    if(message.type()==='error' && /AbortSignal|TypeError|ReferenceError|Unhandled/.test(message.text())){
      scriptErrors.push('JavaScript console error');
    }
  });
  await page.addInitScript(()=>{
    window.noticeKeys=[];
    window.MysticEgoAuditNotices={postMessage:key=>{if(key!=='reset')window.noticeKeys.push(key)}};
  });
  page.on('response',response=>{
    const route=new URL(response.url()).pathname;
    if(response.status()>=400&&['/api/v1/collective/me','/api/v1/collective/notifications'].includes(route))
      console.log('Audit portal HTTP',route,response.status());
  });
  let interrupted=0, disconnect=false;
  await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    if(disconnect && url.pathname===refresh){
      interrupted++;
      disconnect=false;
      return route.abort('internetdisconnected');
    }
    return route.continue();
  });
  const result=path=>page.waitForResponse(r=>r.url()===origin+path);
  const transcript=page.locator('.assistant-thread .assistant-message p');
  async function checkMessages(expected){
    await transcript.nth(expected.length-1).waitFor();
    assert.deepEqual(await transcript.allTextContents(),expected);
  }
  await Promise.all([result('/api/auth/browser/status'),page.goto(origin+'/audit-portal/assistant')]);
  const dismiss=page.locator('dialog.release-highlights-panel[open] .release-dismiss');
  if(await dismiss.isVisible())await dismiss.click();
  await page.locator('#auth-login').fill(account.login);
  await page.locator('#auth-password').fill(account.password);
  const [signedIn,firstHistory]=await Promise.all([result(login),result(history),page.locator('.auth-submit').click()]);
  assert.equal(signedIn.status(),200);
  assert.equal(firstHistory.status(),200);
  assert.ok(!('refreshToken' in await signedIn.json()));
  const cookie=async()=> (await context.cookies(origin)).find(c=>c.name==='__Host-MysticEgoRefresh');
  const before=await cookie();
  assert.ok(before?.secure && before.httpOnly && before.sameSite==='Strict');
  await checkMessages(messages.slice(0,2));
  // The host WebView already has a navigation bar below its viewport.
  // Make the conversation usable before any manual scroll, also with a short viewport.
  const original=page.viewportSize();
  for(const [width,height] of [[320,600],[390,655],[390,366],[420,760]]){
    await page.setViewportSize({width,height});
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    const layout=await page.evaluate(()=>{
      const box=selector=>document.querySelector(selector).getBoundingClientRect();
      const input=box('.assistant-main-chat textarea');
      const send=box('.assistant-compose button');
      const thread=box('.assistant-thread');
      return {
        single:!document.querySelector('.mobile-bottom-nav'),
        fits:document.documentElement.scrollWidth<=innerWidth&&input.left>=0&&send.right<=innerWidth
          &&send.bottom<=innerHeight&&input.bottom<=innerHeight&&thread.top>=0&&thread.height>=70,
        fullWidth:box('.assistant-conversation').width>=innerWidth-40
      };
    });
    assert.deepEqual(layout,{single:true,fits:true,fullWidth:true},'Chat at '+width+'×'+height);
  }
  await page.setViewportSize(original);
  disconnect=true;
  const [rotated,secondHistory]=await Promise.all([result(refresh),result(history),page.reload()]);
  assert.equal(interrupted,1);
  assert.equal(rotated.status(),200);
  assert.equal(secondHistory.status(),200);
  const renewed=await rotated.json();
  assert.ok(!('refreshToken' in renewed));
  assert.equal(renewed.user.login,account.login);
  const after=await cookie();
  assert.ok(after && after.value!==before.value);
  assert.equal(await page.locator('#auth-login').count(),0);
  await checkMessages(messages.slice(0,2));
  await page.locator('.assistant-compose textarea').fill(messages[2]);
  const [reply]=await Promise.all([result('/api/v1/assistant/workbench/chat'),page.locator('.assistant-compose button').click()]);
  assert.equal(reply.status(),200);
  assert.deepEqual((await reply.json()).received.avatar,{motion:'nod',mood:'neutral'});
  await checkMessages(messages);
  assert.ok(await page.evaluate(()=>{
    const storage=JSON.stringify([sessionStorage,localStorage]);
    return !document.cookie.includes('__Host-MysticEgoRefresh') && !storage.includes('refreshToken');
  }));
  assert.deepEqual(scriptErrors,[]);
  console.log('Audit mobile browser: HTTPS login, interrupted refresh, automatic recovery and history passed.');

  // Mobile chat uses its own generated model. The studio exercises the actual
  // public VRM from the same package as the desktop browser does.
  await page.locator('.assistant-main-chat .scene-switch[aria-pressed="false"]').click();
  await page.locator('.assistant-main-chat [data-phase=ready]').waitFor();
  const [model]=await Promise.all([
    result('/bundled/mysticego.vrm'),
    page.locator('.assistant-scene-tools a[href="/audit-portal/avatars"]').click()
  ]);
  assert.equal(model.status(),200);
  assert.equal(await model.headerValue('content-type'),'model/gltf-binary');
  const canvas=page.locator('.avatar-preview .mystic-avatar-stage[data-phase="ready"] canvas');
  await canvas.waitFor();
  assert.ok(await canvas.evaluate(node=>{
    const gl=node.getContext('webgl2');
    return gl&&!gl.isContextLost()&&gl.drawingBufferWidth>0&&gl.drawingBufferHeight>0;
  }));
  assert.deepEqual(scriptErrors,[]);
  console.log('Packaged Scout loaded into the VRM studio over HTTPS.');

  // A fresh top-level document in the same tab keeps the real sessionStorage marker.
  // Remove both APIs before the packaged entry point runs, as on older Android WebViews.
  await page.addInitScript(()=>{
    delete AbortSignal.any;
    delete AbortSignal.timeout;
    window.__legacyAbortSignal=!('any' in AbortSignal) && !('timeout' in AbortSignal);
  });
  async function checkLegacyEntry(path){
    await page.goto(origin+path);
    assert.ok(await page.evaluate(()=>window.__legacyAbortSignal),path+' did not start in legacy mode');
    assert.ok(await page.evaluate(()=>typeof AbortSignal.any==='function' && typeof AbortSignal.timeout==='function'),
      path+' is missing AbortSignal compatibility');
    assert.deepEqual(scriptErrors,[]);
  }
  const [restored]=await Promise.all([result(refresh),checkLegacyEntry('/audit-portal/')]);
  assert.equal(restored.status(),200);
  await page.locator('main.content .infra-status-grid .infra-status-card').first().waitFor();
  if(await dismiss.isVisible())await dismiss.click();
  // MainActivity already owns the bottom bar. The drawer must retain all web destinations.
  assert.equal(await page.locator('.mobile-bottom-nav').count(),0);
  await page.locator('button[data-interface-menu]').click();
  const community=page.locator('#workspace-navigation a[data-interface-path="/collective"]');
  if(!await community.isVisible()){
    await page.locator('.workspace-group').filter({has:page.locator('a[data-interface-path="/collective"]')}).locator('.workspace-group-trigger').click();
  }
  const [contacts]=await Promise.all([
    result('/api/v1/collective/contacts'),
    community.click()
  ]);
  assert.equal(contacts.status(),200);
  await page.locator('main.content .chat-sidebar input[type="search"]').waitFor();
  assert.deepEqual(scriptErrors,[]);
  // The actual package issues both sessions and stores two accepted contacts.
  // The only simulated surface here is Android's native message listener.
  const feed='/api/v1/collective/notifications';
  page.setDefaultTimeout(25000);
  const baseline=await result(feed);
  assert.equal(baseline.status(),200);
  assert.ok((await baseline.json()).some(row=>row.kind==='message'&&row.senderId&&row.messageId));
  await page.evaluate(()=>Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'}));
  const sent=await fetch('http://127.0.0.1:5500/api/v1/collective/messages/'+encodeURIComponent(notices.recipient),{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+notices.accessToken},
    body:JSON.stringify({text:'second contact fixture'})
  });
  assert.equal(sent.status,200);
  const {id,sender}=await sent.json();
  await page.waitForFunction(()=>window.noticeKeys.length>0);
  const repeated=await result(feed);
  assert.ok((await repeated.json()).some(row=>row.senderId===sender&&row.messageId===id));
  assert.ok(await page.evaluate(expected=>window.noticeKeys.length===1&&window.noticeKeys[0]===expected,'message:'+id));
  await page.evaluate(()=>{delete document.visibilityState});
  page.setDefaultTimeout(15000);
  console.log('Packaged Audit: second contact reached the hidden Android bridge once without message content.');

  await checkLegacyEntry('/');
  await page.locator('.auth-experience[data-mobile-app="true"] #auth-login').waitFor();
  assert.deepEqual(scriptErrors,[]);
  await context.close();
  console.log('Legacy Android WebView: Audit session restore, home, chats and Orchestra sign-in passed without native AbortSignal.any/timeout.');
} finally {
  await browser?.close();
  proxy?.close();
  proxy?.closeAllConnections();
  rmSync(scratch,{recursive:true,force:true});
}
