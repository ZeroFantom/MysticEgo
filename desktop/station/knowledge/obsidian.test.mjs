import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readdir,realpath,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createObsidian} from './obsidian.mjs';
import {createKnowledgeSession} from './session.mjs';
import {createDecisions} from './decisions.mjs';

const fail = code => ({ok:false,code});
const language = 'ru';
const generation = 7;

async function directory(t) {
  const folder = await realpath(await mkdtemp(join(tmpdir(),'Audit тест & %-')));
  t.after(() => rm(folder,{recursive:true,force:true}));
  return folder;
}

// Exercise the native adapter without registering a URI scheme or launching an app.
function adapter(t, overrides = {}) {
  const external = t.mock.fn(async () => {});
  const reveal = t.mock.fn(async () => '');
  const location = t.mock.fn(async () => {});
  const open = createObsidian({hasHandler:() => true, openExternal:external,
    openFolder:reveal,showLocation:location,...overrides});
  return {open,external,reveal,location};
}

test('existing vault and search hit use one encoded path, never a renderer path or an LLM request',async t=>{
  const folder = await directory(t);
  const file = join(folder,'Пример &file=другое 100%.md');
  await mkdir(join(folder,'.obsidian'));
  await writeFile(file,'# Проверка\nПятница');
  const {open,external,reveal} = adapter(t);
  const fetchImpl = t.mock.fn();
  const api = createKnowledgeSession({generation:()=>generation,choose:async()=>folder,openObsidian:open,fetchImpl});
  const run = (op,args={})=>api.request({op,generation,...args});
  assert.deepEqual(await run('openVault',{language}),fail('folder'));
  assert.ok((await run('select')).ok);
  assert.deepEqual(await run('openNote',{language,position:0}),fail('stale'));
  assert.equal((await run('search',{query:'Пятница'})).results.length,1);
  for(const extra of [{path:file},{file:'../secret.md'},{url:'obsidian://new'},{account:5},{language:'xyz'}])
    assert.deepEqual(await run('openNote',{language,position:0,...extra}),fail('failed'));
  assert.deepEqual(await run('openVault',{language,position:0}),fail('failed'));
  assert.equal(external.mock.callCount(),0);
  assert.deepEqual(await run('openVault',{language}),{ok:true,opened:'requested'});
  assert.deepEqual(await run('openNote',{language,position:0}),{ok:true,opened:'requested'});
  assert.deepEqual(external.mock.calls.map(c=>c.arguments[0]),
    [folder,file].map(path=>'obsidian://open?path='+encodeURIComponent(path)));
  assert.equal(reveal.mock.callCount(),0);
  assert.equal(fetchImpl.mock.callCount(),0);
});

test('openNote refuses obsolete results after an edit, refresh, disconnect or owner change',async t=>{
  const folder = await directory(t);
  const file = join(folder,'a.md');
  await writeFile(file,'# Note\nPlan A');
  const openObsidian = t.mock.fn();
  let active = generation;
  const api = createKnowledgeSession({generation:()=>active,choose:async()=>folder,openObsidian});
  const run = (op,args={})=>api.request({op,generation,...args});
  const open = position=>run('openNote',{language,position});
  await run('select');
  await run('search',{query:'Plan'});
  for(const position of [-1,0.5,'0',1,Number.MAX_SAFE_INTEGER+1])
    assert.deepEqual(await open(position),fail('stale'));
  await writeFile(file,'# Note\nPlan B');
  assert.deepEqual(await open(0),fail('stale'));
  await run('search',{query:'Plan'});
  await run('refresh');
  assert.deepEqual(await open(0),fail('stale'));
  await run('search',{query:'Plan'});
  await run('forget');
  assert.deepEqual(await open(0),fail('folder'));
  await run('select');
  await run('search',{query:'Plan'});
  active++;
  assert.deepEqual(await open(0),fail('session'));
  assert.deepEqual(await run('openVault',{generation:active,language}),fail('folder'));
  active=null;
  assert.deepEqual(await run('openVault',{language}),fail('session'));
  assert.equal(openObsidian.mock.callCount(),0);
});

test('first opening uses the vault manager and reveals the folder, not a guessed vault name',async t=>{
  const folder = await directory(t);
  const {open,external,reveal} = adapter(t);
  assert.equal(await open({folder,language,valid:()=>true}),'choose');
  assert.deepEqual(external.mock.calls[0].arguments,['obsidian://choose-vault']);
  assert.deepEqual(reveal.mock.calls[0].arguments,[folder]);
});

