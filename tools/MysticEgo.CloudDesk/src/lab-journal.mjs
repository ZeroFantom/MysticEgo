// Linux local-filesystem simulation journal. Never connect this module to a paid provider.
// Immutable records, no overwrite, one committed revision per event. No provider secrets.
import {openSync,closeSync,fsyncSync,writeFileSync,readFileSync,linkSync,unlinkSync,readdirSync,lstatSync,fstatSync,realpathSync,constants} from 'node:fs';
import {join,sep} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {newRun,advance} from './lab-lifecycle.mjs';
const MAX=512,MAX_BYTES=1024*1024;
const insist=(condition,message)=>{if(!condition)throw Error(message)};
const id=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(v);
const digest=body=>createHash('sha256').update(JSON.stringify(body)).digest('hex');
const filename=n=>String(n).padStart(6,'0')+'.json';
function checkDirectory(dir){
 insist(process.platform==='linux','Journal requires a tested Linux local filesystem');
 const st=lstatSync(dir);insist(st.isDirectory()&&!st.isSymbolicLink()&&(st.mode&0o077)===0&&st.uid===process.getuid(),'Private journal directory required');
}
function flushDirectory(dir){const fd=openSync(dir,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);try{fsyncSync(fd)}finally{closeSync(fd)}}
function publish(dir,revision,body){
 const temp=join(dir,'.pending-'+randomUUID()),dest=join(dir,filename(revision));
 const record=JSON.stringify({body,checksum:digest(body)})+'\n';
 insist(Buffer.byteLength(record)<=MAX_BYTES,'Record too large');
 const fd=openSync(temp,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
 try{writeFileSync(fd,record);fsyncSync(fd)}finally{closeSync(fd)}
 try{
  // Hard link publishes a complete record and rejects a concurrent writer at the same revision.
  linkSync(temp,dest);flushDirectory(dir);
 }finally{unlinkSync(temp)}
}
function exact(obj,keys){
 insist(obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k)),'Unexpected event fields');
}
function validateEvent(e){
 const fields={intent:['role'],created:['role','id','run','account'],unknown:['role'],stop:[],tick:[],inventory:['account','complete','rows'],'delete-intent':['id']};
 insist(e&&Object.hasOwn(fields,e.type),'Invalid event type');exact(e,['type','at',...fields[e.type]]);
 for(const field of ['role','id','run','account'])if(Object.hasOwn(e,field))insist(id(e[field]),'Invalid identifier');
 if(e.type==='inventory'){
  insist(e.complete===true&&Array.isArray(e.rows)&&e.rows.length<=2000,'Invalid inventory');
  for(const row of e.rows){exact(row,['id','run','account','role']);insist(Object.values(row).every(id),'Invalid inventory identifier')}
 }
 return e;
}
function readRecord(dir,name){
 const fd=openSync(join(dir,name),constants.O_RDONLY|constants.O_NOFOLLOW);
 try{
  const st=fstatSync(fd);insist(st.isFile()&&st.size>0&&st.size<=MAX_BYTES&&(st.mode&0o077)===0&&st.uid===process.getuid(),'Invalid journal record');
  const data=JSON.parse(readFileSync(fd,'utf8'));exact(data,['body','checksum']);
  insist(data.checksum===digest(data.body),'Journal checksum mismatch');return data;
 }finally{closeSync(fd)}
}
export function createJournal(dir,run,account,roles){
 checkDirectory(dir);insist(readdirSync(dir).length===0,'Journal already exists or requires inspection');
 newRun(run,account,roles);
 publish(dir,0,{revision:0,previous:null,header:{mode:'simulation-only',run,account,roles}});
 return readJournal(dir);
}
export function readJournal(dir){
 checkDirectory(dir);
 const entries=readdirSync(dir);
 insist(entries.every(n=>/^\d{6}\.json$/.test(n)||/^\.pending-[a-f0-9-]{36}$/.test(n)),'Unexpected journal entry');
 const names=entries.filter(n=>/^\d{6}\.json$/.test(n)).sort();
 insist(names.length>0&&names.length<=MAX+1&&names.every((n,i)=>n===filename(i)),'Invalid journal sequence');
 let previous=null,state;const chain=[];
 for(let revision=0;revision<names.length;revision++){
  const record=readRecord(dir,names[revision]),body=record.body;
  exact(body,['revision','previous',revision===0?'header':'event']);
  insist(body.revision===revision&&body.previous===previous,'Broken journal chain');
  if(revision===0){
   exact(body.header,['mode','run','account','roles']);insist(body.header.mode==='simulation-only','Not a simulation journal');
   state=newRun(body.header.run,body.header.account,body.header.roles);
  }else{insist(state.phase!=='cleaned','Event after terminal state');state=advance(state,validateEvent(body.event))}
  previous=record.checksum;chain.push(previous);
 }
 return {revision:names.length-1,checksum:previous,state,chain};
}
export function appendJournal(dir,expectedRevision,event){
 const current=readJournal(dir);
 insist(current.revision===expectedRevision,'Stale journal revision');
 insist(current.revision<MAX&&current.state.phase!=='cleaned','Journal closed or capacity reached');
 const safe=validateEvent(event);
 advance(current.state,safe); // validate transition before disk publication
 publish(dir,current.revision+1,{revision:current.revision+1,previous:current.checksum,event:safe});
 return readJournal(dir);
}
// One-shot, external simulation sweep. No scheduler, no deletion or network request.
export function sweepJournal(dir,now=Date.now()){
 const j=readJournal(dir),s=j.state;
 insist(Number.isSafeInteger(now)&&now>=0&&(s.lastAt===null||now>=s.lastAt),'Invalid sweep clock');
 if(s.deadline===null||s.phase==='cleaned'||s.phase==='cleanup-pending')return j;
 if(s.phase==='running'&&now>=s.cleanupAt||s.phase==='cleanup'&&now>=s.deadline)
  return appendJournal(dir,j.revision,{type:'tick',at:now});
 return j;
}

