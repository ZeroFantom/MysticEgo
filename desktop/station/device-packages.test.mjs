import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createDevicePackages} from './device-packages.mjs';

const helper=fileURLToPath(new URL('../native/device_packages.py',import.meta.url));
function linuxFixture({names='ps',available=['piper','ratbagd','solaar'],fail=false,files=[]}={}){
  const calls=[];
  const packages=createDevicePackages({platform:'linux',exists:async file=>files.includes(file),
    run:async(file,args,options)=>{
      calls.push({file,args,options});
      if(file==='/usr/bin/ps')return {stdout:names};
      if(file!=='/usr/bin/python3'||args[2]!==helper)throw new Error('unexpected command');
      if(args.at(-1)==='available')return {stdout:JSON.stringify(available)};
      if(fail)throw new Error('private details');
      if(args.at(-1)==='piper')files.push('/usr/bin/piper','/usr/bin/ratbagd');
      return {stdout:'true'};
    }});
  return {...packages,calls};
}

test('Linux capabilities are separate from binary or process presence. Never pass arbitrary input.',async()=>{
  const api=linuxFixture({names:'ps\nOpenRGB\nunknown',files:['/usr/bin/solaar'],available:['solaar','openrgb','ratbagd','malicious']});
  assert.deepEqual(await api.inspect(),{installed:['solaar'],running:['openrgb'],canInstall:[]});
  const count=api.calls.length;
  for(const id of ['constructor','__proto__','ghub','ratbagd; reboot','/tmp/tool',{},[],null]){
    assert.equal(await api.install(id),false);
  }
  assert.equal(api.calls.length,count);
  assert.equal(await api.install('openrgb'),false);
  assert.equal(await api.install('ratbagd'),false);
  assert.equal(await api.install('solaar'),false);
  assert.deepEqual(api.calls.filter(c=>c.file.endsWith('python3')).map(c=>c.args.at(-1)),['available']);
});

test('Linux checks both Piper and its service after one operation, never reinstalls',async()=>{
  const api=linuxFixture();
  assert.equal(await api.install('piper'),true);
  assert.equal(await api.install('piper'),false);
  assert.deepEqual(api.calls.filter(c=>c.args.at(-1)==='piper').map(c=>c.args),[['-I','-B',helper,'piper']]);
  for(const {file,options} of api.calls){
    assert.ok(['/usr/bin/ps','/usr/bin/python3'].includes(file));
    assert.equal(options.shell,false);
    assert.deepEqual(options.env,{PATH:'/usr/bin:/bin',LC_ALL:'C.UTF-8'});
  }
});

test('Linux denies missing process information, interrupted requests, OS refusal and false success',async()=>{
  assert.equal(await linuxFixture({names:''}).install('ratbagd'),false);
  assert.deepEqual((await linuxFixture({names:'',files:['/usr/bin/ratbagd']}).inspect()).installed,[]);
  assert.equal(await linuxFixture({fail:true}).install('ratbagd'),false);
  assert.equal(await linuxFixture().install('ratbagd'),false);
  const api=linuxFixture();
  await assert.rejects(api.install('ratbagd',{signal:AbortSignal.abort()}),{name:'AbortError'});
  assert.equal(api.calls.length,0);
});

const winget=String.raw`C:\Program Files\WindowsApps\Microsoft.DesktopAppInstaller_1.28.1234.0_x64__8wekyb3d8bbwe\winget.exe`;
function winFixture(probe={},source={}){
  const data={installed:[],running:[],vc:true,pawn:false,winget,...probe};
  const calls=[];
  const packages=createDevicePackages({platform:'win32',arch:'x64',env:{SystemRoot:'C:\\Windows'},
    run:async(file,args,options)=>{
      calls.push({file,args,options});
      if(file.endsWith('powershell.exe'))return {stdout:JSON.stringify(data)};
      if(file!==winget)throw Error('wrong binary');
      if(args[0]==='source')return {stdout:JSON.stringify({
        Name:'winget',Arg:'https://cdn.winget.microsoft.com/cache',Type:'Microsoft.PreIndexed.Package',
        Identifier:'Microsoft.Winget.Source_8wekyb3d8bbwe',TrustLevel:['Trusted','StoreOrigin'],...source})};
      if(args[0]==='install'){data.installed=['ghub'];return {stdout:'done'}}
      throw Error('wrong command');
    }});
  return {...packages,calls};
}

