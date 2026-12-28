import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, link, realpath, readFile, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join, parse} from 'node:path';
import {indexVault, searchNotes} from './index.mjs';

async function fixture(t) {
  const temp = await mkdtemp(join(await realpath(tmpdir()), 'mystic-knowledge-'));
  t.after(() => rm(temp, {recursive: true, force: true}));
  const root = join(temp, 'Notes');
  await mkdir(root);
  async function write(name, text) {
    const file = join(root, name);
    await mkdir(dirname(file), {recursive: true});
    await writeFile(file, text);
    return file;
  }
  return {temp, root, write};
}

test('reads nested Markdown with BOM, skips front matter and preserves citation lines', async t => {
  const {root, write} = await fixture(t);
  const original = '\uFEFF---\r\n# private\r\nkey: secret\r\n---\r\n# Планы ###\r\nПроект [[Атлас#Даты|Сроки]] и [[Атлас]].\r\n';
  const file = await write('Личное/план.MD', original);
  const {notes, skipped, truncated} = await indexVault(root);
  assert.equal(skipped, 0);
  assert.equal(truncated, false);
  assert.deepEqual(notes, [{path: 'Личное/план.MD', title: 'Планы', links: ['Атлас'],
    body: '# Планы ###\nПроект [[Атлас#Даты|Сроки]] и [[Атлас]].\n'}]);
  assert.deepEqual(searchNotes(notes, 'аТлАс'), [{path: 'Личное/план.MD', title: 'Планы',
    excerpt: 'Проект [[Атлас#Даты|Сроки]] и [[Атлас]].', line: 6, links: ['Атлас']}]);
  assert.deepEqual(searchNotes(notes, 'secret'), []);
  assert.equal(await readFile(file, 'utf8'), original);
});

test('excludes hidden data, hardlinks, invalid encodings, binary and malformed metadata', async t => {
  const {temp, root, write} = await fixture(t);
  const outside = join(temp, 'outside.md');
  await writeFile(outside, 'secret');
  await link(outside, join(root, 'alias.md'));
  await write('.obsidian/settings.md', 'secret');
  await write('node_modules/index.md', 'secret');
  await write('canvas.canvas', 'secret');
  await write('.backup.md', 'secret');
  await write('broken.md', '---\nkey: secret');
  await write('binary.md', 'secret\x00');
  await write('invalid.md', Buffer.from([0xff, 0xc3]));
  await write('valid.md', '[[../outside]] [[/private]] [[https://example.invalid]] [[tag]]');
  const result = await indexVault(root);
  assert.equal(result.skipped, 8);
  assert.equal(result.truncated, false);
  assert.deepEqual(result.notes.map(n => [n.path, n.title, n.links]), [['valid.md', 'valid', ['tag']]]);
  assert.equal(JSON.stringify(result).includes(temp), false);
  assert.equal(JSON.stringify(result).includes('secret'), false);
});

test('rejects links into another tree, including junctions and selected links', async t => {
  const {temp, root, write} = await fixture(t);
  const win = process.platform === 'win32';
  await write('../external/deep/hidden.md', 'secret');
  const linked = join(root, 'external');
  await symlink(join(temp, 'external'), linked, win ? 'junction' : 'dir');
  if (!win) await symlink(join(linked, 'deep', 'hidden.md'), join(root, 'alias.md'));
  const result = await indexVault(root);
  assert.equal(result.skipped, win ? 1 : 2);
  assert.deepEqual(result.notes, []);
  for (const folder of [linked, join(linked, 'deep'), 'relative', parse(root).root, join(root, 'missing')]) {
    await assert.rejects(indexVault(folder), {message: 'vault-unavailable'});
  }
});

test('fenced examples cannot supply titles or links and are never executed', async t => {
  const {root, write} = await fixture(t);
  await write('plain.md', '~~~js\n# not a heading\n[[fake]]\nthrow Error("x")\n~~~\n# 笔记\n[[정리]]');
  const {notes} = await indexVault(root);
  assert.equal(notes[0].title, '笔记');
  assert.deepEqual(notes[0].links, ['정리']);
  assert.equal(searchNotes(notes, '笔记')[0].line, 6);
  assert.equal(searchNotes(notes, '정리')[0].line, 7);
});

test('literal multilingual search ranks titles, matches word order and breaks ties by path', async t => {
  const {root, write} = await fixture(t);
  await write('z.md', 'A SIMPLE decision');
  await write('b.md', 'Café.\nA simple decision');
  await write('a.md', '# Simple decision\nY');
  await write('Plans.md', 'bonjour');
  const {notes} = await indexVault(root);
  assert.deepEqual(searchNotes(notes, 'Simple DECISION').map(hit => hit.path), ['a.md', 'b.md', 'z.md']);
  assert.deepEqual(searchNotes(notes, 'decision simple', 2).map(hit => hit.path), ['a.md', 'b.md']);
  assert.equal(searchNotes(notes, 'Cafe\u0301')[0].path, 'b.md');
  assert.equal(searchNotes(notes, 'PLANS')[0].title, 'Plans');
  for (const query of ['   ', '?!', null, [], 'x'.repeat(401)]) assert.deepEqual(searchNotes(notes, query), []);
  for (const limit of [0, -1, 0.1, null, NaN]) assert.deepEqual(searchNotes(notes, 'simple', limit), []);
});

