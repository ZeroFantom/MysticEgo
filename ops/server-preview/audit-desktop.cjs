// Real AuditDesktop window, IPC and account flow. The caller supplies isolated
// application directories, a temporary, trusted loopback certificate and test accounts.
const {app,BrowserWindow}=require('electron');
const {spawn}=require('node:child_process');
const {join}=require('node:path');
const {once}=require('node:events');
const {readFileSync}=require('node:fs');
const {createServer}=require('node:https');
const {request}=require('node:http');
const {setTimeout:wait}=require('node:timers/promises');
const {accounts,messages,cert,key}=JSON.parse(readFileSync(0,'utf8'));
let drop=true,reads=0;
const history='/api/v1/assistant/workbench/history';
const gateway=createServer({cert:readFileSync(cert),key:readFileSync(key)},(req,res)=>{
  const path=req.url;
  const permitted=(
    (req.method==='GET'&&['/api/auth/audit/registration-documents','/api/auth/presentation','/api/auth/sessions/current',history].includes(path))||
    (req.method==='POST'&&['/api/auth/login','/api/auth/logout'].includes(path)));
  // Deliberately exclude automatic machine enrolment in this chat test.
  if(!permitted){res.writeHead(503).end();return}
  if(path===history&&drop){drop=false;req.socket.destroy();return}
  const upstream=request({host:'127.0.0.1',port:5500,method:req.method,path,
    headers:{...req.headers,host:'127.0.0.1:5500'}},reply=>{
    if(path===history&&reply.statusCode===200)reads++;
    res.writeHead(reply.statusCode,reply.headers);
    reply.pipe(res);
  });
  upstream.on('error',()=>res.destroy());
  req.pipe(upstream);
});

async function exercise(win){
  const url='https://127.0.0.1:'+gateway.address().port;
  const js=code=>win.webContents.executeJavaScript(code);
  const click=selector=>js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const fill=(id,value)=>js(`(()=>{const field=document.getElementById('${id}');field.value=${JSON.stringify(value)};field.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  async function until(code,stage){
    for(let i=0;i<150;i++){
      if(await js(code))return;
      await wait(80);
    }
    throw Error(stage);
  }
  async function login(account,documents){
    await until('!document.querySelector("#login-box").hidden && !document.querySelector("#login-button").disabled','login form');
    await fill('central',url);
    if(documents){
      await click('#register');
      await until('!document.querySelector("#registration-document-box").hidden','registration documents');
      await click('#register');
    }
    await fill('login',account.login);
    await fill('password',account.password);
    await click('#login-button');
    await until('!document.querySelector("#identity").hidden','sign-in');
    // Personal chat opens on sign-in. A second click would mask the first interrupted request.
    await until('document.querySelector("#chat-input").getClientRects().length>0','chat screen');
  }
  await until('document.body.dataset.product==="audit"','startup');
  await click('[data-screen=account]');
  await login(accounts[0],true);
  await until('document.querySelector("#chat-status").textContent && !document.querySelector("#chat-refresh").disabled','interrupted history');
  if(drop)throw Error('history did not reach loopback');
  await click('#chat-refresh');
  await until(`JSON.stringify([...document.querySelectorAll("#chat-history article div")].map(el=>el.textContent))===JSON.stringify(${JSON.stringify(messages)})`,'chat recovery');
  if(process.platform==='linux'){
    const signal=AbortSignal.timeout(12000);
    const notified=once(app,'second-instance',{signal});
    const child=spawn(process.execPath,[join(__dirname,'../../desktop/station')],{
      env:{...process.env,XDG_DATA_HOME:join(app.getPath('appData'),'second-profile')},stdio:'ignore'
    });
    try{
      const [[code]]=await Promise.all([once(child,'exit',{signal}),notified]);
      if(code!==0||BrowserWindow.getAllWindows().length!==1||!await js('!document.querySelector("#identity").hidden'))
        throw Error('repeated launch');
    }finally{if(child.exitCode===null)child.kill()}
    console.log('PASS One Audit window across data directories with the first session preserved');
  }
  await click('[data-screen=overview]');
  await until('document.querySelector("#pc-ram strong").textContent.endsWith("%")','local memory usage');
  await click('#profile-shortcut');
  await until('!document.querySelector("#profile-reveal").disabled','verified connection');
  if(await js('!!document.querySelector("#profile-nickname").textContent'))throw Error('automatic profile disclosure');
  const pos=await js('(()=>{const el=document.querySelector("#profile-reveal");el.scrollIntoView({block:"center"});const r=el.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()');
  win.focus();
  win.webContents.sendInputEvent({type:'mouseMove',...pos});
  for(const type of ['mouseDown','mouseUp'])win.webContents.sendInputEvent({type,button:'left',clickCount:1,...pos});
  await until('document.querySelector("#profile-nickname").textContent==="Preview fixture"','private profile');
  await click('[data-screen=chat]');
  if(await js('!!document.querySelector("#profile-nickname").textContent'))throw Error('stale profile');
  console.log('PASS Private Auth profile on request, local memory usage and clearing after navigation');
  await fill('chat-input','Unsent test message');
  await click('[data-screen=account]');
  await click('#logout');
  await until('!document.querySelector("#login-box").hidden','sign-out');
  const before=reads;
  await login(accounts[1],false);
  await until('!document.querySelector("#chat-refresh").disabled && !document.querySelector("#chat-status").textContent','second history');
  if(reads<=before||await js('!!(document.querySelector("#chat-history").childElementCount||document.querySelector("#chat-input").value)'))
    throw Error('account isolation');
  console.log('PASS AuditDesktop window, trusted TLS, registration documents, interrupted history, recovery, second account and draft isolation');
}
function fail(error){
  // Never log request bodies or evaluated JavaScript, which contain test credentials.
  console.error('AuditDesktop test failed at',error?.constructor===Error&&/^[a-z -]{1,60}$/i.test(error.message)?error.message:'startup or renderer');
  app.exit(1);
}
gateway.listen(0,'127.0.0.1',()=>{
  app.once('browser-window-created',(_,win)=>{
    win.webContents.once('did-finish-load',()=>exercise(win).then(()=>app.exit(0),fail));
  });
  import('../../desktop/station/main.mjs').catch(fail);
});