// Separate witness directory; protects against journal-only rollback, not joint rollback.
function separate(dir,anchor){
 checkDirectory(dir);checkDirectory(anchor);
 const a=realpathSync(dir),b=realpathSync(anchor);
 insist(a!==b&&!a.startsWith(b+sep)&&!b.startsWith(a+sep),'Separate checkpoint directory required');
}
export function initializeCheckpoint(dir,anchor){
 separate(dir,anchor);
 const j=readJournal(dir);
 insist(j.revision===0,'Checkpoint initialization requires revision zero');
 insist(readdirSync(anchor).length===0,'Checkpoint already exists or needs inspection');
 publish(anchor,0,{revision:0,previous:null,journalRevision:0,journalChecksum:j.checksum});
 return verifyCheckpoint(dir,anchor);
}
export function verifyCheckpoint(dir,anchor){
 separate(dir,anchor);
 const j=readJournal(dir),entries=readdirSync(anchor);
 insist(entries.every(n=>/^\d{6}\.json$/.test(n)||/^\.pending-[a-f0-9-]{36}$/.test(n)),'Unexpected checkpoint entry');
 const names=entries.filter(n=>/^\d{6}\.json$/.test(n)).sort();
 insist(names.length>0&&names.length<=MAX+1&&names.every((n,i)=>n===filename(i)),'Invalid checkpoint sequence');
 let last=-1,previous=null;
 for(let i=0;i<names.length;i++){
  const {body,checksum}=readRecord(anchor,names[i]);exact(body,['revision','previous','journalRevision','journalChecksum']);
  insist(body.revision===i&&body.previous===previous&&Number.isSafeInteger(body.journalRevision)&&body.journalRevision>last&&(i!==0||body.journalRevision===0),'Invalid checkpoint chain');
  insist(body.journalRevision<=j.revision&&j.chain[body.journalRevision]===body.journalChecksum,'Journal rollback or checkpoint mismatch');
  last=body.journalRevision;previous=checksum;
 }
 return {...j,anchoredRevision:last,checkpointRevision:names.length-1,checkpointChecksum:previous};
}
function witness(dir,anchor){
 const j=verifyCheckpoint(dir,anchor);
 if(j.anchoredRevision===j.revision)return j;
 publish(anchor,j.checkpointRevision+1,{revision:j.checkpointRevision+1,previous:j.checkpointChecksum,journalRevision:j.revision,journalChecksum:j.checksum});
 return verifyCheckpoint(dir,anchor);
}
export function watchdogSweep(dir,anchor,now=Date.now()){
 let j=witness(dir,anchor);const s=j.state;
 insist(Number.isSafeInteger(now)&&now>=0&&(s.lastAt===null||now>=s.lastAt),'Invalid watchdog clock');
 if(s.deadline!==null&&(s.phase==='running'&&now>=s.cleanupAt||s.phase==='cleanup'&&now>=s.deadline)){
  appendJournal(dir,j.revision,{type:'tick',at:now});
  j=witness(dir,anchor);
 }
 return j;
}