test('missing protocol or unavailable desktop falls back locally without dispatching notes as files',async t=>{
  const folder = await directory(t);
  const file = join(folder,'note.md');
  await mkdir(join(folder,'.obsidian'));
  await writeFile(file,'Note');
  const args = {folder,file,language,valid:()=>true};
  for (const hasHandler of [()=>false,()=>{throw Error('Unavailable')}]) {
    const {open,external,reveal} = adapter(t,{hasHandler});
    assert.equal(await open(args),'folder');
    assert.equal(external.mock.callCount(),0);
    assert.deepEqual(reveal.mock.calls[0].arguments,[folder]);
  }
  const {open,location} = adapter(t,{openExternal:async()=>{throw Error('Missing handler')},
    openFolder:async()=> 'No file manager'});
  assert.equal(await open(args),'saved');
  assert.deepEqual(location.mock.calls[0].arguments,[folder,language]);
});

test('outside targets, non-notes and expired handoffs cannot reach the shell',async t=>{
  const folder = await directory(t);
  const other = await directory(t);
  const file = join(other,'other.md');
  const script = join(folder,'script.js');
  await writeFile(file,'Not in this vault');
  await writeFile(script,'');
  const {open,external,reveal,location} = adapter(t);
  for(const args of [{file},{file:script},{parent:other},{valid:()=>false}])
    await assert.rejects(open({folder,language,valid:()=>true,...args}));
  assert.equal(external.mock.callCount()+reveal.mock.callCount()+location.mock.callCount(),0);
  let live = true;
  const handoff = adapter(t,{openExternal:async()=>{live=false;throw Error('No handler')}});
  await assert.rejects(handoff.open({folder,language,valid:()=>live}));
  assert.equal(handoff.reveal.mock.callCount()+handoff.location.mock.callCount(),0);
});

function journal(t, chooseParent, openObsidian = t.mock.fn(async()=> 'requested')) {
  let active = generation, time = Date.parse('2026-03-02T00:00:00Z');
  const entry = {
    entryId:'88888888-0000-4000-8000-0123456789ab',sourceId:'a',text:'Approved',role:'assistant',version:3,
    sourceAt:'2026-02-28T10:00:00Z',updatedAt:'2026-03-01T10:00:00Z',expiresAt:'2026-03-08T10:00:00Z'
  };
  const reviewed = {entryId:entry.entryId,version:entry.version};
  const store = {async read({id}) { return id===generation ? [entry] : []; }};
  const api = createDecisions({store,now:()=>time,generation:()=>active,chooseParent,openObsidian,
    identity:()=>({id:active,central:'https://test.invalid'})});
  const submit = (data={})=>api.request({op:'obsidian',generation,language,versions:[reviewed],...data});
  return {entry,reviewed,submit,openObsidian,logout(){active++;api.reset();},expire(){time=Date.parse(entry.expiresAt)}};
}

test('export rejects unreviewed content or paths and requires exact versions for this owner',async t=>{
  const choose = t.mock.fn();
  const {submit,logout,reviewed} = journal(t,choose);
  for(const data of [{language:'other'},{folder:'/tmp'},{role:'user'},{versions:[{...reviewed,text:'Replacement'}]},
    {versions:[{...reviewed,version:0}]},{versions:new Array(1)}])
    assert.deepEqual(await submit(data),fail('input'));
  for(const versions of [[],[reviewed,reviewed],[{...reviewed,version:2}],
    [{...reviewed,entryId:'aaaaaaaa-0000-4000-8000-0123456789ab'}]])
    assert.deepEqual(await submit({versions}),fail('stale'));
  logout();
  assert.deepEqual(await submit(),fail('session'));
  assert.deepEqual(await submit({generation:generation+1}),fail('stale'));
  assert.equal(choose.mock.callCount(),0);
});

test('cancellation, logout or expiry during folder selection create no files',async t=>{
  const parent = await directory(t);
  for(const reason of ['cancelled','session','stale']) {
    const state = journal(t,async()=>{
      if(reason==='cancelled')return;
      if(reason==='session')state.logout();
      else state.expire();
      return parent;
    });
    assert.deepEqual(await state.submit(),fail(reason));
    assert.deepEqual(await readdir(parent),[]);
    assert.equal(state.openObsidian.mock.callCount(),0);
  }
});

test('snapshot opens its index inside an existing vault with no local paths in the IPC result',async t=>{
  const parent = await directory(t);
  await mkdir(join(parent,'.obsidian'));
  const {open,external} = adapter(t);
  const {submit,entry} = journal(t,async()=>parent,open);
  assert.deepEqual(await submit(),{ok:true,opened:'requested',entries:[entry]});
  const [child] = (await readdir(parent)).filter(name=>name!=='.obsidian');
  const index = (await readdir(join(parent,child))).find(name=>name.startsWith('00 '));
  assert.ok(index);
  assert.deepEqual(external.mock.calls[0].arguments,['obsidian://open?path='+encodeURIComponent(join(parent,child,index))]);
});

test('a launch error after a committed snapshot still reports it as saved',async t=>{
  const parent = await directory(t);
  const {submit,entry} = journal(t,async()=>parent,async()=>{throw Error('private: '+parent)});
  assert.deepEqual(await submit(),{ok:true,opened:'saved',entries:[entry]});
  assert.equal((await readdir(parent)).length,1);
});
