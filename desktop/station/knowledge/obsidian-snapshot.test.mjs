import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, renameSync, writeFileSync} from 'node:fs';
import {mkdtemp, readFile, readdir, realpath, rm, stat, symlink, writeFile} from 'node:fs/promises';
import {basename, dirname, join} from 'node:path';
import {tmpdir} from 'node:os';
import {indexVault, searchNotes} from './index.mjs';
import {writeSnapshot} from './obsidian-snapshot.mjs';

const item = {
  sourceId:'private-source', entryId:'private-entry', role:'user', version:2, text:'Встреча в пятницу',
  sourceAt:'2026-03-03T08:03:00Z', updatedAt:'2026-03-03T08:04:00Z', expiresAt:'2026-03-10T08:04:00Z'
};
const failure = {message:'snapshot'};

async function fixture(t) {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'audit тест #&-')));
  t.after(() => rm(parent, {recursive:true, force:true}));
  return {parent, entries:[item], valid:() => true, language:'ru'};
}

test('creates a private local graph for Obsidian, searchable in Audit without exposing internal IDs', async t => {
  const request = await fixture(t);
  const hostile = 'Карта города\r\n```\n````dataviewjs\n![[Hidden]]\n' +
    '---\naliases: Secret\n---\n# Surprise\n<script>alert(1)</script>\n[run](obsidian://open?path=secret)\n````';
  request.entries.push({...item, role:'assistant', text:hostile});
  const {folder, file} = await writeSnapshot(request);
  assert.equal(dirname(folder), request.parent);
  assert.equal(dirname(file), folder);
  const {notes, graph, skipped, truncated} = await indexVault(folder);
  assert.equal(skipped, 0);
  assert.equal(truncated, false);
  assert.equal(notes.length, 3);
  assert.equal(graph.get(basename(file)).outgoing.length, 2);
  const main = await readFile(file, 'utf8');
  assert.match(main, /Память ассистента/);
  assert.match(main, /незашифрованная копия/);
  assert.match(main, /Предположение ассистента/);
  assert.match(main, /Ваше сообщение/);
  const [hit] = searchNotes(notes, 'Встреча в пятницу');
  assert.equal(hit.excerpt, item.text);
  const [model] = searchNotes(notes, 'Карта города');
  const note = notes.find(n => n.path === model.path);
  assert.ok(note.body.includes('\n`````\n' + hostile.replace('\r\n','\n') + '\n`````\n'));
  assert.equal(note.title.includes('Surprise'), false);
  assert.match(note.body, /Версия · 2/);
  assert.match(note.body, /2026-03-03 08:03/);
  assert.match(note.body, /2026-03-03 08:04/);
  assert.match(note.body, /2026-03-10 08:04/);
  for (const {path, body} of notes) {
    assert(!body.includes(request.parent) && !body.includes(item.sourceId) && !body.includes(item.entryId));
    const {incoming, outgoing} = graph.get(path);
    assert.ok(incoming.length);
    assert.equal(outgoing.length, path === basename(file) ? 2 : 1);
    assert(outgoing.every(edge => edge.status === 'resolved'));
    if (process.platform !== 'win32') {
      assert.equal((await stat(folder)).mode & 0o077, 0);
      assert.equal((await stat(join(folder,path))).mode & 0o077, 0);
    }
  }
});

test('each export stands alone and does not change previous snapshots or existing notes', async t => {
  const request = await fixture(t);
  const old = join(request.parent,'Saved.md');
  await writeFile(old, 'Keep me');
  const first = await writeSnapshot(request);
  await writeFile(first.file,'My own edit');
  const second = await writeSnapshot(request);
  assert.notEqual(first.folder, second.folder);
  assert.equal(await readFile(first.file,'utf8'), 'My own edit');
  assert.equal(await readFile(old,'utf8'), 'Keep me');
  const {graph} = await indexVault(request.parent);
  for (const node of graph.values()) assert(node.outgoing.every(edge => edge.status === 'resolved'));
});

