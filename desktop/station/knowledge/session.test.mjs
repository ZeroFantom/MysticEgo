import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, realpath, rename, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename, join} from 'node:path';
import {indexVault} from './index.mjs';
import {createKnowledgeSession} from './session.mjs';

const error = code => ({ok:false, code});
async function fixture(t, options = {}) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'audit-session-'));
  t.after(() => rm(root, {recursive:true, force:true}));
  for (const n of [1, 2, 3, 4]) await writeFile(join(root, n + '.md'), '# Note ' + n + '\nПроект ' + n);
  const answer = t.mock.fn(options.answer ?? (async () => 'Ответ [1]'));
  const session = createKnowledgeSession({generation:() => 5, choose:async () => root, ...options, answer});
  const run = (op, query) => session.request({op, generation:5, ...(query === undefined ? {} : {query})});
  return {root, session, run, answer};
}

test('discloses only the folder name and previews, then uses the first three reviewed passages', async t => {
  const {root, session, run, answer} = await fixture(t);
  const summary = {ok:true, count:4, skipped:0, truncated:false, folder:basename(root)};
  assert.deepEqual(await run('select'), summary);
  assert.deepEqual(await run('refresh'), summary);
  assert.equal(session.ready(), true);
  const {ok, results} = await run('search', ' Проект ');
  assert.equal(ok, true);
  assert.deepEqual(results.map(r => r.path), ['1.md', '2.md', '3.md', '4.md']);
  assert.ok(results.every(r => !('body' in r) && !JSON.stringify(r).includes(basename(root))));
  assert.equal(answer.mock.callCount(), 0);
  assert.deepEqual(await run('ask', 'Проект '), {ok:true, answer:'Ответ [1]'});
  const [query, sources, options] = answer.mock.calls[0].arguments;
  assert.equal(query, 'Проект');
  assert.deepEqual(sources.map(s => s.excerpt), results.slice(0, 3).map(s => s.excerpt));
  assert.equal(options.signal.aborted, false);
  assert.equal(typeof options.fetchImpl, 'function');
  assert.deepEqual(await run('forget'), {ok:true});
  assert.equal(session.ready(), true);
  assert.deepEqual(await run('search', 'Проект'), error('folder'));
  assert.equal(await readFile(join(root, '1.md'), 'utf8'), '# Note 1\nПроект 1');
});

test('rejects stale IPC, renderer-supplied paths, unexpected operations and invalid questions', async t => {
  const {session, run, root, answer} = await fixture(t);
  assert.deepEqual(await session.request({op:'select', generation:5, path:root}), error('failed'));
  assert.deepEqual(await run('unknown'), error('failed'));
  assert.deepEqual(await run('refresh'), error('folder'));
  await run('select');
  assert.deepEqual(await session.request({op:'ask', generation:5, query:'Проект', sources:[]}), error('failed'));
  for (const op of ['select', 'refresh', 'search', 'ask', 'forget'])
    assert.deepEqual(await session.request({op, generation:4}), error('session'));
  for (const op of ['search', 'ask'])
    for (const query of ['', ' \t', null, 123, ['a'], 'a'.repeat(401)])
      assert.deepEqual(await run(op, query), error('query'));
  assert.equal((await run('search', 'a'.repeat(400))).ok, true);
  assert.equal(answer.mock.callCount(), 0);
});

test('reports model ambiguity without exposing the private catalog', async t => {
  const {run} = await fixture(t, {answer:async () => {
    throw Object.assign(Error('private catalog'), {code:'ambiguous'});
  }});
  await run('select');
  await run('search', 'Проект');
  assert.deepEqual(await run('ask', 'Проект'), error('ambiguous'));
});

test('distinguishes cancellation, missing vault and private model diagnostics', async t => {
  const {root, run} = await fixture(t, {answer:async () => { throw Error('private: ' + root); }});
  const cancelled = await fixture(t, {choose:async () => undefined});
  assert.deepEqual(await cancelled.run('select'), error('cancelled'));
  await run('select');
  await run('search', 'Проект');
  assert.deepEqual(await run('ask', 'Проект'), error('model'));
  await rm(root, {recursive:true});
  assert.deepEqual(await run('refresh'), error('folder'));
});

