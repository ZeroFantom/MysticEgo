import {randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const desktop=fileURLToPath(new URL('../',import.meta.url));
const assets=new Set(['/local/index.html','/local/view.js','/local/inventory-view.mjs','/local/local.css','/local/local-icon.png',
  '/control/style.css','/control/effects.js','/control/desktop-update-view.js','/control/desktop-update.css','/control/release-highlights.js']);
const types={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript','.png':'image/png','.webp':'image/webp'};
const random=()=>randomBytes(32).toString('hex');
export class UserError extends Error {}

// The OS user's private file hands a one-time grant to the default browser.
// No reusable secret in the launch command, URL sent over HTTP, or cookies shared across ports.
export async function serveAdmin({home,openPath,actions,now=Date.now,onSessionEnd=()=>{}}){
  let grant,session,origin;
  function clearGrant(){
    if(!grant)return;
    const {file,timer}=grant;
    clearTimeout(timer);
    grant=null;
    return fs.rm(file,{force:true}).catch(()=>{});
  }
  function logout(){
    if(!session)return;
    clearTimeout(session.timer);
    session=null;
    onSessionEnd();
  }
  async function handle(req,res){
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    const reply=(status,data=null)=>{
      res.writeHead(status,{'Content-Type':'application/json'});
      res.end(JSON.stringify(data));
    };
    if('http://'+req.headers.host!==origin)return reply(403);
    if(req.method==='GET'){
      const asset=req.url==='/local/'?'/local/index.html':req.url;
      if(!assets.has(asset)&&!/^\/control\/appearance-art\/[a-z-]+\.webp$/.test(asset))return reply(404);
      const data=await fs.readFile(path.join(desktop,asset));
      res.writeHead(200,{'Content-Type':types[path.extname(asset)]});
      return res.end(data);
    }
    if(req.method!=='POST'||req.headers.origin!==origin||req.headers['content-type']!=='application/json')return reply(403);
    const key=req.headers['x-mystic-local'];
    if(req.url==='/api/session'){
      if(!grant||grant.key!==key||now()>=grant.until)return reply(403);
      void clearGrant();
      logout();
      const duration=8*3600_000;
      session={key:random(),until:now()+duration,timer:setTimeout(logout,duration)};
      return reply(200,session.key);
    }
    if(!session||session.key!==key||now()>=session.until)return reply(403);
    if(req.url==='/api/logout'){logout();return reply(200);}
    const name=/^\/api\/([a-z-]+)$/.exec(req.url)?.[1];
    if(!actions.has(name))return reply(404);
    const chunks=[];
    let length=0;
    for await(const chunk of req){
      length+=chunk.length;
      if(length>16384)return reply(413);
      chunks.push(chunk);
    }
    let input;
    try{input=JSON.parse(Buffer.concat(chunks).toString())}catch{return reply(400)}
    const active=()=>session?.key===key&&now()<session.until;
    if(!active())return reply(403);
    try{
      const data=await actions.get(name)(input,active);
      return active()?reply(200,data):reply(403);
    }catch(error){
      if(!active())return reply(403);
      // Never forward upstream response bodies, stack traces or credentials.
      const message=error instanceof UserError?error.message:error.status===401||error.status===403?
        'Global отклонил запрос. Проверьте данные и права аккаунта.':'Операция не выполнена. Проверьте подключение и настройки площадки.';
      return reply(400,{message});
    }
  }
  const server=createServer({requestTimeout:15000,headersTimeout:10000},(req,res)=>{
    handle(req,res).catch(()=>{if(!res.headersSent)res.writeHead(500);res.end()});
  });
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  origin='http://127.0.0.1:'+server.address().port;
  let opening;
  async function open(){
    await clearGrant();
    const file=path.join(home,'launch-'+random()+'.html');
    const key=random();
    await fs.writeFile(file,'<!doctype html><meta name="referrer" content="no-referrer"><meta http-equiv="refresh" content="0;url='+origin+'/local/#'+key+'"><title>Local</title>',{mode:0o600,flag:'wx'});
    grant={key,file,until:now()+60000,timer:setTimeout(()=>void clearGrant(),60000)};
    // Some Linux launchers keep the open request pending while the browser is running.
    // Do not block the site's startup or a fresh grant from a second shortcut activation.
    const failed=()=>{
      if(grant?.key===key)void clearGrant();
      console.error('Не удалось открыть браузер Local.');
    };
    void openPath(file).then(error=>{if(error)failed()},failed);
  }
  return {
    origin,
    open:()=>opening??=open().finally(()=>{opening=null}),
    listening:()=>server.listening,
    async close(){
      server.close();
      server.closeAllConnections();
      logout();
      await clearGrant();
    }
  };
}