test('long lines yield bounded valid UTF-16 excerpts around the term and bounded links', async t => {
  const {root, write} = await fixture(t);
  await write('big.md', '😀'.repeat(800) + 'xTarget' + '👋'.repeat(512) + '\n' +
    Array.from({length: 35}, (_, i) => '[[Note' + i + ']]').join(' '));
  const {notes} = await indexVault(root);
  const [hit] = searchNotes(notes, 'Target');
  assert.equal(hit.line, 1);
  assert.ok(hit.excerpt.length <= 500 && hit.excerpt.includes('Target') && hit.excerpt.isWellFormed());
  assert.equal(hit.links.length, 32);
  assert.equal('body' in hit, false);
});

test('oversized notes are skipped, truncation is visible and result size is capped', async t => {
  const {root, write} = await fixture(t);
  await write('big.md', Buffer.alloc(512 * 1024 + 1, 65));
  for (let i = 0; i < 21; i++) await write(i + '.md', 'common');
  const {notes, skipped, truncated} = await indexVault(root);
  assert.equal(skipped, 1);
  assert.equal(truncated, true);
  assert.equal(notes.length, 21);
  assert.equal(searchNotes(notes, 'common').length, 8);
  assert.equal(searchNotes(notes, 'common', 1000).length, 20);
});

test('cancelled scans never return a partial snapshot', async t => {
  const {root, write} = await fixture(t);
  await write('note.md', 'private');
  const controller = new AbortController();
  const first = indexVault(root, {signal: controller.signal});
  controller.abort();
  await assert.rejects(first, {name: 'AbortError'});
  await assert.rejects(indexVault(root, {signal: controller.signal}), {name: 'AbortError'});
});

test('filename matches cite actual content without leaking the filename as an excerpt', async t => {
  const {root, write} = await fixture(t);
  await write('secret-file.md', '---\nsecret: hidden\n---\n\nLocal content.');
  await write('secret-empty.md', '---\nsecret: hidden\n---\n');
  const {notes} = await indexVault(root);
  const hits = searchNotes(notes, 'secret');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].excerpt, 'Local content.');
  assert.equal(hits[0].line, 5);
});

test('retrieves a line with several matching terms instead of a stray word', async t => {
  const {root, write} = await fixture(t);
  await write('why.md', '# Выбрали\nСравнили СУБД.\nВыбрали SQLite для работы без сети.');
  const {notes} = await indexVault(root);
  const [hit] = searchNotes(notes, 'Почему выбрали SQLite?');
  assert.equal(hit.line, 3);
  assert.equal(hit.excerpt, 'Выбрали SQLite для работы без сети.');
  assert.equal(searchNotes(notes, 'Выбрали')[0].excerpt, '# Выбрали\nСравнили СУБД.');
});

test('depth limit excludes deeper subfolders without hiding valid siblings', async t => {
  const {root, write} = await fixture(t);
  await write('a/'.repeat(20) + 'ok.md', 'visible');
  await write('a/'.repeat(21) + 'ignored.md', 'private');
  const result = await indexVault(root);
  assert.equal(result.truncated, true);
  assert.equal(result.skipped, 1);
  assert.deepEqual(result.notes.map(n => n.body), ['visible']);
});

test('Unicode normalization preserves a match after a long decomposed prefix', async t => {
  const {root, write} = await fixture(t);
  await write('note.md', 'e\u0301'.repeat(800) + 'Target' + 'x'.repeat(700));
  const {notes} = await indexVault(root);
  const [hit] = searchNotes(notes, 'target');
  assert.match(hit.excerpt, /Target/);
  assert.equal(hit.excerpt.length, 500);
});

test('the sample meeting question ranks evidence above titles containing a conjunction', async t => {
  const {root, write} = await fixture(t);
  await write('План.md', '# План\nВстреча в пятницу в 15:00.\nСм. [[Зал]].');
  await write('Зал.md', '# Зал\nВстреча пройдёт в зале «Вега».');
  for (const title of ['Квитанции', 'Конфиденциальное', 'Список'])
    await write(title + '.md', '# ' + title + '\nЛичные данные');
  const {notes} = await indexVault(root);
  const hits = searchNotes(notes, 'Встреча — когда и где?');
  assert.deepEqual(hits.map(hit => [hit.path, hit.line]), [['Зал.md', 2], ['План.md', 2]]);
  assert.ok(hits.every(hit => hit.excerpt.startsWith('Встреча')));
});

test('direct terms, name and phrase matches survive filtering of common question words', async t => {
  const {root, write} = await fixture(t);
  for (const title of ['И', 'A', '会', '집', '7', 'Война и мир', 'Мир и война'])
    await write(title + '.md', '# ' + title + '\nТекст');
  const {notes} = await indexVault(root);
  for (const term of ['И', 'A', '会', '집', '7', 'Мир и война'])
    assert.equal(searchNotes(notes, term)[0].title, term);
  assert.deepEqual(searchNotes(notes, '会 и 집 и 7').map(hit => hit.title), ['7', '会', '집']);
});

test('a nested heading citation includes its text and retains the original heading line', async t => {
  const {root, write} = await fixture(t);
  await write('Зал.md', '---\naliases: [Auditorium]\n---\n# Зал\n\n## Вход\n\nВторой этаж.\n## Цена\nБесплатно.');
  const {notes} = await indexVault(root);
  for (const term of ['Зал', 'Auditorium']) {
    const [hit] = searchNotes(notes, term);
    assert.equal(hit.line, 4);
    assert.equal(hit.excerpt, '# Зал\n\n## Вход\n\nВторой этаж.');
  }
  const [entrance] = searchNotes(notes, 'Вход');
  assert.equal(entrance.line, 6);
  assert.equal(entrance.excerpt, '## Вход\n\nВторой этаж.');
  const sibling = {title:'Пусто', path:'план.md', body:'## Пусто\n## Другое\nТекст.', links:[]};
  assert.equal(searchNotes([sibling], 'Пусто')[0].excerpt, '## Пусто');
});
