import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {probeUsb} from './device-probe.mjs';

async function fixture(t){
  const sysfs=await mkdtemp(join(tmpdir(),'audit-usb-'));
  t.after(()=>rm(sysfs,{recursive:true,force:true}));
  return {
    sysfs,
    probe:()=>probeUsb({platform:'linux',sysfs,run:()=>assert.fail('Unexpected process')}),
    async add(port,fields){
      const directory=join(sysfs,port);
      await mkdir(directory);
      for(const [name,value] of Object.entries(fields))await writeFile(join(directory,name),value+'\n');
      return directory;
    }
  };
}
const hero={idVendor:'046D',idProduct:'C08B',bcdDevice:'2A00',busnum:'001',devnum:'007'};
const error={message:'Не удалось получить полный список USB-устройств.'};

test('Linux lists physical USB nodes only, preserving a pair with the same VID/PID',async t=>{
  const {add,probe}=await fixture(t);
  await add('usb1',{});
  // NTFS reserves colons for alternate streams. Exercise the exact interface name on Linux.
  await add(process.platform==='win32'?'1-1_interface':'1-1:1.0',hero);
  await add('1-1',{...hero,product:'G502 SE HERO Gaming Mouse',serial:'PRIVATE'});
  await add('1-2.4',{...hero,devnum:'009',product:'G502 SE HERO Gaming Mouse S/N PRIVATE'});
  await add('3-1',{idVendor:'1462',idProduct:'aBcD',product:'Owner /home/PRIVATE'});
  const devices=(await probe()).sort((a,b)=>a.instance.localeCompare(b.instance));
  assert.deepEqual(devices,[
    {vid:'1462',pid:'abcd',revision:'',name:'USB 1462:abcd',instance:''},
    {vid:'046d',pid:'c08b',revision:'2a00',name:'Logitech G502 SE HERO',instance:'1:7'},
    {vid:'046d',pid:'c08b',revision:'2a00',name:'Logitech G502 HERO / SE HERO',instance:'1:9'}
  ]);
});

test('Linux never caches a previous connection across disconnect and reconnect',async t=>{
  const {add,probe}=await fixture(t);
  const old=await add('1-4',hero);
  const before=await probe();
  await rm(old,{recursive:true});
  assert.deepEqual(await probe(),[]);
  await add('1-4',{...hero,devnum:'012'});
  assert.deepEqual(await probe(),[{...before[0],instance:'1:12'}]);
  assert.equal(before[0].instance,'1:7');
});

test('Linux distinguishes an empty bus, absent sysfs and an incomplete snapshot without disclosing paths',async t=>{
  const {add,probe,sysfs}=await fixture(t);
  assert.deepEqual(await probe(),[]);
  await assert.rejects(probeUsb({platform:'linux',sysfs:join(sysfs,'PRIVATE')}),error);
  await add('1-3',hero);
  const broken=await add('1-4',{idVendor:'046d'});
  await assert.rejects(probe(),error);
  await writeFile(join(broken,'idProduct'),'c08b-PRIVATE');
  await assert.rejects(probe(),error);
  await writeFile(join(broken,'idProduct'),'c08b'+' '.repeat(512));
  await assert.rejects(probe(),error);
});

test('Linux follows the sysfs device link but never a serial or redirected attribute',{skip:process.platform==='win32'},async t=>{
  const {sysfs,add,probe}=await fixture(t);
  const dir=await add('usb-device',{...hero,product:'Logitech G502 SE HERO'});
  await symlink(dir,join(sysfs,'1-2'));
  await symlink('idProduct',join(dir,'serial'));
  assert.equal((await probe())[0].instance,'1:7');
  await rm(join(dir,'idVendor'));
  await symlink('idProduct',join(dir,'idVendor'));
  await assert.rejects(probe(),error);
});

const windows=run=>probeUsb({platform:'win32',env:{SystemRoot:'C:\\Windows'},run});
test('Windows uses only the system PowerShell with a bounded read-only command',async()=>{
  let called=0;
  const rows=await windows(async(file,args,options)=>{
    called++;
    assert.equal(file,'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    assert.deepEqual(args.slice(0,-1),['-NoLogo','-NoProfile','-NonInteractive','-Command']);
    assert.match(args.at(-1),/Get-CimInstance -ClassName Win32_PnPEntity/);
    assert.match(args.at(-1),/Present = TRUE/);
    assert.doesNotMatch(args.at(-1),/InstanceId|SerialNumber|FriendlyName|Invoke-Expression|ExecutionPolicy|Set-Item/i);
    assert.equal(options.env.PSModulePath,'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules');
    assert.equal(options.shell,false);
    assert.equal(options.windowsHide,true);
    assert.ok(options.timeout>0&&options.timeout<10000);
    assert.ok(options.maxBuffer>0&&options.maxBuffer<=65536);
    return {stdout:JSON.stringify([
      {vid:'046D',pid:'C08B',revision:'AB12',se:true,InstanceId:'PRIVATE'},
      {vid:'046D',pid:'C08B',revision:'AB12',se:true,name:'PRIVATE',instance:'PRIVATE'},
      {vid:'1462',pid:'00CD',revision:'PRIVATE',name:'PRIVATE',serial:'PRIVATE'}
    ])};
  });
  assert.equal(called,1);
  assert.deepEqual(rows.slice(0,2),Array(2).fill({vid:'046d',pid:'c08b',revision:'ab12',name:'Logitech G502 SE HERO',instance:''}));
  assert.deepEqual(rows[2],{vid:'1462',pid:'00cd',revision:'',name:'USB 1462:00cd',instance:''});
});

test('Windows: no devices is distinct from access denied, truncated JSON or excessive rows',async()=>{
  assert.deepEqual(await windows(async()=>({stdout:'[]\r\n'})),[]);
  await assert.rejects(windows(async()=>{throw Error('denied: C:\\Users\\PRIVATE')}),error);
  for(const stdout of ['', 'null','[{}]', '{"vid":"0001"}','[{"vid":"PRIVATE","pid":"1234"}]',
    JSON.stringify(Array(257).fill({vid:'1234',pid:'5678'}))]){
    await assert.rejects(windows(async()=>({stdout})),error);
  }
  await assert.rejects(probeUsb({platform:'win32',env:{},run:()=>assert.fail('No SystemRoot')}),error);
  await assert.rejects(probeUsb({platform:'darwin'}),/недоступна/);
});
