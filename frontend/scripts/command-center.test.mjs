import {test} from 'node:test';
import assert from 'node:assert/strict';
import {commandCatalog, commandPresets, targetSession} from '../packages/ui/src/commands/catalog.ts';
import {commandForm} from '../packages/ui/src/commands/arguments.ts';
import {prepareDispatch} from '../packages/ui/src/commands/dispatch.ts';

const field = (name, clrType='System.String', fallback) => ({name, clrType, default:fallback});
const command = (id, parameters=[], tags=[]) => ({id, displayName:id, parameters, tags});
const session = targetSession('owner','A','connection-1');
const info = command('system.info');
const change = command('rgb.set',[field('color')]);
const report = {session, items:[info, change]};
const online = {targetId:'A', session, online:true, busy:false, loading:false, error:'', supported:true, approval:''};
const args = commandForm(change.parameters,{},'#8B5CF6').args;

test('catalog keeps order, agent metadata and fallback fields without changing the source',()=>{
  const base = [info, change, command('power.read')];
  const station = {...command('rgb.set'), displayName:'LED'};
  const {commands,availableIds} = commandCatalog(base,{session,items:[station,command('audio.devices')]},session);
  assert.deepEqual(commands.map(c=>c.id),['system.info','rgb.set','power.read','audio.devices']);
  assert.deepEqual([...availableIds],['rgb.set','audio.devices']);
  assert.equal(commands[1].displayName,'LED');
  assert.deepEqual(commands[1].parameters,change.parameters);
  assert.deepEqual(station.parameters,[]);
  assert.equal(change.displayName,'rgb.set');
});

test('a late capability report cannot enable a different account, station or connection',()=>{
  for (const other of [targetSession('other','A','connection-1'), targetSession('owner','B','connection-1'),
                        targetSession('owner','A','connection-2')]){
    const {commands,availableIds} = commandCatalog([info],report,other);
    assert.deepEqual(commands,[info]);
    assert.equal(availableIds.size,0);
  }
  assert.equal(commandCatalog([info],null,session).availableIds.size,0);
});

test('automation stays out of quick commands, including saved and station-only entries',()=>{
  for (const id of ['Automation.play',' automation.play','AUTOMATION.PLAY','automation.play ','   ']){
    assert.deepEqual(commandCatalog([command(id)],{session,items:[command(id)]},session).commands,[]);
    assert.equal(commandPresets([{id:'blocked',name:'test',data:{commandId:id}}]).some(p=>p.id==='blocked'),false);
  }
  const auto = command('automation.play');
  const {commands,availableIds} = commandCatalog([auto],{session,items:[auto,info]},session);
  assert.deepEqual(commands,[info]);
  assert.deepEqual([...availableIds],['system.info']);
  const rows = [null, {}, {commandId:9}, {commandId:'system.info',rawArgs:3}, {commandId:auto.id},
                {commandId:'system.info',rawArgs:''}].map((data,index)=>({id:String(index),data}));
  const saved = commandPresets(rows).filter(x=>/^\d+$/.test(x.id));
  assert.deepEqual(saved.map(x=>x.id),['5']);
  assert.equal(prepareDispatch({...online,command:undefined,args}).request,null);
});

test('only the dedicated station lighting controls may submit an RGB change',()=>{
  const ids=['rgb.set','RGB.SET','Rgb.Set',' rgb.set','rgb.set '];
  const rows=ids.map((commandId,index)=>({id:String(index),name:'legacy',data:{commandId,rawArgs:'#ABCDEF'}}));
  const presets=commandPresets(rows);
  assert.deepEqual(presets,commandPresets([]));
  assert.ok(presets.some(item=>item.commandId==='rgb.status'));
  const items=ids.map(id=>command(id));
  const {commands,availableIds}=commandCatalog(items,{session,items},session);
  assert.deepEqual([...availableIds],['rgb.set']);
  assert.deepEqual(commands.map(item=>item.id),['rgb.set']);
  const pending=prepareDispatch({...online,command:commands[0],args});
  assert.equal(pending.needsConfirm,true);
  assert.equal(pending.request,null);
});

