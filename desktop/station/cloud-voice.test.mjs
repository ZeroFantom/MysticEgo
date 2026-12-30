import test from 'node:test';
import assert from 'node:assert/strict';
import {createCloudVoice} from './cloud-voice.mjs';
import {mountCloudVoice} from './cloud-voice-view.js';

const session = {central:'https://audit.test:8443', token:'secret-token', refreshToken:'secret-refresh'};
const quote = {priceKopecks:9870, units:100};
const status = {enabled:true, bound:true, remaining:3, pending:false, ...quote};
const page = 'https://securepayments.tinkoff.ru/checkout/123?lang=ru';
function fixture({state=status, url=page, ...deps}={}) {
  const calls = [], prompts = [], opened = [];
  let generation = 1;
  const run = createCloudVoice({
    isAgent:false, generation:()=>generation, authorized:async()=>session,
    json:async(target, options)=>{
      calls.push({target, ...options});
      if (target.endsWith('/unbind')) return null;
      if (target.endsWith('/bind') || target.endsWith('/checkout')) return {url};
      return {...state, url, token:session.token};
    },
    confirm:async options=>{ prompts.push(options); return {response:1}; },
    openExternal:async target=>{opened.push(target);},
    ...deps
  });
  return {run,calls,prompts,opened,change:()=>generation++};
}

test('reads only the public offer on demand, verifies separately, never follows redirects', async()=>{
  const {run,calls} = fixture();
  for (const action of ['status','verify']) assert.deepEqual(await run(action,1),{status:{...status,bankAvailable:true}});
  assert.deepEqual(calls.map(c=>[c.method,c.target]),[
    ['GET',session.central+'/api/v1/audit/cloud'], ['POST',session.central+'/api/v1/audit/cloud/verify']
  ]);
  for (const call of calls) {
    assert.equal(call.redirect,'error');
    assert.equal(call.cache,'no-store');
    assert.equal(call.credentials,'omit');
    assert.equal(call.headers.Authorization,'Bearer '+session.token);
    assert.equal(call.body,undefined);
  }
});

test('native approval precedes each mutation, and only the trusted quote is posted',async()=>{
  for (const action of ['checkout','bind','unbind']) {
    const url = action==='bind' ? 'https://securepay.tinkoff.ru/123' : page;
    const {run,calls,prompts,opened} = fixture({state:{...status,bound:action!=='bind'},url});
    const result = await run(action,1,{...quote,url:'file:///bad'});
    assert.equal(prompts.length,1);
    assert.equal(prompts[0].defaultId,0);
    assert.equal(prompts[0].cancelId,0);
    assert.equal(calls[1].target,session.central+'/api/v1/audit/cloud/'+action);
    assert.equal(calls[1].method,'POST');
    assert.equal(calls[1].body,action==='checkout'?JSON.stringify(quote):undefined);
    assert.equal(result.status.pending,action!=='unbind');
    assert.equal(result.status.bound,action==='checkout');
    assert.deepEqual(opened,action==='unbind'?[]:[url]);
    assert(!JSON.stringify(result).includes(url));
    if(action!=='unbind')assert.match(prompts[0].detail,/100 ед. за 98,70 ₽/);
  }
});

test('cancel, stale amount, wrong card state, pending operation and disabled merchant block writes',async()=>{
  for(const action of ['checkout','bind','unbind']) {
    const {run,calls,opened}=fixture({state:{...status,bound:action!=='bind'},confirm:async()=>({response:0})});
    assert.equal((await run(action,1,quote)).cancelled,true);
    assert.equal(calls.length,1);
    assert.equal(opened.length,0);
  }
  for(const patch of [{enabled:false},{bound:false},{pending:true},{priceKopecks:99},{units:10}]){
    const {run,calls,prompts}=fixture({state:{...status,...patch}});
    assert.equal((await run('checkout',1,quote)).changed,true);
    assert.equal(prompts.length,0);
    assert.equal(calls.length,1);
  }
});

test('rejects unsafe URLs, credentials, malformed responses and private error details',async()=>{
  for(const url of [
    'http://securepay.tinkoff.ru/1', 'https://securepay.tinkoff.ru.evil.test/1',
    'https://securepay.tinkoff.ru@evil.test/1','https://bad@securepay.tinkoff.ru/1',
    'https://securepay.tinkoff.ru:9000/1','https://securepay.tinkoff.ru///',
    'https://securepay.tinkoff.ru/?id=123', page+'#x',page+'\\evil',page+'%0D',
    page+session.refreshToken, page+'%73ecret-token', 'file:///bad'
  ]) {
    const {run,opened}=fixture({url});
    await assert.rejects(run('checkout',1,quote),/Неверный ответ/);
    assert.equal(opened.length,0);
  }
  for(const patch of [{bankAvailable:1},{remaining:-1},{units:1.5},{priceKopecks:0},{pending:1}])
    await assert.rejects(fixture({state:{...status,...patch}}).run('status',1));
  const fail=async()=>{throw Error(page+session.token);};
  for(const deps of [{json:fail},{confirm:fail},{openExternal:fail},{authorized:fail}])
    await assert.rejects(fixture(deps).run('checkout',1,quote),err=>!/(tinkoff|secret)/.test(err.message));
});

