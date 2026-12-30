import test from 'node:test';
import assert from 'node:assert/strict';
import {createRatbag} from './ratbag-led.mjs';

const mouse={vid:'046D',pid:'c08b',instance:'2:4'};
const root='/org/freedesktop/ratbag1', service='org.freedesktop.ratbag1';
const device=root+'/device/event23',profile=root+'/profile/event23/p2';
const target=root+'/led/event23/p2/l1';
function fixture(){
  const state={owner:':1.71',instance:'2:4',mode:3,rgb:[12,34,56],dirty:false,commits:0,writes:[],pendingReads:0};
  const reply=(type,data)=>({type,data});
  async function run([operation,owner,path,iface,field,...args]){
    if(field==='GetNameOwner')return [reply('s',[state.owner])];
    if(field==='GetConnectionUnixUser')return [reply('u',[0])];
    assert.equal(owner,state.owner);
    if(operation==='set-property'){
      state.writes.push({path,field,args});
      if(path!==target||iface!==service+'.Led')throw Error('wrong LED');
      if(field==='Mode'&&args[0]==='u')state.mode=Number(args[1]);
      else if(field==='Color'&&args[0]==='(uuu)')state.rgb=args.slice(1).map(Number);
      else throw Error('unexpected property');
      state.dirty=true;
      if(state.unplug)state.instance='2:5';
      return [];
    }
    if(operation==='call'){
      assert.deepEqual([path,iface,field],[device,service+'.Device','Commit']);
      state.commits++;
      state.dirty=false;
      if(state.reject)state.rgb=[1,1,1];
      state.pendingReads=state.pending??0;
      state.onCommit?.();
      return [reply('u',[state.status??0])];
    }
    assert.equal(operation,'get-property');
    const active=path===profile;
    const delayed=active&&[field,...args].includes('IsDirty')&&state.pendingReads>0;
    if(delayed)state.pendingReads--;
    const values={
      Devices:reply('ao',[device,root+'/device/event99']),
      Model:reply('s',path===device||state.duplicate?'usb:046d:c08b:123':'usb:046d:c08b1:123'),
      Profiles:reply('ao',[profile,root+'/profile/event23/p1']),
      IsActive:reply('b',active),
      IsDirty:reply('b',active?state.dirty||delayed:!!state.otherDirty),
      Leds:reply('ao',[root+'/led/event23/p2/l0',target]),
      Index:reply('u',path===target?1:0),ColorDepth:reply('u',path===target?1:0),
      Modes:reply('au',state.unsupported?[0,3]:[0,1,2,3]),
      Mode:reply('u',state.mode),Color:reply('(uuu)',state.rgb)
    };
    return [field,...args].map(name=>values[name]);
  }
  return {state,adapter:createRatbag({platform:'linux',run,instance:()=>state.instance})};
}

test('only the selected RGB888 LED is changed and its initial mode and color can be restored',async()=>{
  const {state,adapter}=fixture();
  assert.deepEqual(await adapter.inspect(mouse),[{zone:1,name:'Светодиод 2',mode:'breathing',color:'#0C2238',canRestore:false}]);
  state.pending=2;
  assert.equal(await adapter.apply(mouse,1,'#C08001'),true);
  assert.deepEqual([state.mode,state.rgb],[1,[192,128,1]]);
  assert.equal((await adapter.inspect(mouse))[0].canRestore,true);
  assert.equal(await adapter.apply(mouse,1,'#ABCDEF'),true);
  assert.equal(await adapter.apply(mouse,1,'restore'),true);
  assert.deepEqual([state.mode,state.rgb,state.commits],[3,[12,34,56],3]);
  assert.ok(state.writes.every(x=>x.path===target));
  assert.equal((await adapter.inspect(mouse))[0].canRestore,false);
});

test('late Commit retains the original LED until a matching clean read allows manual restore',async()=>{
  const {state,adapter}=fixture();
  await adapter.inspect(mouse);
  state.pending=6;
  assert.equal(await adapter.apply(mouse,1,'#C08001'),false);
  assert.deepEqual([state.mode,state.rgb,state.commits],[1,[192,128,1],1]);
  assert.deepEqual(await adapter.inspect(mouse),[]);
  assert.equal((await adapter.inspect(mouse))[0].canRestore,true);
  assert.equal(state.commits,1);
  state.pending=0;
  assert.equal(await adapter.apply(mouse,1,'restore'),true);
  assert.deepEqual([state.mode,state.rgb,state.commits],[3,[12,34,56],2]);
  assert.equal((await adapter.inspect(mouse))[0].canRestore,false);
});

