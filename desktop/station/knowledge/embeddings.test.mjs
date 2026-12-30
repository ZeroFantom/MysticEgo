import test from 'node:test';
import assert from 'node:assert/strict';
import {embeddingModel, embedPassages} from './embeddings.mjs';

const model = 'test-embeddings';
const token = 'synthetic-key-for-loopback';
const query = 'Когда встреча?';
const excerpts = ['В пятницу.', 'В зале.'];
const failure = {code:'embedding', message:'embedding'};
const denied = {code:'auth', message:'auth'};
const loaded = {type:'embedding', loaded_instances:[{id:model}]};
const compatible = {id:model, type:'embedding', state:'loaded'};
const rows = [
  {index:2, embedding:[0.5,-0.5]},
  {index:0, embedding:[1,0]},
  {index:1, embedding:[0,1]}
];

function fixture(...responses) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({url, ...options});
    const reply = responses.shift();
    if (reply instanceof Error) throw reply;
    if (typeof reply === 'number') return new Response('private '+token, {status:reply});
    return Response.json(reply);
  };
  return {calls, options:{fetchImpl,token}};
}

test('selects only the loaded embedding instance, never the download key or a chat model', async () => {
  const {calls,options} = fixture({models:[
    {type:'llm', loaded_instances:[{id:'chat'}]}, {type:'embedding', loaded_instances:[]},
    {...loaded, key:'unloaded'}
  ]});
  assert.equal(await embeddingModel(options), model);
  assert.deepEqual(calls.map(c=>c.url), ['http://127.0.0.1:1234/api/v1/models']);
  assert.equal(calls[0].method,'GET');
  assert.equal(calls[0].body,undefined);
  assert.equal(new Headers(calls[0].headers).get('authorization'), 'Bearer '+token);
});

test('allows an explicit compatible alias or loaded embedding after an unsupported or empty native catalog', async () => {
  for (const native of [404,405,501,{models:[]}]) {
    const candidate = native === 405 ? {id:'local-embedding'} : compatible;
    const {calls,options} = fixture(native, {data:[{id:'embedding-download'}, candidate]});
    assert.equal(await embeddingModel(options),candidate.id);
    assert.deepEqual(calls.map(c=>new URL(c.url).pathname), ['/api/v1/models','/v1/models']);
    assert.ok(calls.every(c=>c.method==='GET' && c.body===undefined && c.redirect==='error'));
  }
});

test('the compatibility alias cannot override an explicitly unloaded native embedding', async () => {
  for (const candidate of [{id:'local-embedding'}, compatible]) {
    const native = {type:'embedding', key:candidate.id, loaded_instances:[]};
    const {calls, options} = fixture({models:[native]}, {data:[candidate]});
    await assert.rejects(embeddingModel(options), failure);
    assert.deepEqual(calls.map(c=>new URL(c.url).pathname), ['/api/v1/models']);
  }
});

test('no fallback for ambiguous instances, bad catalogs, unexpected status, cancellation or transport errors', async () => {
  for (const native of [{models:[loaded,loaded]}, {models:[{...loaded,loaded_instances:[{id:'a'},{id:'b'}]}]},
    {models:[{...loaded,loaded_instances:[{id:'bad\nname'}]}]}, {models:[{...loaded,loaded_instances:[{}]}]},
    {error:token,models:[]}, {}, null, 400, 429, 500, new Error(token)]) {
    const {calls,options} = fixture(native, {data:[compatible]});
    await assert.rejects(embeddingModel(options),failure);
    assert.equal(calls.length,1);
  }
  const {calls,options} = fixture();
  await assert.rejects(embeddingModel({...options,signal:AbortSignal.abort(token)}),failure);
  assert.equal(calls.length,0);
});

test('an explicit alias can be typed as embedding even without provider state metadata', async () => {
  const {options} = fixture({models:[]},{data:[{id:'local-embedding',type:'embedding'}]});
  assert.equal(await embeddingModel(options),'local-embedding');
});

