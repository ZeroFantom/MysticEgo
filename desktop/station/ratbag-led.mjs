// Main process only. See libratbag/src/libratbag-enums.h and ratbagd-{device,profile,led}.c.
// Commit queues a device-wide operation, so never commit a profile that was already dirty.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {lstatSync} from 'node:fs';
import {probeUsb} from './device-probe.mjs';
import {setTimeout as delay} from 'node:timers/promises';

const root='/org/freedesktop/ratbag1', service='org.freedesktop.ratbag1';
const modes=['off','on','cycle','breathing'], on=1, rgb888=1;
const execute=promisify(execFile);
function check(ok){if(!ok)throw new Error('ratbag unavailable')}
const id=value=>{
  if(Number.isInteger(value)&&value>0&&value<=65535)return value.toString(16).padStart(4,'0');
  check(typeof value==='string'&&/^[a-f0-9]{4}$/i.test(value)&&value!=='0000');
  return value.toLowerCase();
};
const modelKey=device=>id(device.vid)+':'+id(device.pid);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

async function busctl(args){
  for(const path of ['/usr','/usr/bin','/usr/bin/busctl']){
    const s=lstatSync(path);
    check(s.uid===0&&!(s.mode&0o022)&&(path.endsWith('busctl')?s.isFile():s.isDirectory()));
  }
  const {stdout}=await execute('/usr/bin/busctl',['--system','--no-pager','--auto-start=no','--json=short',...args],{
    env:{},cwd:'/',shell:false,timeout:1400,maxBuffer:32768,killSignal:'SIGKILL'
  });
  return stdout.trim()?stdout.trim().split('\n').map(line=>JSON.parse(line)):[];
}

// A Linux input event path can be reused after unplug. Bind to the USB enumeration too.
async function usbInstance(key){
  const matches=(await probeUsb()).filter(device=>modelKey(device)===key);
  check(matches.length===1&&matches[0].instance);
  return matches[0].instance;
}

function list(paths,prefix,pattern,max){
  check(Array.isArray(paths)&&paths.length<=max&&new Set(paths).size===paths.length);
  for(const p of paths)check(typeof p==='string'&&p.startsWith(prefix)&&pattern.test(p.slice(prefix.length)));
  return paths;
}

