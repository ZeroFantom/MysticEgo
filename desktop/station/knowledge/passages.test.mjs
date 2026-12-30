import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, realpath, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {indexVault} from './index.mjs';
import {preparePassages, rankPassages, summarizePassages} from './passages.mjs';

const note = (path, body) => ({path, title:path, body, links:[]});
const snippets = (...texts) => preparePassages(texts.map((text, i) => note(i + '.md', text))).passages;

test('previews interleaved paragraph citations with original lines and no front matter', async t => {
  const temp = await mkdtemp(join(await realpath(tmpdir()), 'mystic-passages-'));
  t.after(() => rm(temp, {recursive:true, force:true}));
  const root = join(temp, 'Notes');
  await mkdir(root);
  await writeFile(join(root, 'a.md'), '---\r\nsecret: PRIVATE\r\n---\r\n# План\r\nКупить чай.\r\nВзять чашки.\r\n\r\n## Зал\r\n[[Бета]]');
  await writeFile(join(root, 'b.md'), '# Бета\nТретий этаж.\n\nЛифт слева.');
  const {notes} = await indexVault(root);
  const {passages, truncated} = preparePassages(notes);
  assert.equal(truncated, false);
  assert.deepEqual(passages.map(p => [p.title, p.line, p.excerpt]), [
    ['План', 5, 'Купить чай.\nВзять чашки.'], ['Бета', 2, 'Третий этаж.'],
    ['План', 9, '[[Бета]]'], ['Бета', 4, 'Лифт слева.']
  ]);
  assert.equal(JSON.stringify(passages).includes('PRIVATE'), false);
  assert.deepEqual(passages[0].links, ['Бета']);
  assert.ok(passages.every(p => p.duplicates === 0 && !('body' in p)));
});

test('unclosed front matter is withheld and HTML remains inert text', () => {
  const passages = snippets('---\nsecret: PRIVATE\n', '# Header\n<img src=x> hello');
  assert.deepEqual(passages.map(p => p.excerpt), ['<img src=x> hello']);
});

test('the preview is bounded, preserves UTF-16 and does not crowd out later notes', () => {
  const long = 'a'.repeat(399) + '😀' + '끝'.repeat(405);
  const many = Array.from({length:40}, (_, i) => '第 ' + i + ' 段').join('\n\n');
  const {passages, truncated} = preparePassages([note('a.md', long), note('b.md', many)]);
  assert.equal(passages.length, 32);
  assert.equal(truncated, true);
  assert.equal(passages[1].path, 'b.md');
  assert.ok(passages.every(p => p.excerpt.length <= 400 && p.excerpt.isWellFormed()));
  assert.equal(passages.filter(p => p.path === 'a.md').map(p => p.excerpt).join(''), long);
  assert.deepEqual(preparePassages([note('empty.md', '# Empty\n\n---')]), {passages:[],truncated:false});
});

test('copies differing only in H1, NFC and whitespace count once across files', () => {
  const passages = snippets('# One\nCafé  5', '# Two\nCafe\u0301\n5', 'Café 5');
  assert.equal(passages.length, 1);
  assert.equal(passages[0].duplicates, 2);
  assert.equal(passages[0].line, 2);
  assert.equal(rankPassages(passages, [[1],[1]])[0].duplicates, 2);
  const originals = [{path:'a',excerpt:'# Title\nCafé  5'}, {path:'b',excerpt:'# Other\nCafe\u0301 5'}];
  assert.deepEqual(summarizePassages(originals), [{...originals[0],duplicates:1}]);
  assert.equal('duplicates' in originals[0], false);
});

test('synthetic embeddings retrieve a paraphrase ahead of a misleading word match', () => {
  const passages = snippets('Подъём начинается с рассветом.', 'Когда выходит журнал?', 'Лёд.');
  const matches = rankPassages(passages, [[1,0],[1,0],[6,8],[-1,0]]);
  assert.deepEqual(matches.map(p=>p.path), ['0.md','1.md']);
  assert.deepEqual(rankPassages(passages, [[1,0],[0,2],[4,9],[-1,0]]), []);
  assert.deepEqual(rankPassages([], []), []);
});

