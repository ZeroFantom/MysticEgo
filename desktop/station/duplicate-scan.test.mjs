import assert from 'node:assert/strict';
import {chmod, link, mkdir, mkdtemp, readFile, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createDuplicateSearch, scanDuplicates} from './duplicate-scan.mjs';

const linuxOnly = {skip: process.platform !== 'linux'};

async function fixture(t) {
  const parent = await mkdtemp(join(tmpdir(), 'mystic-duplicates-'));
  t.after(() => rm(parent, {recursive: true, force: true}));
  const root = join(parent, 'selected');
  await mkdir(root);
  return {parent, root};
}

test('confirms bytes across different names and separates same-size, same-name files with different bytes', linuxOnly, async t => {
  const {root} = await fixture(t);
  await mkdir(join(root, 'nested'));
  await writeFile(join(root, 'report.txt'), 'abc');
  await writeFile(join(root, 'copy.txt'), 'abc');
  await writeFile(join(root, 'nested', 'report.txt'), 'XYZ');
  await writeFile(join(root, 'empty.txt'), '');
  await writeFile(join(root, 'nested', 'empty.txt'), '');
  const result = await scanDuplicates(root);
  assert.equal(result.status, 'complete');
  assert.equal(result.skipped, 0);
  assert.deepEqual(result.groups.sort((a, b) => a.size - b.size), [
    {size: 0, files: ['empty.txt', 'nested/empty.txt']},
    {size: 3, files: ['copy.txt', 'report.txt']}
  ]);
  assert.equal(await readFile(join(root, 'nested', 'report.txt'), 'utf8'), 'XYZ');
});

test('excludes hidden entries, link aliases, foreign paths and symlinked root components', linuxOnly, async t => {
  const {root, parent} = await fixture(t);
  const external = join(parent, 'outside');
  await mkdir(external);
  await mkdir(join(root, '.private'));
  await writeFile(join(root, 'ordinary'), 'abc');
  await writeFile(join(root, '.hidden'), 'abc');
  await writeFile(join(root, '.private', 'copy'), 'abc');
  await writeFile(join(external, 'copy'), 'abc');
  await symlink(external, join(root, 'alias'));
  await symlink(join(external, 'copy'), join(root, 'visible-alias'));
  await symlink(root, join(parent, 'point-to-root'));
  await link(join(external, 'copy'), join(root, 'hard-link'));
  const result = await scanDuplicates(root);
  assert.deepEqual(result.groups, []);
  assert.equal(result.skipped, 5);
  await assert.rejects(scanDuplicates(join(parent, 'point-to-root')), /Каталог недоступен/);
  await assert.rejects(scanDuplicates(join(root, 'alias')), /Каталог недоступен/);
  await assert.rejects(scanDuplicates('/'), /Выберите отдельный каталог/);
});

test('skips unreadable files and directories without returning their names', {
  skip: process.platform !== 'linux' || process.getuid?.() === 0
}, async t => {
  const {root} = await fixture(t);
  const inaccessible = join(root, 'private');
  await mkdir(inaccessible);
  await writeFile(join(inaccessible, 'secret'), 'abc');
  await writeFile(join(root, 'ordinary'), 'abc');
  await writeFile(join(root, 'unreadable'), 'abc');
  try {
    await chmod(inaccessible, 0);
    await chmod(join(root, 'unreadable'), 0);
    const result = await scanDuplicates(root);
    assert.deepEqual(result.groups, []);
    assert.equal(result.skipped, 2);
    assert.doesNotMatch(JSON.stringify(result), /secret|unreadable|private/);
  } finally { await chmod(inaccessible, 0o700); }
});

test('discards partial results on entry, data and time limits and stops on abort', linuxOnly, async t => {
  const {root} = await fixture(t);
  await writeFile(join(root, 'a'), 'large');
  await writeFile(join(root, 'b'), 'large');
  for (const budget of [{maxEntries: 1}, {maxBytes: 3}, {timeoutMs: 0}]) {
    const result = await scanDuplicates(root, budget);
    assert.equal(result.status, 'limited');
    assert.deepEqual(result.groups, []);
  }
  const controller = new AbortController();
  const running = scanDuplicates(root, {signal: controller.signal});
  controller.abort();
  await assert.rejects(running, {name: 'AbortError'});
});

test('requires permission before and after the picker, ignores caller paths and checks the owner before delivery', async () => {
  let allowed = false, picked = 0, scanned = 0, owner = 1;
  const search = createDuplicateSearch({
    authorize() { if (!allowed) throw Error('denied'); return owner; },
    choose() { picked++; return '/from-picker'; },
    scan(path) {
      assert.equal(path, '/from-picker');
      scanned++;
      owner++;
      return {status: 'complete', groups: ['private']};
    }
  });
  await assert.rejects(search.start('/from-renderer'), /denied/);
  assert.equal(picked, 0);
  allowed = true;
  assert.deepEqual(await search.start('/from-renderer'), {status: 'cancelled'});
  assert.equal(scanned, 1);
  const revoked = createDuplicateSearch({
    authorize() { if (!allowed) throw Error('denied'); return owner; },
    choose() { allowed = false; return '/from-picker'; },
    scan() { assert.fail('must not read any data after revocation'); }
  });
  await assert.rejects(revoked.start(), /denied/);
});

test('cancellation and concurrent requests cannot publish a scan result', async () => {
  let scanning, finish;
  const started = new Promise(resolve => { scanning = resolve; });
  const search = createDuplicateSearch({
    authorize: () => 1,
    choose: () => '/from-picker',
    scan(folder, {signal}) {
      scanning(signal);
      return new Promise(resolve => { finish = resolve; });
    }
  });
  const pending = search.start();
  const signal = await started;
  await assert.rejects(search.start(), /выполняется/);
  search.cancel();
  assert.equal(signal.aborted, true);
  finish({status: 'complete', groups: ['private']});
  assert.deepEqual(await pending, {status: 'cancelled'});
  assert.equal(search.active, false);
});
