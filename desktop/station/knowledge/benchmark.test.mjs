import test from 'node:test';
import assert from 'node:assert/strict';
import {benchmark} from './benchmark.mjs';

test('default benchmark is offline, evaluates fixed top-five denominators and reports abstention separately', async t => {
  const net = t.mock.method(globalThis,'fetch', () => { throw Error('unexpected network request'); });
  const {dataset, lexical, semantic} = await benchmark();
  assert.equal(net.mock.callCount(),0);
  assert.equal(semantic.status,'disabled');
  assert.equal(lexical.status,'measured');
  assert.equal(dataset.notes - dataset.passages,1);
  assert.equal(lexical.cases.length,dataset.scoredQuestions);
  assert.ok(lexical.conflictDetected);
  for (const row of lexical.cases) {
    assert.ok(row.expected.length > 0);
    assert.ok(row.found.length <= 5);
    assert.equal(new Set(row.found).size,row.found.length);
  }
  const scores = lexical.cases.map(({expected,found})=>expected.filter(id=>found.includes(id)).length);
  const mean = values=>values.reduce((sum,n)=>sum+n,0)/scores.length;
  assert.equal(lexical.precisionAt5,mean(scores.map(n=>n/5)));
  assert.equal(lexical.recallAt5,mean(scores.map((n,i)=>n/lexical.cases[i].expected.length)));
  assert.equal(lexical.hitAt5,mean(scores.map(n=>Number(n>0))));
  assert.equal(lexical.noAnswer.abstained,lexical.noAnswer.found.length === 0);
  assert.ok(lexical.latencyMs.p95 >= lexical.latencyMs.mean);
  assert.ok(lexical.node.rssBytes > 0);
});

test('missing model or API refusal produces no invented semantic measurements', async () => {
  for (const status of [200,401]) {
    const calls = [];
    const {semantic} = await benchmark({fetchImpl:async url=>{
      calls.push(new URL(url).pathname);
      return Response.json({models:[], data:[], diagnostic:'private'},{status});
    }});
    assert.deepEqual(calls,status===401?['/api/v1/models']:['/api/v1/models','/v1/models']);
    assert.equal(semantic.status,'unavailable');
    assert.equal(semantic.reason,status===401?'auth':'embedding');
    assert.equal(semantic.precisionAt5,undefined);
    assert.ok(!JSON.stringify(semantic).includes('private'));
  }
});

test('a failed embedding batch counts as unavailable and contains only unique synthetic passages', async () => {
  const calls = [];
  let batch;
  const {dataset,semantic} = await benchmark({fetchImpl:async (url,options)=>{
    calls.push(new URL(url).pathname);
    if (options.method==='GET')
      return Response.json({models:[{type:'embedding',loaded_instances:[{id:'benchmark'}]}]});
    batch = JSON.parse(options.body).input;
    return new Response(null,{status:503});
  }});
  assert.deepEqual(calls,['/api/v1/models','/v1/embeddings']);
  assert.equal(batch.length,14);
  assert.equal(new Set(batch).size,14);
  assert.ok(Math.abs(dataset.idealPrecisionAt5 - 10/45) < 1e-12);
  assert.deepEqual(semantic,{status:'unavailable',reason:'embedding'});
});
