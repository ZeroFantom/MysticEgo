import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

const reply=reason=>({ok:reason==='ok',reason});
async function fingerprint(file){
  // Reject links, directories, network shares, protocol handlers and shell shortcuts.
  if(typeof file!=='string'||!path.isAbsolute(file)||/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(file))return null;
  if(process.platform==='win32'&&(!/^[a-z]:\\/i.test(file)||file.slice(2).includes(':')||path.extname(file).toLowerCase()!=='.exe'))return null;
  const stat=await fs.lstat(file,{bigint:true});
  if(!stat.isFile()||process.platform!=='win32'&&!(stat.mode&0o111n))return null;
  return [await fs.realpath(file),stat.dev,stat.ino,stat.size,stat.ctimeNs].join('|');
}
function open(file){
  // Do not leak authentication, provider keys or Electron flags to another process.
  const allowed=new Set(['path','systemroot','windir','appdata','localappdata','userprofile','homedrive','homepath',
    'temp','tmp','programfiles','programdata','home','user','logname','lang','lc_all','lc_ctype','display','xauthority',
    'wayland_display','xdg_runtime_dir','xdg_session_type','xdg_current_desktop','dbus_session_bus_address']);
  const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>allowed.has(name.toLowerCase())));
  return new Promise((resolve,reject)=>{
    const child=spawn(file,[],{shell:false,stdio:'ignore',cwd:path.dirname(file),env});
    child.once('error',reject);
    child.once('spawn',()=>{child.unref();resolve()});
  });
}

// The only input to this handler is an alias registered through the file picker.
// An LM reply, remote history or background transcription cannot approve a launch.
export function createAssistantLaunch({active,authorize,apps,confirm,epoch=()=>0,inspect=fingerprint,start=open}){
  let pending=false;
  return async(generation,alias)=>{
    if(pending)return reply('busy');
    if(!Number.isSafeInteger(generation)||!active(generation))return reply('denied');
    if(typeof alias!=='string'||!/^[a-z0-9_.-]{1,40}$/.test(alias)||!Object.hasOwn(apps(),alias))return reply('unknown');
    pending=true;
    try{
      const file=apps()[alias],initial=epoch();
      const current=()=>epoch()===initial&&active(generation)&&Object.hasOwn(apps(),alias)&&apps()[alias]===file;
      if(!await authorize(generation,true)||!current())return reply('denied');
      const original=await inspect(file);
      if(!original||!current())return reply('changed');
      if(!await confirm(alias,file))return reply('cancelled');
      if(!current()||!await authorize(generation,false)||!current())return reply('denied');
      if(await inspect(file)!==original||!current())return reply('changed');
      await start(file);
      return reply('ok');
    }catch{return reply('failed')}
    finally{pending=false}
  };
}
