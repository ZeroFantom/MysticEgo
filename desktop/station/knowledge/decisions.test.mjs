import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,stat,symlink,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createDecisions} from './decisions.mjs';

const day=86_400_000;
const first='2026-03-01T12:30:00.000Z';
const owner={id:'u',role:'user',text:'Исходный вопрос',at:first};
const reply={id:'a',role:'assistant',text:'Предположение',at:first};
const note={sourceId:'a',text:'Сверить дату с Олегом',days:7};
const error=code=>({ok:false,code});
const empty={ok:true,entries:[]};

function fixture(t,custom={}) {
  const values=new Map();
  let time=Date.parse(first)+5000, gen=1;
  const store={
    async read({id}){return structuredClone(values.get(id)??[]);},
    async save({id},data,valid){assert.ok(valid());values.set(id,structuredClone(data));},
    async clear({id}){values.delete(id);}
  };
  const history=t.mock.fn(async()=>[owner,reply]);
  const api=createDecisions({store,now:()=>time,history,identity:()=>({id:gen,central:'https://test.invalid'}),
    generation:()=>gen, ...custom});
  t.after(()=>api.reset());
  const call=(op,args={})=>api.request({generation:gen,op,...args});
  return {api,values,history,call,switchTo(id){gen=id;api.reset();},wait(ms){time+=ms;}};
}

test('no automatic storage or remote access, explicit save keeps provenance and rejects duplicate decisions',async t=>{
  const {call,values,history}=fixture(t);
  assert.deepEqual(await call('list'),empty);
  assert.equal(values.size,0);
  assert.equal(history.mock.callCount(),0);
  const responses=await Promise.all([call('save',note),call('save',note)]);
  assert.deepEqual(responses[1],error('duplicate'));
  const {entryId}=responses[0].entries[0];
  assert.match(entryId,/^[a-f0-9-]{36}$/);
  assert.deepEqual(responses[0].entries,[{entryId,sourceId:'a',sourceAt:first,role:'assistant',text:note.text,version:1,
    updatedAt:'2026-03-01T12:30:05.000Z',expiresAt:'2026-03-08T12:30:05.000Z'}]);
  assert.deepEqual(history.mock.calls[0].arguments,[1]);
  assert.doesNotMatch(JSON.stringify(values.get(1)),/Исходный|Предположение/);
  const user=await call('save',{...note,sourceId:'u',text:'Моя запись'});
  assert.equal(user.entries[0].role,'user');
  assert.equal(user.entries.length,2);
});

test('rejects invented provenance, endpoints, invalid lifetimes and removed messages',async t=>{
  const {call,history,values}=fixture(t);
  for(const args of [{role:'user'},{sourceAt:first},{version:1},{path:'x'},{url:'http://localhost'},
    {text:''},{text:'x'.repeat(2001)},{text:'\u0000'},{text:'\uD800'},{days:8},{days:'7'},{sourceId:'../tmp'}])
    assert.deepEqual(await call('save',{...note,...args}),error('input'));
  assert.deepEqual(await call('constructor'),error('input'));
  assert.deepEqual(await call('list',{generation:2}),error('session'));
  assert.equal(history.mock.callCount(),0);
  assert.deepEqual(await call('save',{...note,sourceId:'missing'}),error('stale'));
  assert.equal(values.size,0);
});

test('revisions replace contradictory text, reject stale operations and expire exactly on the deadline',async t=>{
  const {call,wait,values}=fixture(t);
  const {entryId}=(await call('save',note)).entries[0];
  const changed=await call('edit',{entryId,...note,text:'Отменить встречу',days:1,version:1});
  assert.equal(changed.entries[0].version,2);
  assert.equal(changed.entries[0].role,'assistant');
  assert.equal(JSON.stringify(values.get(1)).includes(note.text),false);
  for(const op of ['edit','delete','export'])
    assert.deepEqual(await call(op,{entryId,...(op==='edit'?note:{sourceId:'a'}),version:1}),error('stale'));
  wait(day-1);
  assert.equal((await call('list')).entries.length,1);
  wait(1);
  assert.deepEqual(await call('list'),empty);
  assert.equal(values.get(1)?.length??0,0);
  assert.deepEqual(await call('delete',{entryId,sourceId:'a',version:2}),error('stale'));
});