test('requires a matching nonempty preview and rechecks edits and removals before any inference', async t => {
  const {root, run, answer} = await fixture(t);
  await run('select');
  assert.deepEqual(await run('ask', 'Проект'), error('stale'));
  await run('search', 'missing');
  assert.deepEqual(await run('ask', 'missing'), error('stale'));
  await run('search', 'Проект');
  assert.deepEqual(await run('ask', 'проект'), error('stale'));
  const file = join(root, '1.md');
  await run('search', 'Проект');
  await writeFile(file, '# Note 1\nПроект 9');
  assert.deepEqual(await run('ask', 'Проект'), error('stale'));
  await run('refresh');
  assert.equal((await run('search', 'Проект')).results[0].excerpt, 'Проект 9');
  await rm(file);
  assert.deepEqual(await run('ask', 'Проект'), error('stale'));
  assert.equal(answer.mock.callCount(), 0);
});

for (const stage of ['index', 'answer']) for (const action of ['forget', 'logout']) {
  test(action + ' aborts in-flight ' + stage + ' and discards a late success', async t => {
    const entered = Promise.withResolvers();
    const resume = Promise.withResolvers();
    let pending = false;
    async function pause(signal) {
      entered.resolve(signal);
      await resume.promise;
    }
    let generation = 5;
    const {session, run, answer} = await fixture(t, {
      generation:() => generation,
      async index(root, options) {
        const data = await indexVault(root, options);
        if (pending && stage === 'index') await pause(options.signal);
        return data;
      },
      async answer(query, sources, {signal}) {
        if (stage === 'answer') await pause(signal);
        return 'Private [1]';
      }
    });
    await run('select');
    await run('search', 'Проект');
    pending = true;
    const request = run('ask', 'Проект');
    const signal = await entered.promise;
    assert.equal(signal.aborted, false);
    assert.deepEqual(await run('refresh'), error('busy'));
    if (action === 'forget') assert.deepEqual(await run('forget'), {ok:true});
    else { generation = null; session.reset(); }
    assert.equal(signal.aborted, true);
    resume.resolve();
    assert.deepEqual(await request, error('session'));
    assert.equal(answer.mock.callCount(), stage === 'index' ? 0 : 1);
    assert.equal(session.ready(), action === 'forget');
    assert.deepEqual(await run('refresh'), error(action === 'logout' ? 'session' : 'folder'));
    generation = 6;
    assert.deepEqual(await session.request({op:'refresh', generation}), error('folder'));
  });
}

test('shows local relations and resolves aliases without sharing metadata or other files with the model', async t => {
  const {root, run, answer} = await fixture(t);
  await writeFile(join(root,'Hall.md'), '---\naliases: [Вега, Auditorium]\nsecret: PRIVATE\n---\n# Зал\n## Вход\nВторой этаж.');
  await writeFile(join(root,'Plan.md'), '# Маршрут\nВстреча в пятницу.\n[[Вега#Вход|подробнее]]\n[[Lost]]');
  await run('select');
  const results = (await run('search', 'Auditorium')).results;
  assert.equal(results.length, 1);
  assert.equal(results[0].path, 'Hall.md');
  assert.equal(results[0].line, 5);
  assert.deepEqual(results[0].relations.incoming, [{path:'Plan.md', line:3}]);
  assert.ok(!JSON.stringify(results).includes('PRIVATE'));
  assert.deepEqual((await run('search', 'PRIVATE')).results, []);
  const [hit] = (await run('search', 'Встреча')).results;
  assert.deepEqual(hit.relations.outgoing, [
    {target:'Вега#Вход', status:'resolved', path:'Hall.md', line:6},
    {target:'Lost', status:'missing'}
  ]);
  assert.equal((await run('ask','Встреча')).ok, true);
  assert.deepEqual(answer.mock.calls[0].arguments[1], [{excerpt:'Встреча в пятницу.'}]);
});

test('refresh rebuilds edges on rename and deletion, then forget discards the graph', async t => {
  const {root, run} = await fixture(t);
  await writeFile(join(root, 'Source.md'), 'Переход [[Target]]');
  const target = join(root, 'Target.md');
  await writeFile(target, 'Материал');
  await run('select');
  const lookup = async q => (await run('search',q)).results[0].relations;
  assert.equal((await lookup('Переход')).outgoing[0].status, 'resolved');
  assert.deepEqual((await lookup('Материал')).incoming, [{path:'Source.md',line:1}]);
  await rename(target, join(root, 'Renamed.md'));
  await run('refresh');
  assert.equal((await lookup('Переход')).outgoing[0].status, 'missing');
  assert.equal(await lookup('Материал'), undefined);
  await rm(join(root, 'Source.md'));
  await run('refresh');
  assert.deepEqual((await run('search','Переход')).results, []);
  await run('forget');
  assert.deepEqual(await run('search','Материал'), error('folder'));
});

