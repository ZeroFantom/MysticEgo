// Main process only. The caller authorizes the local model and serializes
// operations. No paths, installer options or package names arrive over IPC.
import {execFile} from 'node:child_process';
import {constants} from 'node:fs';
import {access,stat} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

const helper=fileURLToPath(new URL('../native/device_packages.py',import.meta.url));
const linux=new Map([
  ['ratbagd',['/usr/bin/ratbagd','/usr/sbin/ratbagd','/usr/libexec/ratbagd','/usr/lib/ratbagd/ratbagd']],
  ['piper',['/usr/bin/piper']],
  ['solaar',['/usr/bin/solaar']],
  ['openrgb',['/usr/bin/openrgb','/usr/local/bin/openrgb','/usr/bin/OpenRGB','/snap/bin/openrgb']]
]);
const windows=new Map([
  ['ghub',['Logitech.GHUB','2026.8.1032159']],
  ['msicenter',['MSI.MSICenter','2.0.72']],
  ['openrgb',['OpenRGB.OpenRGB','1.1.0']]
]);
const clean={PATH:'/usr/bin:/bin',LC_ALL:'C.UTF-8'};
const defaults={timeout:6000,maxBuffer:128*1024,shell:false,windowsHide:true,encoding:'utf8'};
const unsupported=()=>({installed:[],running:[],canInstall:[]});
// OpenRGB may claim multiple controllers. Recheck even if a process started
// between the model-specific decision and the package manager handoff.
function conflict(id,running){
  if(id==='openrgb')return running.some(value=>['ratbagd','piper','ghub','msicenter'].includes(value));
  return id!=='solaar'&&running.includes('openrgb');
}

async function executable(file){
  try{
    if(!(await stat(file)).isFile())return false;
    await access(file,constants.X_OK);
    return true;
  }catch{return false}
}

// Query only known process names and the OS-registered Microsoft package.
// A user-writable WindowsApps alias or a PATH match is not a trusted installer.
const windowsProbe=String.raw`
$ErrorActionPreference='Stop'
$root=[Environment]::GetFolderPath('ProgramFiles')
$x86=[Environment]::GetFolderPath('ProgramFilesX86')
$names=@{
 ghub=@('lghub','lghub_agent','lghub_system_tray')
 msicenter=@('MSI Center','MSICenter','MSI_Center','MSI.CentralServer','LEDKeeper2')
 openrgb=@('OpenRGB')
}
$paths=@{
 ghub=@('LGHUB\lghub.exe')
 msicenter=@('MSI\MSI Center\MSI Center.exe','MSI\MSI Center\MSICenter.exe','MSI\MSI Center\MSI.CentralServer.exe')
 openrgb=@('OpenRGB\OpenRGB.exe')
}
$r=@(); $i=@()
foreach ($id in $names.Keys) {
 if (Get-Process -Name $names[$id] -ErrorAction SilentlyContinue) { $r+=$id }
 foreach ($rel in $paths[$id]) {
   if ((Test-Path -LiteralPath "$root\$rel" -PathType Leaf) -or (Test-Path -LiteralPath "$x86\$rel" -PathType Leaf)) { $i+=$id; break }
 }
}
$msi=Get-AppxPackage -Name '9426MICRO-STARINTERNATION.MSICenter' -ErrorAction SilentlyContinue
if ($msi.PackageFamilyName -eq '9426MICRO-STARINTERNATION.MSICenter_kzh8wxbdkxb8p') { $i+='msicenter' }
$winget=$null
$app=Get-AppxPackage -Name Microsoft.DesktopAppInstaller -ErrorAction SilentlyContinue
if ($app.PackageFamilyName -eq 'Microsoft.DesktopAppInstaller_8wekyb3d8bbwe' -and !$app.IsDevelopmentMode -and
    $app.SignatureKind -in @('Store','System') -and $app.Status -eq 'Ok' -and $app.Architecture -eq 'X64') {
 $winget=Join-Path $app.InstallLocation winget.exe
}
$vc=Get-ItemPropertyValue 'HKLM:\SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64' Installed -ErrorAction SilentlyContinue
$pawn=Get-CimInstance -ClassName Win32_SystemDriver -Filter "Name='PawnIO'" -OperationTimeoutSec 3 -ErrorAction SilentlyContinue
@{running=$r;installed=$i;winget=$winget;vc=($vc -eq 1);pawn=($pawn.State -eq 'Running')} | ConvertTo-Json -Compress
`;

function defaultSource(source){
  // The name alone is mutable. Check Microsoft's source identity, endpoint
  // and trust settings. WinGet then enforces the manifest's installer SHA-256.
  return source?.Name==='winget'&&source.Type==='Microsoft.PreIndexed.Package'&&
    source.Arg==='https://cdn.winget.microsoft.com/cache'&&
    source.Identifier==='Microsoft.Winget.Source_8wekyb3d8bbwe'&&
    Array.isArray(source.TrustLevel)&&['trusted','storeorigin'].every(level=>
      source.TrustLevel.some(value=>typeof value==='string'&&value.toLowerCase()===level));
}

