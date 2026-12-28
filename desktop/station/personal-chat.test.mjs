import test from 'node:test';
import assert from 'node:assert/strict';
import {createPersonalChat} from './personal-chat.mjs';

const central = 'https://orchestra.example.test:8443';
const session = {central, token:'private-credential', id:'owner', login:'owner'};
const sent = {id:'1', role:'user', text:'Привет!', at:'2026-12-13T16:00:00Z'};
const received = {...sent, id:'2', role:'assistant', text:'Здравствуйте!'};
const secret = 'private-credential';

function fixture(overrides = {}) {
  const calls = [];
  let generation = 7;
  const chat = createPersonalChat({
    isAgent:false, generation:()=>generation, authorized:async()=>session,
    json:async(url, options)=>{
      calls.push({url, ...options});
      if (options.method === 'POST')
        return {sent:{...sent, owner:secret}, received, proposals:[secret], token:secret};
      if (options.method === 'DELETE') return null;
      return [sent, {...received, metadata:secret}];
    },
    ...overrides
  });
  return {chat, calls, switchAccount:()=>generation++};
}

test('reads shared history, sends once and clears with a 204 response', async()=>{
  const {chat,calls} = fixture();
  assert.deepEqual(await chat.history(7), [sent,received]);
  assert.deepEqual(await chat.send('  Привет!  ',7), [sent,received]);
  assert.deepEqual(await chat.clear(7), []);
  const base = central + '/api/v1/assistant/workbench/';
  assert.deepEqual(calls.map(c=>[c.method,c.url]), [
    ['GET', base+'history'], ['POST', base+'chat'], ['DELETE', base+'history']
  ]);
  assert.deepEqual(JSON.parse(calls[1].body), {text:sent.text});
  for (const call of calls) {
    assert.equal(call.headers.Authorization,'Bearer '+session.token);
    assert.equal(call.redirect,'error');
    assert.equal(call.cache,'no-store');
    assert.equal(call.credentials,'omit');
  }
});

test('rejects Agent and stale renderer generations before any session lookup', async()=>{
  let authorizedCount = 0;
  const authorized = async()=>{ authorizedCount++; return session; };
  for (const isAgent of [true,false]) {
    const {chat,calls} = fixture({isAgent,authorized});
    const expected = isAgent ? 7 : 6;
    await assert.rejects(chat.history(expected));
    await assert.rejects(chat.send('text',expected));
    await assert.rejects(chat.clear(expected));
    assert.equal(calls.length,0);
  }
  assert.equal(authorizedCount,0);
});

test('switches during token refresh or HTTP requests never transfer a message to another account', async()=>{
  const early = fixture({authorized:async()=>{early.switchAccount();return session;}});
  await assert.rejects(early.chat.send('hello'), /изменилась/);
  assert.equal(early.calls.length,0);
  const late = fixture({json:async()=>{late.switchAccount();return [sent,received];}});
  await assert.rejects(late.chat.history(), /изменилась/);
});

test('refuses HTTP, URL credentials, paths, query strings and fragments', async()=>{
  for (const address of ['http://127.0.0.1:5500','https://user:pass@example.test',central+'/wrong',central+'?query',central+'#test','invalid']) {
    const {chat,calls} = fixture({authorized:async()=>({...session, central:address})});
    await assert.rejects(chat.history());
    assert.equal(calls.length,0);
  }
});

test('validates input and filters untrusted reply fields', async()=>{
  const {chat,calls} = fixture();
  for (const value of [null, 2, '', '  ', 'a'.repeat(4001)]) await assert.rejects(chat.send(value), /4000/);
  assert.equal(calls.length,0);
  await chat.send('a'.repeat(4000));
  assert.equal(calls.length,1);
  for (const invalid of [null,{},[{...sent,role:'system'}],[{...sent,text:42}],[{...sent,at:'invalid'}]]) {
    await assert.rejects(fixture({json:async()=>invalid}).chat.history(), /Некорректный/);
  }
  await assert.rejects(fixture({json:async()=>({sent,received:sent})}).chat.send('hello'), /Некорректный/);
});

test('errors never echo credentials or trigger an automatic POST retry', async()=>{
  for (const status of [401,403,409,429,503,504,undefined]) {
    let count=0;
    const {chat} = fixture({json:async()=>{count++;throw Object.assign(Error(secret),{status});}});
    await assert.rejects(chat.send('hello'), error=>!error.message.includes(secret));
    assert.equal(count,1);
  }
  const {chat} = fixture({authorized:async()=>{throw Error(secret);}});
  await assert.rejects(chat.history(), error=>!error.message.includes(secret));
});

test('successful history deletion still acknowledges the original owner when logout races a 204',async()=>{
  const late=fixture({json:async(_,options)=>{
    assert.equal(options.method,'DELETE');
    late.switchAccount();
    return null;
  }});
  assert.deepEqual(await late.chat.clear(7),[]);
  await assert.rejects(late.chat.clear(7),/изменилась/);
});
