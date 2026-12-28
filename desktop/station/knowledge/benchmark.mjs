import {pathToFileURL} from 'node:url';
import {searchNotes} from './index.mjs';
import {preparePassages, rankPassages, summarizePassages} from './passages.mjs';
import {embeddingModel, embedPassages} from './embeddings.mjs';

// Fixed synthetic corpus. The copied fact keeps its original relevance ID.
const hall = 'Совещание проекта «Север» пройдёт в зале «Вега».';
const corpus = [
  ['early','План','Совещание проекта «Север» начнётся в 15:00.'],
  ['late','Объявление','Совещание проекта «Север» начнётся в 16:00.'],
  ['room','Бронирование',hall],
  ['room','Копия приглашения',hall],
  ['key','Мастерская','Запасной ключ от мастерской лежит в синей коробке.'],
  ['train','Командировка','Электричка до Тулы отправляется с четвёртой платформы.'],
  ['books','Читателям','По субботам библиотека открыта с 10:00 до 14:00.'],
  ['bus','Поездка','До аэропорта ходит автобус номер 23.'],
  ['cat','Каникулы','На время моего отъезда за котом присмотрит соседка Лена.'],
  ['cash','Столовая','В обеденном зале принимают только наличные.'],
  ['deadline','Редакция','Статьи для журнала нужно прислать до 12 апреля.'],
  ['parcel','Доставка','Курьер оставил посылку у консьержа.'],
  ['flowers','Балкон','Герань нужно поливать раз в неделю.'],
  ['film','Кино','Показ фильма состоится в субботу в 16:00.']
];
const questions = [
  ['Во сколько начнётся совещание проекта «Север»?', ['early','late']],
  ['Где пройдёт совещание проекта «Север»?', ['room']],
  ['Где лежит запасной ключ от мастерской?', ['key']],
  ['С какой платформы отправляется электричка до Тулы?', ['train']],
  ['Когда в субботу можно взять книги?', ['books']],
  ['На чём добраться до аэропорта?', ['bus']],
  ['Кто позаботится о питомце, пока меня нет дома?', ['cat']],
  ['Можно ли оплатить обед картой?', ['cash']],
  ['Какой крайний срок подачи материалов в журнал?', ['deadline']],
  ['Какая высота Эвереста?', []]
];
const notes = corpus.map(([,title,body], i) => ({title, path:i+'.md', body:'# '+title+'\n'+body, links:[]}));
const idOf = item => corpus[Number.parseInt(item.path,10)][0];
const mean = values => values.reduce((sum,n) => sum+n, 0) / values.length;

async function measure(search) {
  const cpu = process.cpuUsage();
  const cases = [], times = [];
  let noAnswer, conflictDetected = false;
  for (const [question,expected] of questions) {
    const start = performance.now();
    const results = await search(question);
    times.push(performance.now()-start);
    const found = results.map(idOf);
    if (!expected.length) {
      noAnswer = {question, found, abstained:found.length===0};
      continue;
    }
    if (expected.includes('early')) {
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
    conflictDetected, noAnswer, cases
  };
}

/** Measure retrieval, not answer generation. Supplying a transport explicitly enables semantic search.
 * Timings include all questions and API calls. Memory snapshots describe Node, not the model server. */
export async function benchmark({fetchImpl} = {}) {
  const {passages} = preparePassages(notes);
  const scored = questions.filter(([,expected])=>expected.length);
  const dataset = {id:'audit-ru-v1', notes:notes.length, passages:passages.length,
    scoredQuestions:scored.length, totalQuestions:questions.length,
    idealPrecisionAt5:mean(scored.map(([,expected])=>Math.min(expected.length,5)/5))};
  const lexical = await measure(query=>summarizePassages(searchNotes(notes,query),5));
  if (!fetchImpl) return {dataset, lexical, semantic:{status:'disabled'}};

  const excerpts = passages.map(p=>p.excerpt);
  let selected, dimensions;
  try {
    const semantic = await measure(async query=>{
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
  if (args.length > 1 || (args.length && args[0] !== '--local-embeddings')) {
    console.error('Usage: node desktop/station/knowledge/benchmark.mjs [--local-embeddings]');
    process.exitCode = 2;
  } else {
    const report = await benchmark({fetchImpl:args.length ? globalThis.fetch : undefined});
    console.log(JSON.stringify(report,null,2));
    if (report.semantic.status === 'unavailable') process.exitCode = 1;
  }
}