/**
 * @typedef {'ratbagd'|'piper'|'solaar'|'openrgb'|'ghub'|'msicenter'} PackageId
 * @typedef {{installed:PackageId[], running:PackageId[], canInstall:PackageId[]}} Inspection
 */
export function createDevicePackages({platform=process.platform,arch=process.arch,env=process.env,
  run=promisify(execFile),exists=executable,now=Date.now}={}){
  let cache;
  async function python(action,signal){
    const {stdout}=await run('/usr/bin/python3',['-I','-B',helper,action],
      {...defaults,env:clean,signal,timeout:action==='available'?12000:540000});
    return JSON.parse(stdout);
  }
  async function linuxState(signal){
    const installed=[];
    for(const [id,paths] of linux){
      for(const path of paths)if(await exists(path)){installed.push(id);break}
    }
    let names;
    try{
      const {stdout}=await run('/usr/bin/ps',['-e','-o','comm='],{...defaults,env:clean,signal});
      names=new Set(stdout.trim().toLowerCase().split(/\s+/));
      if(!names.has('ps'))throw new Error();
    }catch{return unsupported()}
    const running=[...linux.keys()].filter(id=>names.has(id));
    // Reading the local APT index is more expensive than detecting a hotplug.
    // Always recheck the selected package and the simulated plan on installation.
    if(!cache||cache.expires<=now()){
      let available=[];
      try{
        const ids=await python('available',signal);
        if(Array.isArray(ids))available=ids.filter(id=>linux.has(id));
      }catch{signal?.throwIfAborted()}
      cache={available,expires:now()+60000};
    }
    const canInstall=cache.available.filter(id=>!installed.includes(id)&&!running.includes(id)&&!conflict(id,running));
    return {installed,running,canInstall};
  }
  async function windowsState(signal){
    const root=env.SystemRoot;
    if(!/^[a-z]:\\Windows$/i.test(root??''))return unsupported();
    const system=root+'\\System32',ps=system+'\\WindowsPowerShell\\v1.0';
    const probe=await run(ps+'\\powershell.exe',['-NoProfile','-NonInteractive','-Command',windowsProbe],
      {...defaults,signal,timeout:15000,cwd:system,env:{SystemRoot:root,windir:root,PATH:system,PSModulePath:ps+'\\Modules'}});
    const data=JSON.parse(probe.stdout);
    const keys=[...windows.keys()];
    const installed=keys.filter(id=>data.installed.includes(id));
    const running=keys.filter(id=>data.running.includes(id));
    const state={installed,running,canInstall:[]};
    if(arch!=='x64'||!/^([a-z]):\\Program Files\\WindowsApps\\Microsoft\.DesktopAppInstaller_\d+\.\d+\.\d+\.\d+_x64__8wekyb3d8bbwe\\winget\.exe$/i.test(data.winget??''))return state;
    try{
      const source=await run(data.winget,['source','export','--name','winget','--disable-interactivity'],
        {...defaults,signal,cwd:system,timeout:12000});
      if(!defaultSource(JSON.parse(source.stdout)))return state;
    }catch{return state}
    const canInstall=keys.filter(id=>!installed.includes(id)&&!running.includes(id)&&!conflict(id,running)&&
      (id==='msicenter'||data.vc===true)&&(id!=='openrgb'||data.pawn===true));
    return {...state,canInstall,winget:data.winget};
  }

  /** @returns {Promise<Inspection>} */
  async function inspect(){
    try{
      if(platform==='linux')return await linuxState();
      if(platform==='win32'){
        const {installed,running,canInstall}=await windowsState();
        return {installed,running,canInstall};
      }
    }catch{/* Unavailable package manager or OS access. */}
    return unsupported();
  }
  /** @param {PackageId} id @param {{signal?:AbortSignal}} options */
  async function install(id,{signal}={}){
    const isLinux=platform==='linux';
    if(!(isLinux?linux.has(id):platform==='win32'&&windows.has(id)))return false;
    try{
      signal?.throwIfAborted();
      const state=await (isLinux?linuxState(signal):windowsState(signal));
      if(!state.canInstall.includes(id))return false;
      signal?.throwIfAborted();
      if(isLinux){
        cache=null;
        if(await python(id,signal)!==true)return false;
      }else{
        const [name,version]=windows.get(id);
        await run(state.winget,['install','--id',name,'--exact','--source','winget','--version',version,
          '--interactive','--disable-interactivity','--skip-dependencies','--no-upgrade'],
          {...defaults,signal,cwd:env.SystemRoot+'\\System32',timeout:900000});
      }
      signal?.throwIfAborted();
      const after=await inspect();
      return after.installed.includes(id)&&(!isLinux||id!=='piper'||after.installed.includes('ratbagd'));
    }catch{signal?.throwIfAborted();return false}
  }
  return {inspect,install};
}