test('Windows rejects aliases, changed sources, missing prerequisites and controller conflicts',async()=>{
  for(const api of [winFixture({winget:'C:\\Users\\Test\\winget.exe'}),winFixture({}, {Arg:'https://other.invalid'}),
    winFixture({}, {TrustLevel:[]}),winFixture({}, {Identifier:'other'})]){
    assert.equal(await api.install('ghub'),false);
    assert.equal(api.calls.some(c=>c.args[0]==='install'),false);
  }
  assert.deepEqual(await winFixture({installed:['msicenter'],running:['ghub']}).inspect(),
    {installed:['msicenter'],running:['ghub'],canInstall:[]});
  assert.deepEqual((await winFixture({vc:false}).inspect()).canInstall,['msicenter']);
  assert.deepEqual((await winFixture({running:['openrgb']}).inspect()).canInstall,[]);
  assert.deepEqual((await winFixture({pawn:true}).inspect()).canInstall,['ghub','msicenter','openrgb']);
});

test('Windows requests the pinned interactive wizard, no agreements, drivers or upgrades',async()=>{
  const api=winFixture();
  assert.equal(await api.install('openrgb'),false);
  assert.equal(await api.install('ghub'),true);
  assert.equal(await api.install('ghub'),false);
  const installs=api.calls.filter(c=>c.args[0]==='install');
  assert.equal(installs.length,1);
  assert.equal(installs[0].file,winget);
  assert.deepEqual(installs[0].args,['install','--id','Logitech.GHUB','--exact','--source','winget',
    '--version','2026.8.1032159','--interactive','--disable-interactivity','--skip-dependencies','--no-upgrade']);
  assert.equal(installs[0].options.shell,false);
});

test('APT and PackageKit policy rejects unsafe dependencies before real transaction',{skip:process.platform!=='linux'},()=>{
  // The fake bus never starts a service or accesses host APT state.
  execFileSync('/usr/bin/python3',['-I','-B','-c',String.raw`
import runpy, sys
from types import SimpleNamespace as S
p=runpy.run_path(sys.argv[1])
origin=S(trusted=True,site="ru.archive.ubuntu.com",origin="Ubuntu",archive="resolute",component="universe")
version=S(version="0.18",architecture="amd64",downloadable=True,origins=[origin])
cache={name:S(is_installed=False,candidate=version) for name in ("piper","ratbagd","libevdev","openrgb")}
handle=p["handle"]
def run(name): return handle(name,"ubuntu",cache,None)
assert run("available")==["ratbagd","piper","openrgb"]
package=lambda name:name+";0.18;amd64;ubuntu-resolute-universe"
dep=package("libevdev")
events=[]
changes=[(12,package("ratbagd").replace(";ubuntu-",";+manual:ubuntu-"),""),(65548,dep,"")]
def transaction(bus,ids,flags):
    events.append((ids,flags))
    return changes
handle.__globals__["transaction"]=transaction
assert run("ratbagd") and events==[([package("ratbagd")],6),([package("ratbagd")],2)]
events.clear()
assert not run("piper") and len(events)==1
for action,id in ((13,dep),(11,dep),(12,package("openrgb")),(12,dep.replace("0.18","0.1")),(12,dep.replace("ubuntu","other"))):
    events.clear()
    changes.append((action,id,""))
    assert not run("ratbagd") and len(events)==1
    changes.pop()
origin.trusted=False
assert not run("available")
origin.trusted=True
origin.site="archive.ubuntu.com.attacker.invalid"
assert not run("available")
`,helper]);
});

test('PackageKit transport cancels key or licence prompts, never retries without trust',{skip:process.platform!=='linux'},()=>{
  execFileSync('/usr/bin/python3',['-I','-B','-c',String.raw`
import runpy,sys
from gi.repository import GLib
p=runpy.run_path(sys.argv[1])
class FakeBus:
    def __init__(self,result): self.result=result;self.calls=[]
    def signal_subscribe(self,*a): self.receive=a[-1];return 1
    def signal_unsubscribe(self,id): pass
    def call_sync(self,service,path,interface,method,args,*unused):
        self.calls.append(method)
        if method=="CreateTransaction": return GLib.Variant("(o)",("/test",))
        if method=="InstallPackages":
            assert args.unpack()==(2,["ratbagd;0.18;amd64;debian-stable-main"])
            GLib.idle_add(self.receive,None,None,None,None,self.result,GLib.Variant("(uu)",(1,0)))
for result in ("RepoSignatureRequired","EulaRequired","ErrorCode","Finished"):
    bus=FakeBus(result)
    try:
        p["transaction"](bus,["ratbagd;0.18;amd64;debian-stable-main"],2)
        assert result=="Finished"
    except RuntimeError:
        assert result!="Finished"
    assert bus.calls==["CreateTransaction","SetHints","InstallPackages"]+([] if result=="Finished" else ["Cancel"])
`,helper],{timeout:5000});
});
