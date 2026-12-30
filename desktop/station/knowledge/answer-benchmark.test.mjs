import assert from 'node:assert/strict';
import test from 'node:test';
import {benchmarkAnswers} from './answer-benchmark.mjs';

test('answer controls alternate target positions and distinguish rejection, absence and review', async () => {
  const requests=[];
  const fetchImpl=async (url,{body})=>{
    if (!body) return Response.json({data:[{id:'local-model'}]});
    const {sources}=JSON.parse(JSON.parse(body).messages[1].content);
    requests.push(sources);
    const n=requests.length;
    const content=n===13?'No citation':n===14?'Invented 99999 [1]':n===15?'Private text [1]':
      n>12?'NO_EVIDENCE':Object.entries(sources).map(([id,text])=>text+' '+id).join(' ');
    return Response.json({choices:[{message:{content}}]});
  };
  const report=await benchmarkAnswers({fetchImpl});
  assert.equal(requests.length,24);
  assert.match(requests[0]['[1]'],/09:30/);
  assert.match(requests[1]['[2]'],/фортепиано/);
  assert.deepEqual(report.withFact,{markers:12,abstained:0,unsupported:0,conflict:0,invalid:0,review:0});
  assert.deepEqual(report.withoutFact,{markers:0,abstained:9,unsupported:1,conflict:0,invalid:1,review:1});
  assert.doesNotMatch(JSON.stringify(report),/Private|local-model|99999|фортепиано/);
});

test('missing transport or an offline server cannot count as clean refusals',async()=>{
  await assert.rejects(benchmarkAnswers(),/explicit/);
  let count=0;
  await assert.rejects(benchmarkAnswers({fetchImpl:async()=>{
    count++;
    throw new Error('private');
  }}), {message:'Local inference unavailable at example 1'});
  assert.equal(count,1);
});
