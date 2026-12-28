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