test('no fields and single fields preserve the raw wire representation',()=>{
  assert.deepEqual(commandForm([],{}).args,{namedArgs:{},rawArgs:''});
  assert.deepEqual(commandForm([],{},'legacy').args,{namedArgs:{},rawArgs:'legacy'});
  assert.deepEqual(commandForm([field('count','System.Int32')],{},'007').args,
    {namedArgs:{count:7},rawArgs:'007'});
  assert.deepEqual(commandForm(change.parameters,{color:'#ABCABC'},'#8B5CF6').args,
    {namedArgs:{color:'#ABCABC'},rawArgs:'#ABCABC'});
});

test('a multi-field preset uses the same typed arguments for display, approval and dispatch',()=>{
  const fields = [field('count','System.Int32'),field('enabled','System.Boolean'),field('profile'),
                  field('ratio','System.Double','1.25'),field('optional')];
  const raw = JSON.stringify({count:0,enabled:false,profile:{name:'A'},unknown:'ignored'});
  const form = commandForm(fields,{},raw);
  assert.deepEqual(form.inputs.map(input=>input.value),['0','false','{"name":"A"}','1.25','']);
  const namedArgs = {count:0,enabled:false,profile:'{"name":"A"}',ratio:1.25};
  assert.deepEqual(form.args,{rawArgs:JSON.stringify(namedArgs),namedArgs});
  assert.deepEqual(commandForm(fields,{count:'3',ratio:''},raw).args.namedArgs,
    {count:3,enabled:false,profile:'{"name":"A"}'});
});

test('reject malformed multi-field presets and non-finite numbers without silently running defaults',()=>{
  const fields = [field('count','System.Int32','1'),field('flag','System.Boolean','false')];
  for(const raw of ['','not json','false','null','"foo"','[]','{"flag":"no"}','{"flag":1}','{"count":1.25}','{"count":" "}','{"count":"bad"}','{"count":"1e999"}']){
    assert.equal(commandForm(fields,{},raw).args,null);
  }
  assert.deepEqual(commandForm(fields,{}).args.namedArgs,{count:1,flag:false});
});

test('catalog approval survives an agent report missing the tag',()=>{
  const constrained = command('vendor.write',[],['approval-required']);
  const {commands} = commandCatalog([constrained], {session,items:[command('vendor.write')]}, session);
  const plan = prepareDispatch({...online,command:commands[0],args});
  assert.equal(plan.needsConfirm,true);
  assert.equal(plan.request,null);
});

test('only approval for this exact session, command and arguments enables dispatch',()=>{
  const pending = {...online, command:change, args};
  const {approvalKey,request} = prepareDispatch(pending);
  assert.equal(request,null);
  const approved = {...pending,approval:approvalKey};
  assert.deepEqual(prepareDispatch(approved).request,
    {targetId:'A',commandId:'rgb.set',rawArgs:'#8B5CF6',namedArgs:{color:'#8B5CF6'},timeoutSeconds:45,confirmedByHuman:true});
  for(const changed of [{targetId:'B'},{session:targetSession('owner','A','connection-2')},
    {command:command('app.launch')},{args:commandForm(change.parameters,{},'#ffffff').args},{args:null}]){
    assert.equal(prepareDispatch({...approved,...changed}).request,null);
  }
});

test('the submit guard and button share one dispatch decision',()=>{
  const state = {...online,command:info,args:commandForm([],{}).args};
  assert.equal(prepareDispatch(state).request.confirmedByHuman,false);
  for(const blocked of [{online:false},{targetId:''},{error:'offline'},{busy:true},{loading:true},{supported:false}]){
    assert.equal(prepareDispatch({...state,...blocked}).request,null);
  }
});