test('a full journal keeps every note and backlink within the graph limits', async t => {
  const request = await fixture(t);
  request.entries = Array.from({length:200}, (_,i) => ({...item, text:'Project ' + i}));
  const {folder, file} = await writeSnapshot(request);
  const {graph, skipped, notes, truncated} = await indexVault(folder);
  assert.equal(skipped, 0);
  assert.equal(truncated, false);
  assert.equal(notes.filter(n => n.body.includes('Project ')).length, 200);
  const visited = new Set([basename(file)]);
  for (const path of visited) {
    const node = graph.get(path);
    assert(!node.truncated && node.incoming.length);
    for (const edge of node.outgoing) {
      assert.equal(edge.status,'resolved');
      visited.add(edge.path);
    }
  }
  assert.equal(visited.size, notes.length);
});

test('empty journal produces a localized starting note without hidden plugin configuration', async t => {
  const request = await fixture(t);
  for (const [language, pattern] of [['ru',/пока нет/],['en',/no saved decisions/],['zh-CN',/尚未保存/],['ko',/아직/]]) {
    const {folder,file} = await writeSnapshot({...request, language, entries:[]});
    assert.deepEqual(await readdir(folder), [basename(file)]);
    assert.match(await readFile(file,'utf8'),pattern);
  }
});

test('invalid input, cancellation and logout during writing leave no partial snapshot', async t => {
  const request = await fixture(t);
  for (const invalid of [{valid:() => false}, {language:'__proto__'}, {parent:'relative'},
      {entries:Array(201).fill(item)}, {entries:[{...item, role:'system'}]}, {entries:[{...item, text:'\0'}]}]) {
    await assert.rejects(writeSnapshot({...request, ...invalid}), failure);
  }
  let aborted = false;
  await assert.rejects(writeSnapshot({...request, valid() {
    const [name] = readdirSync(request.parent);
    if (name && readdirSync(join(request.parent, name)).length >= 2) aborted = true;
    return !aborted;
  }}),failure);
  assert(aborted);
  assert.deepEqual(await readdir(request.parent), []);
});

test('a symlink cannot redirect a snapshot', async t => {
  const request = await fixture(t);
  const target = await fixture(t);
  const path = join(request.parent, 'link');
  await symlink(target.parent, path, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(writeSnapshot({...request, parent:path}),failure);
  assert.deepEqual(await readdir(target.parent), []);
});

test('rollback preserves files that are not our own', async t => {
  const request = await fixture(t);
  let replacement;
  await assert.rejects(writeSnapshot({...request, valid() {
    const [dir] = readdirSync(request.parent);
    if (!dir || replacement) return !replacement;
    const full = join(request.parent,dir), names = readdirSync(full);
    if (names.length < 2) return true;
    replacement = join(full,names.find(name => name.startsWith('001')));
    renameSync(replacement, replacement + '.moved');
    writeFileSync(replacement, 'Keep my file');
    return false;
  }}),failure);
  assert.equal(await readFile(replacement,'utf8'), 'Keep my file');
});

test('captures the confirmed text before the first filesystem operation', async t => {
  const request = await fixture(t);
  const copy = {...item};
  const pending = writeSnapshot({...request, entries:[copy]});
  copy.text = 'Another owner';
  const {folder} = await pending;
  const {notes} = await indexVault(folder);
  assert.equal(searchNotes(notes, item.text)[0].excerpt, item.text);
  assert(!notes.some(note => note.body.includes(copy.text)));
});

test('a replaced folder cannot receive new files or have its contents removed', async t => {
  const request = await fixture(t);
  let replacement;
  await assert.rejects(writeSnapshot({...request, valid() {
    const [dir] = readdirSync(request.parent);
    if (!dir || replacement) return true;
    const full = join(request.parent,dir);
    renameSync(full, full + '.moved');
    // Keep an unrelated file at the previous path.
    writeFileSync(full, 'Other content');
    replacement = full;
    return true;
  }}),failure);
  assert.equal(await readFile(replacement,'utf8'), 'Other content');
  assert.deepEqual(await readdir(replacement + '.moved'), []);
});
