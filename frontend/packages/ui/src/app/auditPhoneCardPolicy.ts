type Query={op:'owner';request:string}|{op:'list';request:string}|{op:'detail';request:string;owner:string;id:string};
type Lookup=(path:string,options:RequestInit)=>Promise<unknown>;
type Portrait=(path:string)=>{file:string}|undefined;
type Person={id:string;name:string;avatar:unknown};
const ranks=new Set(['F','E','D','C','B','A','S','SS','SSS']);
function guid(value:unknown):value is string{
 return typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)&&value!=='00000000-0000-0000-0000-000000000000';
}
function record(value:unknown):value is Record<string,unknown>{
 return !!value&&typeof value==='object'&&!Array.isArray(value);
}
function label(value:unknown){
 if(typeof value!=='string'||value.length>64||/[\p{Cc}\p{Cf}]/u.test(value))return '';
 return value.trim();
}
export function phoneCardPage(url:string,origin:string,path:string){
 try{
  const server=new URL(url);
  return server.protocol==='https:'&&server.origin===origin&&!server.username&&!server.password&&!server.search&&!server.hash&&
   path.startsWith('/audit-portal/')&&!path.includes('%')&&new URL(path,origin).pathname===path;
 }catch{return false}
}
export function nativePhoneCardMessage(event:MessageEvent,origin:string){
 // Native WebView messages have no source window. Reject frames, JS dispatches and ports.
 return event.isTrusted&&event.source===null&&event.ports.length===0&&
  (event.origin===''||event.origin==='null'||event.origin===origin);
}
function parse(data:unknown):Query|undefined{
 if(typeof data!=='string'||data.length>256)return;
 let raw:unknown;
 try{raw=JSON.parse(data)}catch{return}
 if(!record(raw)||!guid(raw.request))return;
 const size=Object.keys(raw).length;
 if((raw.op==='owner'||raw.op==='list')&&size===2)return {op:raw.op,request:raw.request};
 if(raw.op==='detail'&&size===4&&guid(raw.owner)&&guid(raw.id))
  return {op:'detail',request:raw.request,owner:raw.owner.toLowerCase(),id:raw.id.toLowerCase()};
}
function accepted(rows:unknown,owner:string,only?:string){
 if(!Array.isArray(rows))throw Error();
 const people=new Map<string,Person>();
 for(const row of rows){
  if(!record(row)||row.status!=='accepted'||!record(row.person)||!guid(row.person.id))continue;
  // Only the separately authorized player card can reveal a display name.
  const id=row.person.id.toLowerCase(),name=label(row.person.nickname);
  if(!name||id===owner||people.has(id)||(only&&id!==only))continue;
  people.set(id,{id,name,avatar:row.person.avatarUrl});
  if(only||people.size===200)break;
 }
 return people;
}
export function phoneCardSession(account:unknown,read:Lookup,portrait:Portrait,post:(value:string)=>void){
 if(!guid(account))return;
 const owner=account.toLowerCase();
 const pending=new Set<AbortController>(),recent=new Map<string,number>();
 let closed=false;
 function reply(data:object){
  if(!closed)try{post(JSON.stringify(data))}catch{/* The native activity may no longer exist. */}
 }
 async function receive(data:unknown){
  if(closed)return;
  const q=parse(data);
  if(!q)return;
  const {request}=q,key=request.toLowerCase(),now=performance.now();
  for(const [id,time] of recent)if(now-time>=10000)recent.delete(id);
  if(recent.has(key)||recent.size>=8)return;
  recent.set(key,now);
  if(q.op==='owner')return reply({op:'owner',request,owner});
  const deny=()=>reply({op:'reset',request});
  if(pending.size>=2||q.op==='detail'&&(q.owner!==owner||q.id===owner))return deny();
  const controller=new AbortController(),{signal}=controller;
  pending.add(controller);
  const timer=setTimeout(()=>{controller.abort();deny()},8000);
  const options:RequestInit={signal,cache:'no-store',redirect:'error',credentials:'omit'};
  try{
   const rows=await read('/collective/contacts',options);
   if(signal.aborted)return;
   const people=accepted(rows,owner,q.op==='detail'?q.id:undefined);
   if(q.op==='list'){
    reply({op:'list',request,owner,people:Array.from(people.values(),({id,name})=>({id,name}))});
    return;
   }
   const {id}=q,contact=people.get(id);
   if(!contact)return deny();
   const card=await read('/collective/players/'+id,options);
   if(signal.aborted)return;
   if(!record(card)||card.allowed!==true||!guid(card.id)||card.id.toLowerCase()!==id)return deny();
   const rank=typeof card.rank==='string'&&ranks.has(card.rank)?card.rank:null;
   const path=contact.avatar;
   const file=typeof path==='string'&&/^\/assets\/ether-portrait-v1-[a-z0-9-]+\.webp$/.test(path)?portrait(path)?.file:null;
   // A private display name must not reappear via the social contact record.
   const name=label(card.displayName)||label(card.nickname);
   if(!name)return deny();
   reply({op:'detail',request,owner,id,name,rank,
    portrait:file&&path==='/assets/'+file?file:null});
  }catch{if(!signal.aborted)deny()}
  finally{clearTimeout(timer);pending.delete(controller)}
 }
 function close(){
  for(const task of pending)task.abort();
  reply({op:'reset'});
  closed=true;
 }
 return {receive,close};
}