test('session-only credential is explicit, never returned and cannot cross a reset', async t => {
  const {session, run, answer} = await fixture(t);
  const set = {op:'setToken', token:'sk-lm-fixture:session_only', persist:false, generation:5};
  assert.deepEqual(await session.request({...set,generation:4}), error('session'));
  assert.deepEqual(await session.request({...set,token:'a\nb'}), error('token'));
  assert.deepEqual(await session.request({...set,persist:'yes'}), error('token'));
  assert.deepEqual(await session.request({...set,path:'/elsewhere'}), error('failed'));
  assert.deepEqual(await session.request({...set,op:'ask',query:'Проект'}), error('failed'));
  await run('select');
  await run('search','Проект');
  assert.deepEqual(await session.request(set), {ok:true});
  assert.equal(answer.mock.callCount(),0);
  assert.deepEqual(await run('ask','Проект'), {ok:true,answer:'Ответ [1]'});
  assert.equal(answer.mock.calls[0].arguments[2].token, set.token);
  await run('forget');
  await run('select');
  await run('search','Проект');
  await run('ask','Проект');
  assert.equal(answer.mock.calls[1].arguments[2].token,undefined);
});

test('protected credential is scoped to the signed-in owner and only read for explicit questions', async t => {
  const stored = new Map(), reads = [];
  let generation = 5;
  const {session,answer} = await fixture(t, {
    generation:() => generation, identity:() => ({id:generation,central:'https://test.invalid'}),
    credentials:{
      async save({id}, token) { stored.set(id, token); },
      async remove({id}) { stored.delete(id); },
      async read({id}) { reads.push(id); return stored.get(id); }
    }
  });
  const call = (op, extra) => session.request({generation, op, ...extra});
  const search = async () => { await call('select'); await call('search',{query:'Проект'}); };
  const ask = () => call('ask',{query:'Проект'});
  assert.deepEqual(await call('setToken',{persist:true,token:'test-key'}), {ok:true});
  assert.equal(stored.get(5),'test-key');
  session.reset();
  await search();
  assert.deepEqual(reads,[]);
  await ask();
  generation++;
  await search();
  await ask();
  generation--;
  await search();
  assert.deepEqual(await call('removeToken'),{ok:true});
  await ask();
  assert.equal(stored.size,0);
  assert.deepEqual(answer.mock.calls.map(x => x.arguments[2].token), ['test-key',undefined,undefined]);
});

test('locked wallet and rejected authorization have distinct safe errors without silent fallback', async t => {
  const denied = async () => { throw Error('private contents'); };
  const {session,run,answer} = await fixture(t, {
    identity:() => ({id:1,central:'https://test.invalid'}),
    credentials:{read:denied, save:denied, remove:denied},
    answer:async () => { throw Object.assign(Error('private'),{code:'auth'}); }
  });
  await run('select');
  await run('search','Проект');
  const set = {generation:5,op:'setToken',persist:true,token:'test-key'};
  assert.deepEqual(await session.request(set),error('storage'));
  assert.deepEqual(await run('removeToken'),error('storage'));
  assert.deepEqual(await run('ask','Проект'),error('storage'));
  assert.equal(answer.mock.callCount(),0);
  assert.deepEqual(await session.request({...set,persist:false}),{ok:true});
  assert.deepEqual(await run('ask','Проект'),error('auth'));
  assert.equal(answer.mock.callCount(),1);
});

for (const stage of ['catalog', 'completion']) {
  test('withdrawn source during ' + stage + ' cannot yield a stale answer', async t => {
    const {root} = await fixture(t);
    const {answerFromNotes} = await import('./answer.mjs');
    const sent = [];
    const session = createKnowledgeSession({
      generation:() => 5, choose:async () => root,
      answer:(query,sources,options) => answerFromNotes(query,sources,{...options,
        fetchImpl:async (_, {method}) => {
          sent.push(method);
          if ((stage === 'catalog') === (method === 'GET')) await rm(join(root,'1.md'));
          return Response.json(method === 'GET' ? {data:[{id:'local-model'}]}
            : {choices:[{message:{content:'Old text [1]'}}]});
        }
      })
    });
    const request = op => session.request({op,generation:5,...(op === 'select'?{}:{query:'Проект'})});
    await request('select');
    await request('search');
    assert.deepEqual(await request('ask'),error('stale'));
    assert.deepEqual(sent, stage === 'catalog' ? ['GET'] : ['GET','POST']);
    assert.deepEqual(await request('ask'),error('stale'));
  });
}

