// Main-process only. Account scope controls discovery. A device action also
// requires the exact local grant generation still shown by Account Security.
import {createHash,randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {open,lstat,mkdir,rename,rm,writeFile} from 'node:fs/promises';
import {dirname} from 'node:path';

const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)&&
  value!=='00000000-0000-0000-0000-000000000000';
const stamp=state=>createHash('sha256').update(JSON.stringify(state)).digest('hex');

async function load(file){
  let handle;
  try{
    if(!(await lstat(file)).isFile())return null;
    handle=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    const entry=await handle.stat();
    if(!entry.isFile()||entry.size>1024||
      (process.platform!=='win32'&&(entry.uid!==process.getuid()||(entry.mode&0o077)!==0)))return null;
    const value=JSON.parse(await handle.readFile('utf8'));
    return uuid(value.grantId)&&typeof value.policyVersion==='string'?value:null;
  }catch{return null}
  finally{await handle?.close()}
}

async function save(file,grant,current){
  await mkdir(dirname(file),{recursive:true,mode:0o700});
  const tmp=file+'.'+randomUUID()+'.tmp';
  try{
    await writeFile(tmp,JSON.stringify(grant),{mode:0o600,flag:'wx'});
    if(current())await rename(tmp,file);
  }finally{await rm(tmp,{force:true}).catch(()=>{})}
}

export function createDevicePermissions({authorized,request,identity,confirm}){
  async function snapshot(kind,current){
    if(!current())return null;
    const auth=await authorized();
    if(!current()||!auth.central?.startsWith('https://')||!uuid(auth.id)||
      !(await request(auth,'sessions/current')).ok||!current())return null;
    const response=await request(auth,'consents');
    if(!response.ok||!current())return null;
    const data=await response.json();
    const policyVersion=data.permissionPolicyVersion;
    const scopes=kind==='install'?['peripherals','vendor-updates']:['peripherals'];
    if(!current()||data.accepted!==true||typeof policyVersion!=='string'||!policyVersion||
      !Array.isArray(data.enabledScopes)||!scopes.every(scope=>data.enabledScopes.includes(scope)))return null;
    const state={account:auth.id,origin:auth.central,policyVersion,
      documents:[data.terms?.version,data.privacy?.version,data.license?.version],pairs:[]};
    if(state.documents.some(value=>typeof value!=='string'||!value))return null;
    if(kind!=='list'){
      if(!Array.isArray(data.grants))return null;
      for(const scope of scopes){
        const local=await identity(auth,scope);
        if(!current()||!uuid(local.deviceId)||local.scope!==scope)return null;
        const saved=await load(local.file);
        const remote=data.grants.filter(g=>g.scope===scope&&g.deviceId===local.deviceId);
        if(remote.length>1)return null;
        const row=remote[0];
        state.pairs.push({...local,
          localId:saved?.policyVersion===policyVersion?saved.grantId:null,
          remoteId:uuid(row?.grantId)&&row.policyVersion===policyVersion?row.grantId:null});
      }
    }
    return current()?{auth,state}:null;
  }
  return async (generation,kind,{current,interactive=false})=>{
    if(!Number.isSafeInteger(generation)||!['list','install','activate','apply'].includes(kind))return null;
    try{
      const before=await snapshot(kind,current);
      if(!before)return null;
      const {state}=before;
      const missing=state.pairs.filter(p=>!p.localId||p.localId!==p.remoteId);
      if(!missing.length)return stamp(state);
      if(!interactive||!await confirm(missing.map(p=>p.scope))||!current())return null;
      // Bind the dialog to the exact device, account, documents and grants
      // visible when it opened. A replacement grant also invalidates consent.
      let live=await snapshot(kind,current);
      if(!live||stamp(live.state)!==stamp(state))return null;
      for(const pair of missing){
        if(!current())return null;
        const grantId=randomUUID(),policyVersion=state.policyVersion;
        const approval=await request(live.auth,'device-grants/approve',
          {deviceId:pair.deviceId,scope:pair.scope,grantId,policyVersion});
        if(!approval.ok||!current())return null;
        await save(pair.file,{grantId,policyVersion},current);
        pair.localId=pair.remoteId=grantId;
        live=await snapshot(kind,current);
        if(!live||stamp(live.state)!==stamp(state))return null;
      }
      return stamp(state);
    }catch{return null}
  };
}
