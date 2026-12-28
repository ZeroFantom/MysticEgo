import assert from 'node:assert/strict';
import test from 'node:test';
import {buildGraph} from './graph.mjs';

const ref = (target, line = 1, anchor = '') => ({target, line, anchor});
const note = (path, refs = [], extra = {}) => ({path, refs, ...extra});
const graph = (...notes) => buildGraph(notes, n => n);

test('resolves a cycle, an alias, a local heading and original source lines', () => {
  const plan = note('План.md', [ref('ВЕГА', 6, 'Вход'), ref('', 7, 'Сроки')], {
    headings: [{title:'Сроки', line:5}]
  });
  const hall = note('Клуб/Зал.MD', [ref('план.md', 9)], {
    aliases:['Вега', 'ВЕГА'], headings:[{title:'ВХОД', line:8}]
  });
  const map = graph(plan, hall);
  assert.deepEqual(map.get(plan.path), {
    outgoing:[
      {target:'ВЕГА#Вход', status:'resolved', path:hall.path, line:8},
      {target:'#Сроки', status:'resolved', path:plan.path, line:5}
    ],
    incoming:[{path:hall.path, line:9}, {path:plan.path, line:7}],
    truncated:false
  });
  assert.deepEqual(map.get(hall.path).incoming, [{path:plan.path, line:6}]);
  assert.deepEqual(map.get(hall.path).outgoing,
    [{target:'план.md', status:'resolved', path:plan.path}]);
  assert.deepEqual(graph(hall, plan), map);
});

test('a block reference and a heading from the same source line share a single backlink', () => {
  const a = note('A.md', [ref('B', 5, '^code-17'), ref('B', 5, 'Steps'), ref('B', 6)]);
  const b = note('B.md', [], {headings:[{title:'Steps', line:12}, {title:'^code-17', line:14}]});
  const map = graph(a, b);
  assert.deepEqual(map.get(a.path).outgoing.map(r => [r.target, r.line]), [
    ['B#^code-17', 14], ['B#Steps', 12], ['B', undefined]
  ]);
  assert.deepEqual(map.get(b.path).incoming, [{path:a.path, line:5}, {path:a.path, line:6}]);
});

test('missing files, missing anchors and repeated headings do not create backlinks', () => {
  const a = note('A.md', [ref('B', 1, 'New'), ref('B', 2, 'old'), ref('Gone', 3)]);
  const b = note('B.md', [], {headings:[{title:'Old', line:4}, {title:'OLD', line:9}]});
  const map = graph(a, b);
  assert.deepEqual(map.get(a.path).outgoing, [
    {target:'B#New', status:'anchor', path:b.path},
    {target:'B#old', status:'ambiguous'},
    {target:'Gone', status:'missing'}
  ]);
  assert.deepEqual(map.get(b.path).incoming, []);
});

test('duplicate basenames, paths differing only in case or NFC, and alias collisions stay ambiguous', () => {
  const a = note('a.md', [ref('cat'), ref('Zoo/CAFE\u0301'), ref('zoo/cat'), ref('dog'), ref('mouse')]);
  const cat = note('Zoo/Cat.md', [], {aliases:['dog', 'mouse']});
  const map = graph(a, cat, note('Cat.md'), note('Zoo/Café.md'), note('zoo/cafe\u0301.md'),
    note('Dog.md', [], {aliases:['mouse']}));
  assert.deepEqual(map.get(a.path).outgoing.map(r => r.status),
    ['ambiguous','ambiguous','resolved','ambiguous','ambiguous']);
  assert.deepEqual(map.get(cat.path).incoming, [{path:a.path, line:1}]);
});

test('only resolve paths in the snapshot, including explicit dot-relative paths inside the vault', () => {
  const a = note('A/B/Plan.md', [ref('C/入口'), ref('./C/入口'), ref('../기록.MD'), ref('A/B/CAFE\u0301'),
    ref('/secret'), ref('C:\\private'), ref('//host'), ref('../../../secret'), ref('./.obsidian/token'),
    ref('https://localhost'), ref('file:///secret'), ref('mailto:me'), ref('outside\u202edm'), ref('')]);
  const map = graph(a, note('C/入口.md'), note('A/B/C/入口.md'), note('A/기록.md'), note('A/B/Café.md'),
    note('secret.md'));
  assert.deepEqual(map.get(a.path).outgoing.map(r => r.path ?? r.status),
    ['ambiguous','A/B/C/入口.md','A/기록.md','A/B/Café.md']);
  assert.deepEqual(map.get('secret.md').incoming, []);
});

test('bound both directions separately, propagate parser limits, and keep source order stable', () => {
  const names = Array.from({length:35}, (_, i) => 'source-' + String(i).padStart(2, '0'));
  const root = note('index.md', names.map((s, i) => ref(s, i+1)));
  const map = graph(root, ...names.map(s => note(s+'.md', [ref('index')])),
    note('partial.md', [], {truncated:true}));
  const index = map.get(root.path);
  assert.equal(index.outgoing.length, 32);
  assert.equal(index.incoming.length, 32);
  assert.equal(index.truncated, true);
  assert.equal(map.get('partial.md').truncated, true);
  assert.equal(map.get('source-00.md').truncated, false);
  assert.deepEqual(index.incoming.map(r => r.path), names.slice(0, 32).map(s => s+'.md'));
});

test('rebuilding after rename and deletion drops obsolete edges and never mutates the previous graph', () => {
  const a = note('Plan.md', [ref('Hall')]);
  const before = graph(a, note('Hall.md'));
  for (const map of [graph(a, note('Other.md')), graph(a)]) {
    assert.equal(map.get(a.path).outgoing[0].status, 'missing');
    assert.equal(map.has('Hall.md'), false);
  }
  assert.equal(before.get(a.path).outgoing[0].path, 'Hall.md');
});
