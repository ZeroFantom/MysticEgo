import {execFile} from 'node:child_process';
import {constants} from 'node:fs';
import {open,opendir} from 'node:fs/promises';
import {join,win32} from 'node:path';
import {promisify} from 'node:util';

const limit=256;
const hex=value=>typeof value==='string' && /^[a-f0-9]{4}$/i.test(value)?value.toLowerCase():'';

// Product strings are untrusted and may contain a serial number or an owner's
// name. Only an exact, public model name can refine the shared HERO product ID.
// https://github.com/libratbag/libratbag/issues/1581
function device(vid,pid,revision,isSE,instance=''){
  vid=hex(vid);pid=hex(pid);
  if(!vid||!pid)throw Error();
  const id=vid+':'+pid;
  const name=id==='046d:c08b'?(isSE?'Logitech G502 SE HERO':'Logitech G502 HERO / SE HERO'):'USB '+id;
  return {vid,pid,revision:hex(revision),name,instance};
}

async function attribute(directory,key,optional=false){
  let file;
  try{
    // Device directories are sysfs links. Individual attributes are regular files.
    file=await open(join(directory,key),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    const bytes=Buffer.alloc(512);
    const {bytesRead}=await file.read(bytes,0,bytes.length,0);
    if(bytesRead===bytes.length)throw Error();
    return bytes.toString('utf8',0,bytesRead).trim();
  }catch(error){
    if(optional&&error.code==='ENOENT')return '';
    throw error;
  }finally{await file?.close()}
}

async function connection(directory){
  const bus=await attribute(directory,'busnum',true);
  const number=await attribute(directory,'devnum',true);
  return /^\d{1,3}$/.test(bus)&&/^\d{1,3}$/.test(number)&&Number(bus)>0&&Number(number)>0?
    Number(bus)+':'+Number(number):'';
}

async function linuxUsb(root){
  const devices=[],deadline=AbortSignal.timeout(6000);
  let entries=0;
  for await(const entry of await opendir(root)){
    // Skip root hubs and :1.x interface nodes, which duplicate the parent.
    deadline.throwIfAborted();
    if(++entries>4096)throw Error();
    if(!/^\d+-\d+(?:\.\d+)*$/.test(entry.name))continue;
    if(devices.length>=limit)throw Error();
    const directory=join(root,entry.name);
    const instance=await connection(directory);
    const vid=await attribute(directory,'idVendor'),pid=await attribute(directory,'idProduct');
    const revision=await attribute(directory,'bcdDevice',true);
    const isSE=hex(vid)==='046d'&&hex(pid)==='c08b'&&
      /^(?:Logitech )?G502 SE HERO(?: Gaming Mouse)?$/i.test(await attribute(directory,'product',true));
    // Reject partial snapshots, including a replacement on the same USB port.
    if(instance!==await connection(directory))throw Error();
    devices.push(device(vid,pid,revision,isSE,instance));
  }
  deadline.throwIfAborted();
  return devices;
}

// Query only present USB nodes. Hardware IDs (VID/PID/REV) have no per-unit
// suffix. Exclude composite interface IDs (&MI_..) and emit no raw WMI strings.
const enumerate=String.raw`
$ErrorActionPreference = 'Stop'
$rows = @(
  Get-CimInstance -ClassName Win32_PnPEntity -Filter "Present = TRUE AND PNPDeviceID LIKE 'USB%'" -Property HardwareID,Description -OperationTimeoutSec 4 |
    ForEach-Object {
      $row = $_
      foreach ($hardware in $row.HardwareID) {
        if ($hardware -match '^USB\\VID_([0-9A-F]{4})&PID_([0-9A-F]{4})(?:&REV_([0-9A-F]{4}))?$') {
          $vid = $Matches[1]; $pid = $Matches[2]; $rev = [string]$Matches[3]
          $se = $row.Description -match '^(?:Logitech )?G502 SE HERO(?: Gaming Mouse)?$'
          [pscustomobject]@{vid=$vid;pid=$pid;revision=$rev;se=$se}
          break
        }
      }
    }
)
ConvertTo-Json -InputObject $rows -Compress`;

async function windowsUsb(root,run){
  if(!/^[a-z]:\\/i.test(root??''))throw Error();
  const base=win32.join(root,'System32','WindowsPowerShell','v1.0');
  const executable=win32.join(base,'powershell.exe');
  const {stdout}=await run(executable,['-NoLogo','-NoProfile','-NonInteractive','-Command',enumerate],{
    env:{SystemRoot:root,windir:root,PSModulePath:win32.join(base,'Modules')},
    shell:false,windowsHide:true,timeout:6500,maxBuffer:65536,encoding:'utf8'
  });
  const rows=JSON.parse(stdout);
  if(!Array.isArray(rows)||rows.length>limit)throw Error();
  return rows.map(row=>device(row.vid,row.pid,row.revision,row.se===true));
}

export async function probeUsb({platform=process.platform,sysfs='/sys/bus/usb/devices',
  env=process.env,run=promisify(execFile)}={}){
  try{
    if(platform==='linux')return await linuxUsb(sysfs);
    if(platform==='win32')return await windowsUsb(env.SystemRoot,run);
  }catch{
    // Never propagate an error containing a local path, CIM reply or command line.
    throw Error('Не удалось получить полный список USB-устройств.');
  }
  throw Error('Проверка USB недоступна на этой платформе.');
}