test('sign-out while unlocking the keychain discards the delayed credential before contacting LM Studio', async t => {
  const started = Promise.withResolvers(), resume = Promise.withResolvers();
  let generation = 5;
  const {run,answer} = await fixture(t, {
    generation:() => generation, identity:() => ({id:1,central:'https://test.invalid'}),
    credentials:{read:async () => { started.resolve(); return await resume.promise; }}
  });
  await run('select');
  await run('search','Проект');
  const delayed = run('ask','Проект');
  await started.promise;
  generation++;
  resume.resolve('test-key');
  assert.deepEqual(await delayed,error('session'));
  assert.equal(answer.mock.callCount(),0);
});

function localEmbedding(t, hook = () => {}) {
  const calls = [];
  let active = 'fixture-vector';
  let status = 200;
  const fetchImpl = t.mock.fn(async (url, opts) => {
    const path = new URL(url).pathname;
    calls.push(path);
    await hook(path, opts);
    if (status !== 200) return new Response('private service error', {status});
    if (path === '/api/v1/models')
      return Response.json({models:[{type:'embedding',loaded_instances:[{id:active}]}]});
    if (path !== '/v1/embeddings') throw Error('unexpected path');
    const {input,model} = JSON.parse(opts.body);
    const data = input.map((_,index) => ({index,embedding:[index === 0 || index === 2 ? 1 : 0,index === 0 || index === 2 ? 0 : 1]}));
    return Response.json({model,data});
  });
  return {fetchImpl,calls, switchModel() { active='other'; }, deny(code) { status=code; }};
}

test('semantic preview is offline, bounded and single-use; only visible excerpts go to embeddings', async t => {
  const remote = localEmbedding(t);
  const {root,session,run,answer} = await fixture(t,{fetchImpl:remote.fetchImpl});
  await writeFile(join(root,'1.md'),'---\nsecret: PRIVATE\n---\n# Name\nПроект 1');
  await run('select');
  const q = 'План';
  assert.deepEqual(await run('semantic',q),error('stale'));
  const prepared = await run('prepareSemantic',q);
  assert.equal(prepared.passages.length,4);
  assert.equal(prepared.passages[0].line,5);
  assert.equal(prepared.truncated,false);
  assert.deepEqual(remote.calls,[]);
  assert.deepEqual(await session.request({generation:5,op:'semantic',query:q,passages:[]}),error('failed'));
  assert.deepEqual(await run('semantic','другой'),error('stale'));
  await run('prepareSemantic',q);
  assert.deepEqual(await run('ask',q),error('stale'));
  const response = await run('semantic',q);
  assert.equal(response.ok,true);
  assert.equal(response.results.length,1);
  assert.equal(response.results[0].path,'2.md');
  assert.deepEqual(remote.calls,['/api/v1/models','/v1/embeddings','/api/v1/models']);
  const submitted = JSON.parse(remote.fetchImpl.mock.calls[1].arguments[1].body);
  assert.deepEqual(submitted,{model:'fixture-vector',input:[q,...prepared.passages.map(p => p.excerpt)]});
  assert.doesNotMatch(JSON.stringify(submitted),/PRIVATE|\.md|Name|fixture-user/);
  assert.equal(answer.mock.callCount(),0);
  assert.deepEqual(await run('ask',q),error('failed'));
  assert.equal(answer.mock.callCount(),0);
  assert.equal((await session.request({op:'ask',generation:5,query:q,positions:[0]})).ok,true);
  assert.deepEqual(answer.mock.calls[0].arguments[1],[{excerpt:'Проект 2'}]);
  assert.deepEqual(await run('semantic',q),error('stale'));
});

