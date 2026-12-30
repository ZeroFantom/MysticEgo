import test from 'node:test';
import assert from 'node:assert/strict';
import {parseMetadata} from './metadata.mjs';

test('extracts wikilinks, display captions, local anchors and block references with original lines', () => {
  const result = parseMetadata([
    '# Наш план ###',
    '[[Архив/Май.md#Встреча|календарь]] [[#Наш план]]',
    'Уточнить маршрут ^point-2',
    '![[../Карта#^point-2]] [[./Даты]] [[Место|дом]]',
    '###### 六级',
    '####### недопустимый уровень',
    '   ## C#'
  ].join('\n'), '', 5);
  assert.deepEqual(result, {
    title:'Наш план',
    refs: [
      {target:'Архив/Май.md', anchor:'Встреча', line:6}, {target:'', anchor:'Наш план', line:6},
      {target:'../Карта', anchor:'^point-2', line:8}, {target:'./Даты', anchor:'', line:8},
      {target:'Место', anchor:'', line:8}
    ],
    headings: [
      {title:'Наш план', line:5}, {title:'^point-2', line:7}, {title:'六级', line:9}, {title:'C#', line:11}
    ],
    aliases: [], truncated:false
  });
});

test('accepts only top-level simple aliases and normalises Unicode', () => {
  const {aliases} = parseMetadata('', [
    'title: Private', 'nested:', '  aliases: [Secret]', 'aliases: # public aliases',
    '  - Cafe\u0301', '  - Café', '  - "我的家" # comment', '  - 친구',
    'extra: |', '  - cannot leak', 'private: [[Secret]]'
  ].join('\n'));
  assert.deepEqual(aliases, ['Café', '我的家', '친구']);
  assert.deepEqual(parseMetadata('', 'alias: A note').aliases, ['A note']);
  assert.deepEqual(parseMetadata('', "aliases: [Home, 'Place, City', \"Дом\"] # note").aliases, ['Home', 'Place, City', 'Дом']);
  assert.deepEqual(parseMetadata('', 'aliases:\n- A\n- B\n').aliases, ['A', 'B']);
});

test('skips unsupported YAML constructs without resolving them or evaluating tags', () => {
  for (const raw of ['*ref', '&ref Hello', '!include example', '|\n  private', '{label: private}',
    '[outer, [inner]]', '["unterminated]', 'https://invalid.test', '[[private]]', '\u202Efile', '.dot']) {
    assert.deepEqual(parseMetadata('', 'aliases: ' + raw).aliases, [], raw);
  }
});

test('ignores fences, inline code, escaped syntax and multiline HTML and Obsidian comments', () => {
  const {refs, headings} = parseMetadata([
    '~~~text', '# ignore', '[[example]]', '~~~', '```js', '[[fake]]', '```',
    '`[[inline]]` [[One]] ``[[fake]] ` still code``',
    '\\[[escaped]] <!-- [[Fake]]', '### Hidden', '--> [[Two]] %% [[hidden]]',
    '# Hidden', '%% [[Three]] %% [[fake]] %% [[Four]]',
    '# Real <!-- ignored -->', '%% [[fake]] %%', '[[One]]'
  ].join('\n'));
  assert.deepEqual(refs.map(r => [r.target,r.line]), [['One',8],['Two',11],['Three',13],['Four',13],['One',16]]);
  assert.deepEqual(headings, [{title:'Real',line:14}]);
});

test('rejects unsafe paths, links with hidden controls, empty names and malformed anchors', () => {
  const keys = ['https://invalid.test/a','data:text/plain,x','//server','/root','C:\\foo','.private',
    'folder/.obsidian/test', 'folder//test', 'bad\u200Btarget', 'foo#\u202Ebar', '#', '|label', 'file#', '..'];
  const {refs} = parseMetadata(keys.map(k=>'[['+k+']]').join(' ') + ' [[Cafe\u0301#보관]]');
  assert.deepEqual(refs, [{target:'Café', anchor:'보관', line:1}]);
});

test('enforces count, key and oversized front matter limits without inventing clipped links', () => {
  const line = i => '# Part '+i+'\n[[Book '+i+']]';
  const values = Array.from({length:140},(_,i)=>String(i));
  const result = parseMetadata(values.map(line).join('\n'), 'aliases: [' + values.join(',') + ']');
  assert.deepEqual([result.refs.length,result.headings.length,result.aliases.length,result.truncated], [32,128,16,true]);
  const key = 'x'.repeat(201);
  const longer = parseMetadata('# '+key+'\n[['+key+']] [[ok#'+key+']] [[ok]]','aliases: '+key);
  assert.deepEqual(longer, {title:'x'.repeat(200),refs:[{target:'ok',anchor:'',line:2}],headings:[],aliases:[],truncated:true});
  assert.equal(parseMetadata('', 'a'.repeat(100000)).truncated, true);
});

test('handles long malformed runs within a half-megabyte note', () => {
  const raw = '# a' + ' '.repeat(130000) + 'b\n' + '['.repeat(130000) + 'X\n' + '`'.repeat(130000);
  const result = parseMetadata(raw,'aliases: [[[[[[');
  assert.equal(result.title.length, 200);
  assert.deepEqual(result.refs, []);
  assert.equal(result.truncated, true);
});

test('selects only the first visible H1 and clips display titles at a Unicode boundary', () => {
  const title = 'A'.repeat(199) + '😀';
  const parsed = parseMetadata('## Smaller\n<!--\n# Hidden\n-->\n# '+title+' ###\n# Later');
  assert.equal(parsed.title, 'A'.repeat(199));
  assert.equal(parsed.title.isWellFormed(), true);
  assert.deepEqual(parsed.headings, [{title:'Smaller',line:1},{title:'Later',line:6}]);
  assert.equal(parseMetadata('## Only a subtitle').title, '');
});
