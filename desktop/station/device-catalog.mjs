import {createHmac,randomBytes} from 'node:crypto';

// Presence of software is never proof of a writable LED. See docs/audit-devices.md.
const providers={ratbagd:'ratbagd',piper:'Piper + ratbagd',openrgb:'OpenRGB',msicenter:'MSI Center',ghub:'Logitech G HUB'};
const models=new Map([
  ['046d:c08b',{linux:['ratbagd','piper','openrgb'],win32:['ghub','openrgb']}],
  ['0db0:0b30',{label:'MSI Vigor GK30',linux:['openrgb'],win32:['msicenter','openrgb']}],
  // GM11 detection exists upstream but is absent from our verified OpenRGB release.
  ['0db0:0d11',{label:'MSI Clutch GM11',win32:['msicenter']}]
]);
const identifier=d=>d.vid+':'+d.pid;
const outcome=reason=>({ok:reason==='ok',reason});

export function createDeviceCatalog({probe,packages,ratbag,active,authorize,confirm,platform=process.platform}){
  let salt=randomBytes(32),job=null,operation=null,epoch=0;
  const grants=new Map();
  const g502=d=>platform==='linux'&&identifier(d)==='046d:c08b';
  const key=(...parts)=>createHmac('sha256',salt).update(JSON.stringify(parts)).digest('hex').slice(0,32);
  const grantKey=(d,pkg)=>key('model',identifier(d),d.revision,pkg);
  const connected=(d,index)=>key('usb',identifier(d),d.revision,d.instance,index);
  const valid=(g,e)=>e===epoch&&Number.isSafeInteger(g)&&active(g);
  function clear(){
    epoch++;
    grants.clear();
    job?.abort();
    salt=randomBytes(32);
    ratbag.clear();
  }

  async function scan(g,e){
    const usb=await probe();
    if(!valid(g,e))throw Error();
    const counts=new Map();
    for(const d of usb)counts.set(identifier(d),(counts.get(identifier(d))||0)+1);
    const state=usb.some(d=>models.get(identifier(d))?.[platform])?await packages.inspect():null;
    const rows=[],indexes=new Map();
    for(const d of usb){
      if(!valid(g,e))throw Error();
      const id=identifier(d),model=models.get(id),options=model?.[platform]??[];
      const n=indexes.get(id)??0;
      indexes.set(id,n+1);
      const view={key:connected(d,n),label:model?.label??d.name,revision:d.revision,provider:'',
        alternatives:[],install:null,reason:'unsupported',zones:[]};
      rows.push({d,view});
      if(!options.length)continue;
      if(counts.get(id)>1){view.reason='ambiguous';continue}
      // Solaar can own HID++ LEDs independently of ratbagd's profile.
      // A process name is a reason to pause, not evidence of LED ownership.
      if(g502(d)&&state.running.includes('solaar')){view.reason='solaar';continue}
      const running=options.filter(p=>state.running.includes(p));
      const installed=options.filter(p=>state.installed.includes(p));
      const candidate=running[0]??installed[0]??options.find(p=>state.canInstall.includes(p));
      if(!candidate){view.reason='unavailable';continue}
      view.provider=providers[candidate];
      view.alternatives=options.filter(p=>p!==candidate).map(p=>providers[p]);
      if(new Set(running.map(p=>p==='piper'?'ratbagd':p)).size>1){view.reason='conflict';continue}
      if(!running.length&&!installed.length){
        view.install=candidate;
        view.reason='missing';
        continue;
      }
      view.reason='installed';
      if(platform!=='linux'||!['ratbagd','piper'].includes(candidate))continue;
      if(!d.instance){view.reason='unavailable';continue}
      if(!state.running.includes('ratbagd')){
        view.activate=state.installed.includes('ratbagd');
        view.reason='unavailable';
        continue;
      }
      view.zones=await ratbag.inspect(d);
      view.reason=view.zones.length?'ready':'undetected';
    }
    return rows;
  }
  function allowed(row,kind,args){
    if(!row)return false;
    const {view,d}=row;
    if(kind==='activate')return view.activate===true;
    if(kind==='install')return !!view.install&&args.packageId===view.install&&typeof args.automatic==='boolean'&&
      (!args.automatic||!!(platform==='linux'&&d.revision&&d.instance));
    const zone=view.zones.find(z=>z.zone===args.zone);
    return kind==='apply'&&!!zone&&typeof args.color==='string'&&
      (args.color==='restore'?zone.canRestore:/^#[0-9a-f]{6}$/i.test(args.color));
  }
  async function execute(g,kind,args,grant){
    if(job)return outcome('busy');
    const e=epoch,controller=new AbortController();
    job=controller;
    const current=()=>valid(g,e)&&!controller.signal.aborted&&(!grant||grants.get(grant.key)===grant);
    const find=async()=>(await scan(g,e)).find(x=>x.view.key===args.key);
    try{
      if(!current()||typeof args?.key!=='string'||!await authorize(g,'list',{current})||!current())return outcome('blocked');
      const row=await find();
      if(!current()||!allowed(row,kind,args))return outcome(row?'blocked':'changed');
      const {view,d}=row;
      const permit=await authorize(g,kind,{current,interactive:!grant});
      if(!current()||!permit||grant&&grant.permit!==permit)return outcome('blocked');
      operation={kind,permit};
      const verified=async()=>current()&&await authorize(g,kind,{current})===permit&&current();
      if(grant){
        if(grantKey(d,view.install)!==grant.key)return outcome('blocked');
      }else if(!await confirm({kind,view,args}))return outcome('cancelled');
      if(!await verified())return outcome('blocked');
      const checked=await find();
      if(!current()||!allowed(checked,kind,args)||view.provider!==checked.view.provider)return outcome('changed');
      if(!await verified())return outcome('blocked');
      const controllerAvailable=async()=>{
        if(!g502(d))return current();
        if(!current())return false;
        const state=await packages.inspect();
        if(!current()||state.running.includes('solaar')||state.running.includes('openrgb'))return false;
        if(kind==='install')return state.canInstall.includes(view.install)&&
          !state.running.includes('ratbagd')&&!state.running.includes('piper');
        return (kind==='apply'?state.running:state.installed).includes('ratbagd');
      };
      if(!await controllerAvailable())return outcome('changed');
      let ok;
      if(kind==='install'){
        // Keep watching the exact connection while an OS installer is awaiting approval.
        let checking=false;
        const watch=setInterval(async()=>{
          if(checking)return;
          checking=true;
          try{
            const matches=(await probe()).filter(item=>identifier(item)===identifier(d));
            if(!current()||matches.length!==1||connected(matches[0],0)!==view.key)controller.abort();
          }catch{controller.abort()}finally{checking=false}
        },1500);
        try{ok=await packages.install(view.install,{signal:controller.signal})}finally{clearInterval(watch)}
        if(!ok||!current())return outcome(current()?'failed':'changed');
        if(!await verified())return outcome('blocked');
        const after=await find();
        if(!current()||!after||after.view.install||after.view.provider!==view.provider||
            ['solaar','conflict','ambiguous','unsupported'].includes(after.view.reason))return outcome('changed');
        if(args.automatic&&!grant){
          const k=grantKey(d,view.install);
          grants.set(k,{key:k,permit,label:view.label+' · '+d.revision,provider:view.provider,last:view.key});
        }
      }else if(kind==='activate')ok=await ratbag.activate();
      else ok=await ratbag.apply(checked.d,args.zone,args.color,controllerAvailable);
      return outcome(!current()?'changed':ok?'ok':'failed');
    }catch{return outcome(current()?'failed':'changed')}
    finally{job=null;operation=null}
  }
  async function recheck(g){
    const e=epoch,selected=operation;
    const current=()=>valid(g,e);
    if(!current())return;
    if(selected){
      const permit=await authorize(g,selected.kind,{current});
      if(current()&&operation===selected&&permit!==selected.permit){clear();return}
    }
    const previous=[...grants.values()];
    if(!previous.length||!current())return;
    const permit=await authorize(g,'install',{current});
    if(!current())return;
    for(const grant of previous){
      if(grants.get(grant.key)===grant&&grant.permit!==permit)grants.delete(grant.key);
    }
  }
  async function list(g){
    const e=epoch;
    const denied={platform,devices:[],automatic:[],reason:'permissions'};
    if(!valid(g,e))return denied;
    try{
      const current=()=>valid(g,e);
      const read=await authorize(g,'list',{current});
      if(!read||!current()){
        if(current())clear();
        return denied;
      }
      if(grants.size&&!job)await recheck(g);
      if(!current())return denied;
      let rows=await scan(g,e);
      if(!valid(g,e))return denied;
      if(!job)for(const {d,view} of rows){
        if(!view.install)continue;
        const grant=grants.get(grantKey(d,view.install));
        if(!grant||view.key===grant.last)continue;
        grant.last=view.key;
        const result=await execute(g,'install',{key:view.key,packageId:view.install,automatic:true},grant);
        if(!result.ok)grants.delete(grant.key);
        if(!valid(g,e))return denied;
        rows=await scan(g,e);
        break;
      }
      if(!current()||await authorize(g,'list',{current})!==read||!current())return denied;
      return {platform,devices:rows.map(r=>r.view).sort((a,b)=>Number(a.reason==='unsupported')-Number(b.reason==='unsupported')),
        automatic:[...grants.values()].map(({key,label,provider})=>({key,label,provider}))};
    }catch{return denied}
  }
  return {list,clear,recheck,get active(){return !!job||grants.size>0},
    apply:(g,args)=>execute(g,'apply',args),install:(g,args)=>execute(g,'install',args),
    activate:(g,key)=>execute(g,'activate',{key}),
    revoke(g,k){
      if(!valid(g,epoch)||!grants.delete(k))return outcome('blocked');
      job?.abort();
      return outcome('ok');
    }};
}