test('embedding failure falls back to fresh lexical results without triggering generation', async t => {
  for (const [status,reason] of [[401,'auth'],[503,'embedding']]) {
    const remote=localEmbedding(t);
    remote.deny(status);
    const {run,answer}=await fixture(t,{fetchImpl:remote.fetchImpl});
    await run('select');
    const expected=await run('search','Проект');
    await run('prepareSemantic','Проект');
    assert.deepEqual(await run('semantic','Проект'),{...expected,fallback:reason});
    assert.deepEqual(await run('ask','Проект'),error('failed'));
    assert.deepEqual(remote.calls,['/api/v1/models']);
    assert.equal(answer.mock.callCount(),0);
  }
});

for (const stage of ['before','catalog','embedding','model-change','after']) {
  test('semantic results expire on withdrawal or model switch at ' + stage,async t => {
    const remote=localEmbedding(t,async path => {
      if ((stage==='catalog' && path==='/api/v1/models') || (stage==='embedding' && path==='/v1/embeddings'))
        await writeFile(join(root,'2.md'),'Changed');
      if (stage==='model-change' && path==='/v1/embeddings') remote.switchModel();
    });
    const {root,run,answer,session}=await fixture(t,{fetchImpl:remote.fetchImpl});
    await run('select');
    await run('prepareSemantic','Проект');
    if (stage==='before') await rm(join(root,'2.md'));
    const result=await run('semantic','Проект');
    if (stage==='after') {
      assert.equal(result.ok,true);
      remote.switchModel();
      assert.deepEqual(await session.request({op:'ask',generation:5,query:'Проект',positions:[0]}),error('stale'));
    } else assert.deepEqual(result,error('stale'));
    if (stage==='before') assert.equal(remote.calls.length,0);
    if (stage==='catalog') assert.ok(!remote.calls.includes('/v1/embeddings'));
    assert.equal(answer.mock.callCount(),0);
  });
}

test('forget interrupts a pending semantic search without repopulating the index',async t => {
  const started=Promise.withResolvers(), resume=Promise.withResolvers();
  const remote=localEmbedding(t,async (path,options) => {
    if (path==='/v1/embeddings') {
      started.resolve(options.signal);
      await resume.promise;
    }
  });
  const {run}=await fixture(t,{fetchImpl:remote.fetchImpl});
  await run('select');
  await run('prepareSemantic','Проект');
  const pending=run('semantic','Проект');
  const signal=await Promise.race([started.promise,pending.then(() => assert.fail('No embedding request'))]);
  assert.deepEqual(await run('forget'),{ok:true});
  assert.equal(signal.aborted,true);
  resume.resolve();
  assert.deepEqual(await pending,error('session'));
  assert.deepEqual(await run('search','Проект'),error('folder'));
});

test('two independent records survive, a copy is counted once, and changing permissions invalidates approval',async t => {
  const remote=localEmbedding(t);
  let readable=true;
  const {root,run}=await fixture(t,{
    fetchImpl:remote.fetchImpl,
    async index(path,options) {
      const current=await indexVault(path,options);
      if (!readable) current.notes=current.notes.filter(note=>note.path!=='3.md');
      return current;
    }
  });
  const fact='Группа прибыла в Тулу в четверг.';
  await writeFile(join(root,'1.md'),'# Протокол поездки\n'+fact);
  await writeFile(join(root,'2.md'),'# Копия протокола\n'+fact);
  await writeFile(join(root,'3.md'),'# Журнал гостиницы\nВ четверг группа заселилась в отель в Туле.');
  const q='Группа в четверг';
  await run('select');
  const hits=(await run('search',q)).results;
  assert.equal(hits.length,2);
  assert.deepEqual(hits.map(x=>x.duplicates).sort(),[0,1]);
  const {passages}=await run('prepareSemantic',q);
  assert.equal(passages.length,3);
  assert.equal(passages[0].duplicates,1);
  readable=false;
  assert.deepEqual(await run('semantic',q),error('stale'));
  assert.deepEqual(remote.calls,[]);
  assert.equal((await run('search',q)).results.length,1);
});

test('a locked wallet preserves text search, while a failed inference with a withdrawn file clears the preview',async t => {
  let locked=true;
  const remote=localEmbedding(t,async path=>{
    if (path==='/v1/embeddings') {
      await rm(join(root,'1.md'));
      remote.deny(503);
    }
  });
  const {root,run,answer}=await fixture(t,{
    fetchImpl:remote.fetchImpl,identity:()=>({id:1}),
    credentials:{read:async ()=>{ if (locked) throw Error('private'); return 'bearer-fixture'; }}
  });
  await run('select');
  const q='Проект';
  await run('prepareSemantic',q);
  assert.equal((await run('semantic',q)).fallback,'storage');
  assert.deepEqual(remote.calls,[]);
  locked=false;
  await run('prepareSemantic',q);
  assert.deepEqual(await run('semantic',q),error('stale'));
  assert.deepEqual(await run('ask',q),error('stale'));
  assert.equal(answer.mock.callCount(),0);
  assert.equal(remote.fetchImpl.mock.calls[1].arguments[1].headers.Authorization,'Bearer bearer-fixture');
});

