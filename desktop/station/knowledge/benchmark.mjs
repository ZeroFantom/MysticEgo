import {pathToFileURL} from 'node:url';
import {searchNotes} from './index.mjs';
import {preparePassages, rankPassages, summarizePassages} from './passages.mjs';
import {embeddingModel, embedPassages} from './embeddings.mjs';

import {retrievalSuite} from './benchmark-fixtures.mjs';

const mean = values => values.reduce((sum,n) => sum+n, 0) / values.length;

async function measure({corpus,questions,conflict}, search) {
  const idOf = item => corpus[Number.parseInt(item.path,10)][0];
  const cpu = process.cpuUsage();
  const cases = [], times = [];
  const controls = [];
  let conflictDetected = false;
  for (const [question,expected] of questions) {
    const start = performance.now();
    const results = await search(question);
    times.push(performance.now()-start);
    const found = results.map(idOf);
    if (!expected.length) {
      controls.push({question, found, abstained:found.length===0});
      continue;
    }
    if (conflict.every(id=>expected.includes(id))) {
      const flagged = results.filter(r=>r.review).map(idOf);
      conflictDetected = expected.every(id=>flagged.includes(id));
    }
    cases.push({question, expected:[...expected], found, hits:expected.filter(id=>found.includes(id)).length});
  }
  const {user,system} = process.cpuUsage(cpu);
  const {rss,heapUsed} = process.memoryUsage();
  times.sort((a,b)=>a-b);
  return {
    status:'measured',
    precisionAt5:mean(cases.map(c=>c.hits/5)),
    recallAt5:mean(cases.map(c=>c.hits/c.expected.length)),
    hitAt5:mean(cases.map(c=>Number(c.hits>0))),
    latencyMs:{mean:mean(times), p95:times[Math.ceil(times.length*0.95)-1]},
    node:{cpuMs:(user+system)/1000, rssBytes:rss, heapUsedBytes:heapUsed},
    hitAt1:mean(cases.map(c=>Number(c.expected.includes(c.found[0])))),
    returned:cases.reduce((sum,c)=>sum+c.found.length,0)+controls.reduce((sum,c)=>sum+c.found.length,0),
    abstained:controls.filter(c=>c.abstained).length,
    conflictDetected, noAnswer:controls[0], controls, cases
  };
}

/** Measure retrieval, not answer generation. Supplying a transport explicitly enables semantic search.
 * Timings include all questions and API calls. Memory snapshots describe Node, not the model server. */
export async function benchmark({fetchImpl, suite='audit-ru-v1'} = {}) {
  const fixture = retrievalSuite(suite);
  const {corpus,questions} = fixture;
  const notes = corpus.map(([,title,body], i) => ({title, path:i+'.md', body:'# '+title+'\n'+body, links:[]}));
  const {passages} = preparePassages(notes);
  const scored = questions.filter(([,expected])=>expected.length);
  const dataset = {id:fixture.id, notes:notes.length, passages:passages.length,
    scoredQuestions:scored.length, controlQuestions:questions.length-scored.length, totalQuestions:questions.length,
    idealPrecisionAt5:mean(scored.map(([,expected])=>Math.min(expected.length,5)/5))};
  const lexical = await measure(fixture,query=>summarizePassages(searchNotes(notes,query),5));
  if (!fetchImpl) return {dataset, lexical, semantic:{status:'disabled'}};

  const excerpts = passages.map(p=>p.excerpt);
  let selected, dimensions;
  try {
    const semantic = await measure(fixture,async query=>{
      const model = await embeddingModel({fetchImpl});
      selected ??= model;
      if (model !== selected) throw Error('embedding');
      const vectors = await embedPassages(model,query,excerpts,{fetchImpl});
      dimensions ??= vectors[0].length;
      if (dimensions !== vectors[0].length) throw Error('embedding');
      return rankPassages(passages,vectors,5);
    });
    // Estimate numeric payload only, excluding JS object overhead and JSON encoding.
    semantic.dimensions = dimensions;
    semantic.vectorBytesPerBatch = (passages.length+1) * dimensions * Float64Array.BYTES_PER_ELEMENT;
    return {dataset, lexical, semantic};
  } catch (error) {
    return {dataset, lexical, semantic:{status:'unavailable', reason:error?.code==='auth'?'auth':'embedding'}};
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (new Set(args).size !== args.length || args.some(arg=>!['--local-embeddings','--controls'].includes(arg))) {
    console.error('Usage: node desktop/station/knowledge/benchmark.mjs [--controls] [--local-embeddings]');
    process.exitCode = 2;
  } else {
    const report = await benchmark({
      fetchImpl:args.includes('--local-embeddings') ? globalThis.fetch : undefined,
      suite:args.includes('--controls') ? 'audit-ru-controls-v1' : 'audit-ru-v1'
    });
    console.log(JSON.stringify(report,null,2));
    if (report.semantic.status === 'unavailable') process.exitCode = 1;
  }
}