test('ranking is deterministic, deduplicated and capped at five', () => {
  const passages = snippets('a','b','c','d','e','f');
  const batch = [...passages, {...passages[0], path:'copy.md'}];
  const vectors = Array.from({length:batch.length + 1}, () => [0, Number.MAX_VALUE]);
  const top = rankPassages(batch, vectors, 50);
  assert.equal(top.length, 5);
  assert.deepEqual(top.map(p=>p.excerpt), ['a','b','c','d','e']);
  assert.equal(top[0].duplicates, 1);
  assert.deepEqual(rankPassages(batch, vectors, 1), [top[0]]);
  assert.deepEqual(rankPassages(batch, vectors, 0), []);
  assert.equal(passages[0].duplicates, 0);
});

test('review is a comparison hint only for conflicting explicit times or dates in matching text', () => {
  const passages = snippets('Встреча в 15:00.', 'Встреча в 16:00.', 'Поезд в 18:00.',
    'Сбор 2026-03-04.', 'Сбор 2026-03-07.');
  const result = rankPassages(passages, [[1],[1],[1],[1],[1],[1]]);
  assert.deepEqual(result.map(p=>!!p.review), [true,true,false,true,true]);
  const control = snippets('Встреча в 8:00.', 'Встреча в 08:00.', 'Код 221.', 'Код 222.');
  assert.ok(summarizePassages(control).every(p=>!p.review));
  assert.equal(summarizePassages(result, 1)[0].review, undefined);
  const localDates = snippets('Сбор 04.03.2026.', 'Сбор 07.03.2026.');
  assert.ok(summarizePassages(localDates).every(p=>p.review));
  assert.ok(summarizePassages([...control, ...snippets('Код 31.02.2026.', 'Код 28.02.2026.')]).every(p=>!p.review));
});

test('rejects malformed, oversized or nonfinite vectors before showing any match', () => {
  const items = snippets('Evidence');
  for (const vectors of [null, [], [[1]], [[1], [1], [1]], [[],[]], [[1], [1,2]],
    [[0], [1]], [[1], [0]], [[Infinity],[1]], [[1], [NaN]], [[1], ['1']], [[1], new Array(1)],
    [Array(8193).fill(1), Array(8193).fill(1)]]) {
    assert.throws(() => rankPassages(items, vectors), {message:'embedding'});
  }
});

function sameDirection(scores) {
  return [[1,0], ...scores.map(score => [score,Math.sqrt(1-score*score)])];
}

test('a high background cosine alone does not establish a match', () => {
  const sources = snippets('A','B','C','D','E','F','G','H');
  for (const scores of [[.735,.728,.711,.70,.69,.683,.682,.679], Array(8).fill(.89),
                         [.809,.806,.802,.80,.80,.798,.797,.795]]) {
    assert.deepEqual(rankPassages(sources, sameDirection(scores)), []);
  }
  // With no statistical separation, exact matches still work.
  assert.equal(rankPassages(sources, sameDirection(Array(8).fill(1))).length, 5);
});

test('compare against the complete preview before limiting alternatives or flagging a schedule', () => {
  const sources = snippets('Сбор в 15:00.', 'Сбор в 16:00.', 'C','D','E','F','G','H');
  const batch = sameDirection([.92,.88,.79,.78,.77,.768,.76,.75]);
  const hits = rankPassages(sources, batch);
  assert.deepEqual(hits.map(item=>item.path),['0.md','1.md']);
  assert.ok(hits.every(item=>item.review));
  assert.equal(rankPassages(sources,batch,1).length,1);
  // A low-similarity majority is part of the background, too.
  assert.equal(rankPassages(sources,sameDirection([.78,.74,.1,0,-.2,-.4,-.5,-1])).length,2);
  assert.deepEqual(rankPassages(sources,sameDirection(Array(8).fill(.4))),[]);
});

test('small previews still allow a paraphrase without a large reference sample', () => {
  for (let n=1;n<6;n++) {
    const sources = snippets(...Array.from({length:n},(_,i)=>'Отрывок '+i));
    assert.equal(rankPassages(sources,sameDirection(Array(n).fill(.7))).length,n);
  }
});