test('the owner can send just the second and fourth displayed excerpts, with stable references', async t => {
  const {root,session,run,answer} = await fixture(t,{answer:async()=> 'Место [1]. Время [2] [1].'});
  await run('select');
  const {results}=await run('search','Проект');
  const ask=positions=>session.request({op:'ask', generation:5, query:'Проект', positions});
  assert.deepEqual(await ask([1,3]),{ok:true,answer:'Место [2]. Время [4] [2].'});
  const selected=answer.mock.calls[0].arguments[1];
  assert.deepEqual(selected,[{excerpt:results[1].excerpt},{excerpt:results[3].excerpt}]);
  await writeFile(join(root,'4.md'),'# Note 4\nПроект 4 редакция');
  assert.deepEqual(await ask([3]),error('stale'));
  assert.equal(answer.mock.callCount(),1);
});

test('reject invalid, sparse, repeated, nonascending or unknown positions before looking up credentials', async t => {
  const read=t.mock.fn(async()=>undefined);
  const {session,run,answer}=await fixture(t,{credentials:{read},identity:()=> 'owner'});
  await run('select');
  await run('search','Проект');
  const payload={op:'ask',generation:5,query:'Проект'};
  for (const positions of [null,'1',[],[-1],[4],[0,1,2,3],['1'],[1,1],[2,1],[1.5],[NaN],[{}],new Array(2)]) {
    assert.deepEqual(await session.request({...payload, positions}),error('failed'));
  }
  for(const op of ['search','prepareSemantic','semantic','openNote','refresh'])
    assert.deepEqual(await session.request({...payload,op,positions:[1]}),error('failed'));
  assert.equal(read.mock.callCount(),0);
  assert.equal(answer.mock.callCount(),0);
});

test('a change beyond the first three while loading the model cancels a selected excerpt',async t=>{
  let file;
  const {root,session,run}=await fixture(t,{answer:async(_query,_sources,{beforeSend})=>{
    await writeFile(file,'# Note 4\nПроект 4 changed');
    await beforeSend();
    assert.fail('withdrew the selected source');
  }});
  file=join(root,'4.md');
  await run('select');
  await run('search','Проект');
  assert.deepEqual(await session.request({op:'ask',generation:5,query:'Проект',positions:[3]}),error('stale'));
});

test('insufficient evidence is distinct from a disconnected model and preserves reviewed notes', async t => {
  let round=0;
  const {run}=await fixture(t,{answer:async()=>{
    if (++round===1) return null;
    if (round===2) throw Object.assign(Error('private'), {code:'unverifiedNumber'});
    return 'Подтверждение [1]';
  }});
  await run('select');
  await run('search','Проект');
  assert.deepEqual(await run('ask','Проект'),error('insufficient'));
  assert.deepEqual(await run('ask','Проект'),error('unverifiedNumber'));
  assert.deepEqual(await run('ask','Проект'),{ok:true,answer:'Подтверждение [1]'});
});

test('a withdrawn source still expires an unanswered request', async t=>{
  const {run,root}=await fixture(t,{answer:async()=>{
    await rm(join(root,'1.md'));
    return null;
  }});
  await run('select');
  await run('search','Проект');
  assert.deepEqual(await run('ask','Проект'),error('stale'));
  assert.deepEqual(await run('ask','Проект'),error('stale'));
});

test('malformed output and inconsistent schedules keep the selection, without leaking provider text', async t=>{
  for (const [code,expected] of [['answer','invalidAnswer'],['disagreement','disagreement'],['unsupported','model']]) {
    const {run}=await fixture(t,{answer:async()=>{throw Object.assign(Error('private'),{code})}});
    await run('select');
    await run('search','Проект');
    assert.deepEqual(await run('ask','Проект'),error(expected));
    assert.deepEqual(await run('ask','Проект'),error(expected));
  }
});