test('two accounts, individual deletion, clear and history deletion do not resurrect entries',async t=>{
  const {call,api,switchTo}=fixture(t);
  await call('save',note);
  switchTo(2);
  assert.deepEqual(await call('list'),empty);
  const {entryId}=(await call('save',{...note,text:'Второй'})).entries[0];
  assert.deepEqual(await call('delete',{entryId,sourceId:'a',version:1}),empty);
  await call('save',note);
  assert.deepEqual(await call('clear'),empty);
  switchTo(1);
  assert.equal((await call('list')).entries[0].text,note.text);
  await assert.rejects(api.clearHistory(1,async()=>{throw Error('offline');}));
  assert.equal((await call('list')).entries.length,1);
  assert.deepEqual(await api.clearHistory(1,async()=>[]),[]);
  switchTo(2);switchTo(1);
  assert.deepEqual(await call('list'),empty);
});

test('logout or clear invalidates in-flight source validation before it can persist',async t=>{
  for(const action of ['logout','clear']){
    const started=Promise.withResolvers(), resume=Promise.withResolvers();
    const {api,call,values,switchTo}=fixture(t,{history:async()=>{started.resolve();return await resume.promise;}});
    const save=call('save',note);
    await started.promise;
    const clearing=action==='clear'?api.clearHistory(1,async()=>[]):switchTo(2);
    resume.resolve([owner,reply]);
    assert.deepEqual(await save,error('session'));
    await clearing;
    assert.equal(values.size,0);
  }
});

test('clear does not need decryption, malformed storage never reaches the renderer',async t=>{
  let cleared=false;
  const {call}=fixture(t,{store:{read:async()=>[{private:'secret'}],clear:async()=>{cleared=true;}}});
  assert.deepEqual(await call('list'),error('storage'));
  assert.deepEqual(await call('clear'),empty);
  assert.equal(cleared,true);
});

test('export is one reviewed version in a new private JSON, with no overwrite, expired or redirected writes',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'audit-decisions-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  let path;
  const {call,wait}=fixture(t,{chooseExport:async()=>path});
  const saved=await call('save',note);
  const args={entryId:saved.entries[0].entryId,sourceId:'a',version:1};
  assert.deepEqual(await call('export',args),error('cancelled'));
  path=join(dir,'copy.json');
  assert.equal((await call('export',args)).ok,true);
  const data=await readFile(path,'utf8');
  assert.deepEqual(JSON.parse(data),saved.entries[0]);
  if(process.platform!=='win32')assert.equal((await stat(path)).mode&0o077,0);
  await writeFile(path,'existing');
  assert.equal((await call('export',args)).ok,false);
  assert.equal(await readFile(path,'utf8'),'existing');
  if(process.platform!=='win32'){
    const link=join(dir,'link.json');
    await symlink(path,link);path=link;
    assert.equal((await call('export',args)).ok,false);
    assert.equal(await readFile(path,'utf8'),'existing');
  }
  path=join(dir,'bad.exe');
  assert.equal((await call('export',args)).ok,false);
  await assert.rejects(stat(path),{code:'ENOENT'});
  wait(day*7);
  path=join(dir,'expired.json');
  assert.deepEqual(await call('export',args),error('stale'));
  await assert.rejects(stat(path),{code:'ENOENT'});
});

test('a recreated decision cannot be edited, exported or deleted with an earlier handle',async t=>{
  const {call}=fixture(t);
  const {entryId}=(await call('save',note)).entries[0];
  const old={entryId,sourceId:'a',version:1};
  assert.deepEqual(await call('delete',old),empty);
  const current=await call('save',{...note,text:'Новое решение'});
  assert.notEqual(current.entries[0].entryId,entryId);
  for(const op of ['edit','export','delete'])
    assert.deepEqual(await call(op,op==='edit'?{...old,...note}:old),error('stale'));
  assert.deepEqual(await call('list'),current);
});

test('confirmed history deletion cleans the original account even if session changes during the server call',async t=>{
  const {api,call,values,switchTo}=fixture(t);
  switchTo(2);
  await call('save',note);
  switchTo(1);
  await call('save',note);
  await api.clearHistory(1,async()=>{switchTo(2);return [];});
  assert.equal(values.has(1),false);
  assert.equal((await call('list')).entries[0].text,note.text);
});