export function createRatbag({platform=process.platform,run=busctl,instance=usbInstance}={}){
  const seen=new Map(), snapshots=new Map();
  let epoch=0, busy=false;
  function clear(){epoch++;seen.clear();snapshots.clear()}

  async function daemonOwner(generation,activate=false){
    async function dbus(method,signature,...args){
      check(epoch===generation);
      const [reply]=await run(['call','org.freedesktop.DBus','/org/freedesktop/DBus',
        'org.freedesktop.DBus',method,signature,...args]);
      check(epoch===generation&&reply);
      return reply;
    }
    if(activate){
      const present=await dbus('NameHasOwner','s',service);
      check(present.type==='b'&&typeof present.data?.[0]==='boolean');
      if(!present.data[0]){
        const started=await dbus('StartServiceByName','su',service,'0');
        check(started.type==='u'&&[1,2].includes(started.data?.[0]));
      }
    }
    const result=await dbus('GetNameOwner','s',service);
    const owner=result.data?.[0];
    check(result.type==='s'&&typeof owner==='string'&&/^:\d+\.\d+$/.test(owner));
    // Upstream ratbagd.service runs as root. Pin subsequent calls to this unique bus owner.
    const user=await dbus('GetConnectionUnixUser','s',owner);
    check(user.type==='u'&&same(user.data,[0]));
    return owner;
  }

  async function activate(){
    if(platform!=='linux'||busy)return false;
    busy=true;
    try{await daemonOwner(epoch,true);return true}
    catch{return false}
    finally{busy=false}
  }

  async function operation(device,change){
    if(platform!=='linux'||busy)return change?false:[];
    busy=true;
    const generation=epoch, deadline=Date.now()+6500;
    let key;
    try{
      key=modelKey(device);
      const usb=await instance(key);
      check(usb&&(!device.instance||device.instance===usb));
      const valid=()=>check(generation===epoch&&Date.now()<deadline);
      async function send(...args){
        valid();
        const reply=await run(args);
        valid();
        return reply;
      }
      const owner=await daemonOwner(generation);
      async function read(path,kind,fields){
        const result=await send('get-property',owner,path,service+'.'+kind,...Object.keys(fields));
        check(result.length===Object.keys(fields).length);
        return Object.values(fields).map((type,i)=>{
          check(result[i]?.type===type);
          return result[i].data;
        });
      }
      async function locate(){
        const [paths]=await read(root,'Manager',{Devices:'ao'});
        const candidates=await Promise.all(list(paths,root+'/device/',/^[A-Za-z0-9_]{1,100}$/,32).map(async path=>{
          const [model]=await read(path,'Device',{Model:'s'});
          check(typeof model==='string');
          return {path,model};
        }));
        const matches=candidates.filter(d=>new RegExp('^usb:'+key+':\\d+$','i').test(d.model));
        check(matches.length===1);
        const {path,model}=matches[0], sys=path.split('/').at(-1);
        const [profiles]=await read(path,'Device',{Profiles:'ao'});
        const states=await Promise.all(list(profiles,root+'/profile/'+sys+'/',/^p\d+$/,16).map(async profile=>{
          const [active,dirty]=await read(profile,'Profile',{IsActive:'b',IsDirty:'b'});
          check(typeof active==='boolean'&&typeof dirty==='boolean');
          return {profile,active,dirty};
        }));
        const active=states.filter(x=>x.active);
        check(active.length===1&&states.every(x=>x.active||!x.dirty));
        const {profile,dirty}=active[0];
        const [leds]=await read(profile,'Profile',{Leds:'ao'});
        const prefix=root+'/led/'+sys+'/'+profile.split('/').at(-1)+'/';
        list(leds,prefix,/^l\d+$/,16);
        check(await instance(key)===usb);
        return {token:JSON.stringify([usb,owner,path,model,profile,leds]),path,dirty,leds};
      }
      async function led(path){
        const [zone,depth,allowed,mode,rgb]=await read(path,'Led',{Index:'u',ColorDepth:'u',Modes:'au',Mode:'u',Color:'(uuu)'});
        check(Number.isInteger(zone)&&zone>=0&&zone<16&&path.endsWith('/l'+zone));
        if(depth!==rgb888||!Array.isArray(allowed)||!allowed.includes(on)||!allowed.includes(mode)||
           !Number.isInteger(mode)||!modes[mode]||!Array.isArray(rgb)||rgb.length!==3||
           !rgb.every(v=>Number.isInteger(v)&&v>=0&&v<=255))return null;
        return {zone,mode,rgb,allowed};
      }
      const current=await locate();
      check(!current.dirty);
      if(!change){
        const entries=(await Promise.all(current.leds.map(led))).filter(Boolean);
        valid();
        if(seen.size>=64&&!seen.has(key))throw new Error();
        seen.set(key,{token:current.token,entries});
        // Only a clean read can reconcile an accepted, slow Commit. Discard
        // stale snapshots permanently, even if another tool later sets the same RGB.
        for(const [id,saved] of snapshots){
          if(id.startsWith(key+':')&&(saved.token!==current.token||
            !entries.some(item=>same(saved.applied,item))))snapshots.delete(id);
        }
        return entries.map(item=>{
          const saved=snapshots.get(key+':'+item.zone);
          return {zone:item.zone,name:'Светодиод '+(item.zone+1),mode:modes[item.mode],
            color:'#'+Buffer.from(item.rgb).toString('hex').toUpperCase(),
            canRestore:saved?.token===current.token&&same(saved.applied,item)};
        });
      }

      const {zone,color}=change, selection=seen.get(key);
      check(selection?.token===current.token);
      const path=current.leds.find(p=>p.endsWith('/l'+zone));
      check(path);
      const before=await led(path);
      check(before&&same(before,selection.entries.find(item=>item.zone===zone)));
      const snapshotKey=key+':'+zone, saved=snapshots.get(snapshotKey);
      const undo=saved?.token===current.token&&same(saved.applied,before);
      const restore=color==='restore';
      check(!restore||undo);
      const desired=restore?saved.original:{zone,mode:on,rgb:[...Buffer.from(color.slice(1),'hex')],allowed:before.allowed};
      if(same(desired,before))return true;

      const guard=async()=>{
        valid();
        check(await change.canWrite());
        check(await instance(key)===usb);
        valid();
      };
      async function set(field,type,...values){
        await guard();
        await send('set-property',owner,path,service+'.Led',field,type,...values.map(String));
      }
      if(!same(before.rgb,desired.rgb))await set('Color','(uuu)',...desired.rgb);
      if(before.mode!==desired.mode)await set('Mode','u',desired.mode);
      const staged=await locate();
      check(staged.token===current.token&&staged.dirty&&same(await led(path),desired));
      await guard();
      valid();
      const [result]=await run(['call',owner,current.path,service+'.Device','Commit']);
      check(generation===epoch&&result?.type==='u'&&same(result.data,[0]));
      // Save the original as soon as the driver accepts the request, even
      // if the reply crossed our deadline. Recovery still needs a clean,
      // matching profile and LED. Never retry a write on a read timeout.
      const original=undo?saved.original:before;
      if(!restore&&!same(original,desired))snapshots.set(snapshotKey,{token:current.token,original,applied:desired});
      valid();
      for(let attempt=0;attempt<5;attempt++){
        await delay(50);
        const after=await locate();
        check(after.token===current.token);
        if(after.dirty)continue;
        if(!same(await led(path),desired)){
          snapshots.delete(snapshotKey);
          return false;
        }
        await guard();
        if(restore||same(original,desired))snapshots.delete(snapshotKey);
        selection.entries=selection.entries.map(item=>item.zone===zone?desired:item);
        return true;
      }
      return false;
    }catch{
      if(key&&generation===epoch)seen.delete(key);
      return change?false:[];
    }finally{busy=false}
  }

  return {
    activate,
    inspect:device=>operation(device),
    async apply(device,zone,color,canWrite=()=>true){
      if(!Number.isInteger(zone)||zone<0||zone>=16||typeof color!=='string'||
         (color!=='restore'&&!/^#[\da-f]{6}$/i.test(color)))return false;
      return operation(device,{zone,color,canWrite});
    },
    clear
  };
}
