import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readRgbStatus,rgbSetArguments,commandGroups,commandLabel,requiresApproval,operationKey,scenarioFrom,canPlayScenario} from '../src/app/commandWorkspace.ts';
const item=id=>({id,displayName:id,description:'',category:'',tags:[]});
test('group and search by ID, localized title and category, excluding automation',()=>{const items=['system.info','rgb.set','network.interfaces','automation.play'].map(item);assert.deepEqual(commandGroups(items,'',x=>x).map(g=>g.category),['system','network','rgb']);assert.equal(commandGroups(items,'подсветка',x=>x)[0].commands[0].id,'rgb.set');assert.equal(commandLabel(item('system.info')),'Сведения о ПК');});
test('approval tracks exact target and arguments and honors capability tag',()=>{assert(requiresApproval(item('rgb.set')));assert(requiresApproval({...item('custom.read'),tags:['approval-required']}));assert(!requiresApproval(item('system.info')));assert.notEqual(operationKey('a','rgb.set',{color:'red'}),operationKey('a','rgb.set',{color:'blue'}));assert.notEqual(operationKey('a','rgb.set',{}),operationKey('b','rgb.set',{}));});
test('legacy recording and validation of visual draft',()=>{const s=scenarioFrom(JSON.stringify({targetProcess:'notepad',clicks:[{X:1,Y:2,AtMs:100,Button:'left'}]}));assert.deepEqual(s.clicks,[{x:1,y:2,atMs:100,button:'left'}]);assert.throws(()=>scenarioFrom(JSON.stringify({...s,clicks:[...s.clicks,{x:1,y:1,atMs:0,button:'left'}]})));assert.throws(()=>scenarioFrom(JSON.stringify({...s,clicks:[{x:null,y:1,atMs:0,button:'left'}]})));assert.throws(()=>scenarioFrom(JSON.stringify({...s,coordinateSpace:'unknown'})));});
test('execution refuses invalid delay, offline or too many or duplicated targets',()=>{const s=scenarioFrom('{"targetProcess":"notepad","clicks":[{"x":0,"y":0,"atMs":1000,"button":"left"}]}');assert(canPlayScenario(s,['a'],['a'],5));for(const [targets,online,delay] of [[[],['a'],5],[['a'],[],5],[['a','a'],['a'],5],[['a'],['a'],16],[['a'],['a'],-1],[['a'],['a'],1.5],[Array.from({length:11},(_,i)=>String(i)),Array.from({length:11},(_,i)=>String(i)),5]])assert(!canPlayScenario(s,targets,online,delay));assert(!canPlayScenario({...s,clicks:[{x:0,y:0,atMs:110000,button:'left'}]},['a'],['a'],1));});

const snapshot={
 available:true,installed:true,reason:null,
 devices:[{device:'session-A',name:'Keyboard',mode:'Direct',zones:[
  {zone:0,name:'Left',available:true,canRestore:false,reason:null},
  {zone:4,name:'Right',available:true,canRestore:true,reason:null},
  {zone:5,name:'Locked',available:false,canRestore:false,reason:'Locked'}
 ]}]
};
const selection={device:'session-A',zone:'0',color:'#aB01cd'};
test('RGB refuses legacy process-only, malformed and ambiguous inventories',()=>{
 assert.equal(readRgbStatus(snapshot),snapshot);
 for(const invalid of [null,{available:true,processes:1,controlImplemented:false},
  {...snapshot,devices:[null]}, {...snapshot,devices:[...snapshot.devices,...snapshot.devices]},
  ...[[-1],[0.2],[0,0],['0']].map(ids=>({...snapshot,devices:[{...snapshot.devices[0],zones:ids.map(zone=>({...snapshot.devices[0].zones[0],zone}))}]}))
 ])assert.equal(readRgbStatus(invalid),null);
});
test('RGB binds approval to the discovered device, zone and operation, including restore',()=>{
 const set=rgbSetArguments(snapshot,selection);
 assert.deepEqual(set,{namedArgs:{...selection,color:'#AB01CD'}});
 const other=rgbSetArguments(snapshot,{...selection,zone:'4'});
 const restore=rgbSetArguments(snapshot,{...selection,zone:'4',color:'restore'});
 assert.deepEqual(restore,{namedArgs:{device:'session-A',zone:'4',color:'restore'}});
 assert.notEqual(operationKey('pc','rgb.set',set),operationKey('pc','rgb.set',other));
 assert.notEqual(operationKey('pc','rgb.set',other),operationKey('pc','rgb.set',restore));
});
test('RGB rejects stale selections, unavailable zones, unbacked restore and color-only presets',()=>{
 for(const status of [null,{...snapshot,available:false},{...snapshot,installed:false}])assert.equal(rgbSetArguments(status,selection),null);
 for(const invalid of [{device:''},{device:'session-B'},{zone:''},{zone:'00'},{zone:'1'},{zone:'5'},{color:'restore'},{color:'FF0000'},{color:'#fff'},{color:'#FFFF00 extra'}])
  assert.equal(rgbSetArguments(snapshot,{...selection,...invalid}),null);
 assert.equal(rgbSetArguments(snapshot,{color:'#8B5CF6'}),null);
});
test('RGB reports ambiguous hardware when the agent blocks every duplicate for writing',()=>{
 const locked={...snapshot.devices[0],zones:[snapshot.devices[0].zones[2]]};
 const status={...snapshot,available:false,devices:[locked,locked]};
 assert.equal(readRgbStatus(status),status);
 assert.equal(rgbSetArguments(status,{...selection,zone:'5'}),null);
 assert.equal(readRgbStatus({...snapshot,devices:[locked,...snapshot.devices]}),null);
 assert.equal(readRgbStatus({...snapshot,devices:[...snapshot.devices,locked]}),null);
});