test('no Agent, unauthorized, non-HTTPS, stale or concurrent operations',async()=>{
  for (const deps of [{isAgent:true},{authorized:async()=>null},
    {authorized:async()=>({...session,central:'http://audit.test'})}]) {
    const {run,calls}=fixture(deps);
    await assert.rejects(run('status',1));
    assert.equal(calls.length,0);
  }
  const f=fixture({confirm:async()=>{f.change();return {response:1}}});
  await assert.rejects(f.run('status',0));
  const active=f.run('checkout',1,quote);
  await assert.rejects(f.run('checkout',1,quote),/завершения/);
  await assert.rejects(active,/изменилась/);
  assert.equal(f.calls.length,1);
  const g=fixture({json:async(_,opts)=>{
    if(opts.method==='GET')return status;
    g.change();
    return {url:page};
  }});
  await assert.rejects(g.run('checkout',1,quote),/изменилась/);
  assert.equal(g.opened.length,0);
});

test('the account panel makes no background requests and forgets the old balance on logout',async()=>{
  const elements = {};
  const root={getElementById:id=>elements[id]??={hidden:false,setAttribute(){}}};
  const get=id=>elements['cloud-voice-'+id];
  let calls=0, finish;
  const panel=mountCloudVoice({'cloud-voice':async()=>++calls===1?{status}:new Promise(resolve=>{finish=resolve})},v=>v,root);
  panel.bind(1);
  assert.equal(calls,0);
  await get('status').onclick();
  assert.equal(get('remaining').textContent,'3');
  const late=get('verify').onclick();
  panel.bind(null);
  finish({status});
  await late;
  assert.equal(elements['cloud-voice'].hidden,true);
  assert.equal(get('remaining').textContent,'');
  panel.bind(2);
  assert.equal(get('checkout').hidden,true);
  assert.equal(calls,2);
});

test('bank-only mode permits review and confirmed unlinking while blocking new business',async()=>{
  const state={...status, enabled:false, bankAvailable:true, priceKopecks:0, units:0};
  const f=fixture({state});
  assert.deepEqual(await f.run('verify',1),{status:state});
  assert.deepEqual(await f.run('unbind',1),{status:{...state,bound:false}});
  assert.equal(f.prompts.length,1);
  assert.deepEqual(f.calls.map(c=>c.target.split('/').pop()),['verify','cloud','unbind']);
  for(const [action,patch] of [['bind',{bound:false}],['checkout',{}],['unbind',{pending:true}],['unbind',{bankAvailable:false}]]){
    const denied=fixture({state:{...state,...patch}});
    assert.equal((await denied.run(action,1,{units:0,priceKopecks:0})).changed,true);
    assert.deepEqual(denied.calls.map(c=>c.method),['GET']);
    assert.equal(denied.prompts.length,0);
  }
  const old=fixture({state:{...status,enabled:false}});
  assert.equal((await old.run('status',1)).status.bankAvailable,false);
});

test('bank-only panel preserves balance, pending verification and unlink, with no free offer',async()=>{
  const elements = {};
  const root={getElementById:id=>elements[id]??={hidden:false,setAttribute(){}}};
  const get=id=>elements['cloud-voice-'+id];
  const saved={...status, enabled:false, bankAvailable:true, priceKopecks:0, units:0};
  let current={...saved,pending:true};
  const panel=mountCloudVoice({'cloud-voice':async()=>({status:current})},v=>v,root);
  panel.bind(1);
  await get('status').onclick();
  assert.equal(get('remaining').textContent,'3');
  assert.match(get('offer').textContent,/недоступна/);
  assert.match(get('note').textContent,/повторите проверку/);
  assert.equal(get('verify').hidden,false);
  for(const action of ['unbind','checkout','bind'])assert.equal(get(action).hidden,true);
  current=saved;
  await get('verify').onclick();
  assert.equal(get('unbind').hidden,false);
  assert.equal(get('checkout').hidden,true);
  current={...saved,bound:false};
  await get('unbind').onclick();
  assert.equal(get('bind').hidden,true);
  assert.match(get('note').textContent,/отвязана/);
  current={...saved,bankAvailable:false};
  await get('status').onclick();
  for(const action of ['verify','unbind','checkout','bind'])assert.equal(get(action).hidden,true);
  assert.match(get('note').textContent,/Оператор не подключил/);
});
