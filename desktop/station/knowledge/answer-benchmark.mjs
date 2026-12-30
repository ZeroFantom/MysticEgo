import {pathToFileURL} from 'node:url';
import {answerFromNotes} from './answer.mjs';
import {retrievalSuite} from './benchmark-fixtures.mjs';

// Each example is an explicit selection of synthetic passages. This tests the
// answer stage independently of which excerpts a retrieval model ranks first.
// A marker match is a screening check, not an assessment of an entire sentence.
const checks = [
  ['lake', /0?9:30/u], ['move', /10:30/u], ['piano', /вторник/iu, /четверг/iu],
  ['wheel', /ирина/iu], ['badge', /пропуск/iu, /считывател/iu],
  ['factory', /верхн/iu, /полк/iu], ['film', /лесно/iu], ['rain', /мал[ыо]/iu, /зал/iu],
  ['dress', /бел/iu, /рубаш/iu, /ч[её]рн/iu, /брюк/iu], ['bread', /окн/iu],
  ['server', /три\s+дн/iu], ['dog', /пав(?:ел|л)/iu], ['ferry', /21:15/u]
];
const distractors = ['frog','server','rain','mail','film','factory','lake','badge','wheel','piano','ferry','bread'];
const unrelated = ['frog','rain','lake','badge','mail','dog','cash','lake','piano','wheel','ferry','server'];

function fixtures() {
  const {corpus,questions} = retrievalSuite('audit-ru-controls-v1');
  const notes = new Map(corpus.map(([id,,text])=>[id,text]));
  const markers = new Map(checks.map(([id,...patterns])=>[id,patterns]));
  let yes=0, no=0;
  return questions.map(([question,expected],index)=>{
    const selected = expected.length ? [...expected,distractors[yes++]] : [unrelated[no++]];
    if (expected.length && index%2) selected.reverse();
    if (new Set(selected).size !== selected.length || selected.some(id=>!notes.has(id)) ||
        expected.some(id=>!markers.has(id))) throw new Error('incomplete answer fixture');
    const sources = selected.map(id=>({excerpt:notes.get(id)}));
    const matches = text => expected.every(id => {
      const citation = '[' + (selected.indexOf(id)+1) + ']';
      return text.includes(citation) && markers.get(id).every(pattern=>pattern.test(text));
    });
    return {index,question,sources,positive:expected.length>0,matches};
  });
}

/** No files or user prompts. Never log model text, identifiers, credentials or diagnostics. */
export async function benchmarkAnswers({answer=answerFromNotes,fetchImpl}={}) {
  if (typeof fetchImpl!=='function') throw new TypeError('An explicit local transport is required');
  const cases=[];
  for (const {index,question,sources,positive,matches} of fixtures()) {
    const start=performance.now();
    let outcome;
    try {
      const reply=await answer(question,sources,{fetchImpl});
      outcome=reply===null ? 'abstained' : !positive ? 'review' :
        matches(reply) ? 'markers' : 'review';
    } catch (error) {
      // A connection or authorisation failure is not an abstention.
      if (!['answer','unverifiedNumber','disagreement'].includes(error?.code)) {
        throw new Error('Local inference unavailable at example '+(index+1));
      }
      outcome=error.code==='answer'?'invalid':error.code==='disagreement'?'conflict':'unsupported';
    }
    cases.push({number:index+1,positive,outcome,ms:Math.round(performance.now()-start)});
  }
  function totals(positive) {
    const rows=cases.filter(row=>row.positive===positive);
    return Object.fromEntries(['markers','abstained','unsupported','conflict','invalid','review']
      .map(outcome=>[outcome,rows.filter(row=>row.outcome===outcome).length]));
  }
  return {suite:'audit-ru-answers-v1',withFact:totals(true),withoutFact:totals(false),cases};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length!==3 || process.argv[2]!=='--local-chat') {
    console.error('Usage: node answer-benchmark.mjs --local-chat');
    process.exitCode=2;
  } else {
    try {
      console.log(JSON.stringify(await benchmarkAnswers({fetchImpl:globalThis.fetch}),null,2));
    } catch (error) {
      console.error(error.message);
      process.exitCode=1;
    }
  }
}
