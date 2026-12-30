// Fixed probes only. Never return paths, device or player names, process output,
// credentials or exception messages to the renderer. No microphone or playback access.
import {execFile} from 'node:child_process';
import {constants} from 'node:fs';
import {access,open,stat} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';
import {promisify} from 'node:util';
import {supportsRoaming} from '../desktop-roaming.mjs';

async function present(file,executable=false){
  if(!file||!isAbsolute(file))return false;
  const entry=await stat(file).catch(error=>{if(error.code!=='ENOENT')throw error});
  if(!entry?.isFile()||entry.size===0)return false;
  await access(file,executable?constants.X_OK:constants.R_OK);
  return true;
}

async function bundledModel(file){
  if(!await present(file))return false;
  // Only test GLB framing, not the full model or its rig.
  const input=await open(file,'r');
  try{
    const header=Buffer.alloc(20);
    const {bytesRead}=await input.read(header,0,20,0);
    const {size}=await input.stat();
    return bytesRead===20&&header.toString('latin1',0,4)==='glTF'&&header.readUInt32LE(4)===2&&
      header.readUInt32LE(8)===size&&header.readUInt32LE(12)>0&&header.readUInt32LE(12)<=size-20&&
      header.toString('latin1',16,20)==='JSON';
  }finally{await input.close()}
}

async function whisper(request){
  const response=await request('http://127.0.0.1:1237/health',{
    method:'GET',credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(1400)
  });
  if(!response.ok||!response.headers.get('content-type')?.startsWith('application/json')||!response.body){
    await response.body?.cancel();
    return false;
  }
  let size=0;
  const chunks=[];
  for await(const part of response.body){
    size+=part.byteLength;
    if(size>1024)return false;
    chunks.push(part);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))?.status==='ready';
}

export function createEnvironmentCheck({root,dotnet,installer,offline,platform=process.platform,
  env=process.env,run=promisify(execFile),request=fetch}){
  let pending;
  async function graphics(){
    if(platform==='win32')return 'windows';
    if(platform!=='linux')return 'unknown';
    const roaming=supportsRoaming(platform,{...env,MYSTICEGO_DESKTOP_SCOPE:'audit',MYSTICEGO_PERSONAL_COMPANION:'1'});
    if(roaming)return await present('/usr/bin/python3',true)&&await present(join(root,'desktop','native','linux_geometry.py'))&&
      await present(join(root,'desktop','native','figure_focus.py'))?'plasma':'geometry';
    if(env.XDG_SESSION_TYPE==='wayland'||(!env.XDG_SESSION_TYPE&&env.WAYLAND_DISPLAY))return 'wayland';
    return env.DISPLAY?'x11':'unknown';
  }
  async function playback(){
    if(platform==='win32'){
      const ps=env.SystemRoot&&join(env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
      return await present(ps,true)?'onDemand':'unavailable';
    }
    // Never auto-launch a bus or follow TCP, exec, or fallback addresses.
    const address=env.DBUS_SESSION_BUS_ADDRESS;
    if(platform!=='linux'||!/^unix:(path=\/|abstract=)[^;\n]+$/.test(address??''))return 'unavailable';
    const {stdout}=await run('/usr/bin/gdbus',['call','--session','--dest','org.freedesktop.DBus',
      '--object-path','/org/freedesktop/DBus','--method','org.freedesktop.DBus.ListNames'],
      {timeout:1200,maxBuffer:65536,env:{DBUS_SESSION_BUS_ADDRESS:address},shell:false});
    return /'org\.mpris\.MediaPlayer2\.[\w.-]{1,220}'/.test(stdout)?'mpris':'noPlayer';
  }
  async function probe(){
    const checks={
      runtime:async()=>await present(dotnet,true)&&await present(installer)?'found':'missing',
      avatar:async()=>{
        for(const file of ['main.mjs','preload.cjs','dist/index.html']){
          if(!await present(join(root,'desktop',file)))return 'missing';
        }
        return 'found';
      },
      model:async()=>await bundledModel(join(root,'runtime','avatars','mysticego.vrm'))?'found':'missing',
      graphics,playback,
      voice:()=>offline.available()?'found':'missing',
      hearing:async()=>await whisper(request)?'ready':'unavailable'
    };
    return Object.fromEntries(await Promise.all(Object.entries(checks).map(async([name,test])=>{
      try{return [name,await test()]}catch{return [name,'unavailable']}
    })));
  }
  return ()=>pending??=probe().finally(()=>{pending=null});
}
