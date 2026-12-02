// Opt-in local account binding. The JWT payload is NOT trusted until authoritative HTTPS Auth returns 204.
const uuid = value => typeof value==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value) &&
 value!=='00000000-0000-0000-0000-000000000000';
export class AccountBinding {
 #token=null;
 #timer=null;
 #stopped=false;
 #busy=false;
 #lifetime=new AbortController();
 constructor(config,service,{fetcher=fetch,intervalMs=15000}={}){
  if(!config||typeof config.authOrigin!=='string'||!uuid(config.accountId)||!uuid(config.sessionId))
   throw new Error('Invalid local Auth binding');
  const origin=new URL(config.authOrigin);
  if(origin.protocol!=='https:'||origin.origin!==config.authOrigin||origin.username||origin.password)
   throw new Error('Auth binding requires provisioned HTTPS origin');
  this.endpoint=new URL('/api/auth/sessions/validate',origin).href;
  this.accountId=config.accountId.toLowerCase();this.sessionId=config.sessionId.toLowerCase();
  this.service=service;this.fetcher=fetcher;this.intervalMs=intervalMs;
  if(!service.lease?.active)throw new Error('Local consent required before account binding');
  service.lease.signal.addEventListener('abort',()=>this.close(),{once:true});
 }
 #matching(value){
  if(typeof value!=='string'||value.length>16384||!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value))return false;
  try{
   const p=JSON.parse(Buffer.from(value.split('.')[1],'base64url').toString('utf8'));
   return uuid(p.sub)&&p.sub.toLowerCase()===this.accountId&&uuid(p.mystic_session)&&
    p.mystic_session.toLowerCase()===this.sessionId&&(p.token_use===undefined||p.token_use==='account')&&
    (p['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier']===undefined||
     p['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier'].toLowerCase()===this.accountId);
  }catch{return false;}
 }
 async #validate(token,signal){
  try{
   const r=await this.fetcher(this.endpoint,{method:'GET',headers:{Authorization:token},redirect:'error',
    cache:'no-store',credentials:'omit',signal:AbortSignal.any([this.#lifetime.signal,AbortSignal.timeout(3000),...(signal?[signal]:[])])});
   await r.body?.cancel().catch(()=>{});
   return r.status===204;
  }catch{return false;}
 }
 async admit(value,signal){
  if(this.#stopped||!this.service.lease?.active||signal?.aborted||!this.#matching(value))return false;
  const valid=await this.#validate(value,signal);
  if(!valid||this.#stopped||!this.service.lease?.active||signal?.aborted)return false;
  this.#token=value; // memory only, never persisted or returned
  if(!this.#timer){
   this.#timer=setInterval(()=>void this.check(),this.intervalMs);
   this.#timer.unref?.();
  }
  return true;
 }
 async check(){
  if(this.#stopped||this.#busy||!this.#token)return;
  this.#busy=true;
  const token=this.#token;
  try{
   if(!this.service.lease?.active){this.close();return;}
   if(await this.#validate(token))return;
   // A concurrent valid refresh may have replaced the token. Recheck that exact token before revoking.
   if(this.#token!==token&&this.#token&&await this.#validate(this.#token))return;
   this.close();
   await this.service.stop();
  }finally{this.#busy=false;}
 }
 close(){
  if(this.#stopped)return;
  this.#stopped=true;
  clearInterval(this.#timer);this.#timer=null;this.#token=null;
  this.#lifetime.abort();
 }
}