test('does not request JIT loading or silently prefer one compatible model over another', async () => {
  for (const data of [[],[{id:model}], [{type:'embedding',id:model}], [{type:'llm',id:'local-embedding'}],
    [{id:'local-embedding',state:'unloaded'}], [compatible,{id:'local-embedding'}], [{...compatible,id:token}]]) {
    const {calls,options} = fixture(404,{data});
    await assert.rejects(embeddingModel(options),failure);
    assert.equal(calls.length,2);
  }
});

test('auth failures remain distinguishable without repeating a request or exposing diagnostics', async () => {
  for (const status of [401,403]) {
    for (const replies of [[status],[404,status]]) {
      const {calls,options} = fixture(...replies);
      await assert.rejects(embeddingModel(options),denied);
      assert.equal(calls.length,replies.length);
    }
    const {calls,options} = fixture(status);
    await assert.rejects(embedPassages(model,query,excerpts,options),denied);
    assert.equal(calls.length,1);
  }
});

test('sends one approved batch and restores query and passage order by explicit indexes', async () => {
  const {calls,options} = fixture({model,data:rows});
  assert.deepEqual(await embedPassages(model,query,excerpts,options), [[1,0],[0,1],[0.5,-0.5]]);
  assert.equal(calls.length,1);
  const [request] = calls;
  assert.equal(request.url,'http://127.0.0.1:1234/v1/embeddings');
  assert.equal(request.method,'POST');
  assert.equal(request.redirect,'error');
  assert.equal(new Headers(request.headers).get('authorization'),'Bearer '+token);
  assert.deepEqual(JSON.parse(request.body),{model,input:[query,...excerpts]});
});

test('invalid input, disabled session or malformed key never sends a batch', async () => {
  const {calls,options} = fixture();
  for (const args of [['',query,excerpts], [model,' ',excerpts], [model,'a'.repeat(401),excerpts],
    [model,query,[]], [model,query,Array(33).fill('a')], [model,query,['a'.repeat(401)]],
    [model,query,[null]], [model,query,[{excerpt:'private'}]], [model,query,Array(1)]])
    await assert.rejects(embedPassages(...args,options),failure);
  for (const patch of [{signal:AbortSignal.abort(token)},{token:'bad\nkey'}])
    await assert.rejects(embedPassages(model,query,excerpts,{...options,...patch}),failure);
  assert.equal(calls.length,0);
});

test('rejects mismatched models, malformed indexes, unusable vectors and provider errors', async () => {
  const replace = change => ({model,data:[{...rows[0],...change},...rows.slice(1)]});
  for (const reply of [{model:'another',data:rows}, {data:rows}, {model,data:rows.slice(1)}, {error:token,model,data:rows},
    ...[undefined,-1,1,1.5,'2',3].map(index=>replace({index})),
    ...[null,[],[1],[0,0],[1,null],[1,false],['1',1],[1e308,1],Array(8193).fill(1)].map(embedding=>replace({embedding})),
    404,500,new Error(token)]) {
    const {calls,options} = fixture(reply);
    await assert.rejects(embedPassages(model,query,excerpts,options),failure);
    assert.equal(calls.length,1);
  }
});

test('accepts a full batch without a token but rejects oversized responses', async () => {
  const input = Array(32).fill('文'.repeat(400));
  // A full 33 x 8192 JSON response routinely exceeds 4 MiB.
  const value = -0.0554960937590573;
  const rows = Array.from({length:33}, (_,index) => ({index, embedding:Array(8192).fill(value)}));
  const {calls,options} = fixture({model,data:rows});
  const result = await embedPassages(model,'a'.repeat(400),input,{fetchImpl:options.fetchImpl});
  assert.equal(result.length, 33);
  assert.equal(result[32].length, 8192);
  assert.equal(result[32][8191], value);
  assert.equal(new Headers(calls[0].headers).has('Authorization'), false);
  const tiny = rows.map(({index}) => ({index, embedding:[1]}));
  const fetchImpl = async () => Response.json({model,data:tiny},{headers:{'content-length':String(8*1024*1024+1)}});
  await assert.rejects(embedPassages(model,query,input,{fetchImpl}),failure);
});