test('a refused Commit or logout while awaiting its reply cannot create a recovery entry',async()=>{
  for(const logout of [false,true]){
    const {state,adapter}=fixture();
    await adapter.inspect(mouse);
    if(logout)state.onCommit=()=>adapter.clear();
    else state.status=1;
    assert.equal(await adapter.apply(mouse,1,'#C08001'),false);
    assert.equal((await adapter.inspect(mouse))[0].canRestore,false);
    assert.equal(state.commits,1);
  }
});

test('loss of controller availability blocks each property and Commit',async()=>{
  for(const permitted of [0,1,2]){
    const {state,adapter}=fixture();
    await adapter.inspect(mouse);
    let checks=0;
    assert.equal(await adapter.apply(mouse,1,'#C08001',async()=>++checks<=permitted),false);
    assert.equal(state.writes.length,permitted);
    assert.equal(state.commits,0);
  }
});

test('reject unsupported, duplicate, dirty, disconnected and changed devices without staging',async()=>{
  for(const change of [{otherDirty:true},{dirty:true},{duplicate:true},{owner:':1.99'},
    {instance:'2:5'},{unsupported:true},{mode:2},{rgb:[123,4,5]}]){
    const {state,adapter}=fixture();
    await adapter.inspect(mouse);
    Object.assign(state,change);
    assert.equal(await adapter.apply(mouse,1,'#000000'),false);
    assert.equal(state.writes.length,0);
  }
  const {state,adapter}=fixture();
  assert.deepEqual(await adapter.inspect({vid:'046d',pid:'0001'}),[]);
  assert.equal(await adapter.apply(mouse,1,'#000000'),false);
  await adapter.inspect(mouse);
  assert.equal(await adapter.apply(mouse,0,'#000000'),false);
  assert.equal(await adapter.apply(mouse,-1,'#ffffff'),false);
  assert.equal(await adapter.apply(mouse,1,'red'),false);
  assert.equal(state.writes.length,0);
});

test('disconnect after staging prevents commit, failed readback never claims success',async()=>{
  for(const flag of ['unplug','reject']){
    const {state,adapter}=fixture();
    await adapter.inspect(mouse);
    state[flag]=true;
    assert.equal(await adapter.apply(mouse,1,'#A020F0'),false);
    assert.equal(state.commits,flag==='unplug'?0:1);
  }
});

test('logout and external changes invalidate recovery',async()=>{
  for(const reset of [true,false]){
    const {state,adapter}=fixture();
    await adapter.inspect(mouse);
    assert.equal(await adapter.apply(mouse,1,'#F01213'),true);
    if(reset)adapter.clear();else state.rgb=[99,99,99];
    assert.equal((await adapter.inspect(mouse))[0].canRestore,false);
    state.rgb=[240,18,19];
    assert.equal((await adapter.inspect(mouse))[0].canRestore,false);
    assert.equal(await adapter.apply(mouse,1,'restore'),false);
    assert.equal(state.commits,1);
  }
});

test('only explicit activation can start the system service and its unique owner must be trusted',async()=>{
  let present=false,user=0,starts=0;
  async function run([operation,destination,path,iface,method,...args]){
    assert.equal(operation,'call');
    assert.equal(destination,'org.freedesktop.DBus');
    if(method==='NameHasOwner')return [{type:'b',data:[present]}];
    if(method==='StartServiceByName'){
      assert.deepEqual(args,['su',service,'0']);
      starts++;
      present=true;
      return [{type:'u',data:[1]}];
    }
    if(method==='GetNameOwner'&&present)return [{type:'s',data:[':1.55']}];
    if(method==='GetConnectionUnixUser'&&present){
      assert.deepEqual(args,['s',':1.55']);
      return [{type:'u',data:[user]}];
    }
    throw Error('unavailable');
  }
  const adapter=createRatbag({platform:'linux',run,instance:()=>mouse.instance});
  assert.deepEqual(await adapter.inspect(mouse),[]);
  assert.equal(starts,0);
  assert.equal(await adapter.activate(),true);
  assert.equal(await adapter.activate(),true);
  assert.equal(starts,1);
  user=1000;
  assert.equal(await adapter.activate(),false);
  assert.equal(starts,1);
});
