import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {chmod, link, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, truncate, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createDecisionStore} from './decision-store.mjs';

const user = {id:42, central:'https://EXAMPLE.test:443/root'};
const entries = [{text:'Встреча в пятницу', source:{line:4}}, {text:'Перенести отчёт'}];
const failure = {message:'decision-store'};
const limit = 4 * 1024 * 1024;

async function fixture(t) {
  const base = await mkdtemp(join(tmpdir(), 'audit-decisions-'));
  t.after(() => rm(base, {recursive:true, force:true}));
  const directory = join(base, 'private');
  // Stand in for OS-issued opaque blobs without writing any records to disk.
  const secrets = new Map();
  const safeStorage = {
    isEncryptionAvailable:() => true,
    getSelectedStorageBackend:() => 'kwallet6',
    encryptString(value) {
      const key = 'sealed-' + secrets.size;
      secrets.set(key, value);
      return Buffer.from(key);
    },
    decryptString(blob) {
      const value = secrets.get(blob.toString());
      if (!value) throw Error(entries[0].text);
      return value;
    }
  };
  const make = (platform = 'linux') => createDecisionStore({directory, safeStorage, platform});
  const files = async () => (await readdir(directory)).map(name => join(directory, name));
  return {base, directory, safeStorage, files, make, store:make()};
}

test('stores private opaque records by origin and reopens them without sharing references', async t => {
  const {store, make, files, directory} = await fixture(t);
  const empty = await store.read(user);
  assert.deepEqual(empty, []);
  assert.notEqual(await store.read(user), empty);
  await store.save(user, entries);
  const [file] = await files();
  assert.ok(!file.includes('example.test'));
  const blob = await readFile(file);
  assert.ok(!blob.includes(entries[0].text) && !blob.includes('example.test'));
  if (process.platform !== 'win32') {
    assert.equal((await stat(directory)).mode & 0o077, 0);
    assert.equal((await stat(file)).mode & 0o077, 0);
  }
  const current = await make().read({...user, central:'https://example.test/other'});
  assert.deepEqual(current, entries);
  current[0].source.line++;
  assert.deepEqual(await store.read(user), entries);
  await store.save(user, entries.slice(1));
  assert.deepEqual(await files(), [file]);
  assert.deepEqual(await store.read(user), entries.slice(1));
});

test('other accounts, origins and ports cannot consume a copied blob', async t => {
  const {store, files} = await fixture(t);
  await store.save(user, entries);
  const [source] = await files();
  for (const other of [{...user, id:'42'}, {...user, id:43}, {...user, central:'https://example.test:444'},
    {...user, central:'http://example.test'}, {...user, central:'https://other.test'}]) {
    assert.deepEqual(await store.read(other), []);
    await store.save(other, entries.slice(1));
    const target = (await files()).find(path => path !== source);
    await writeFile(target, await readFile(source));
    await assert.rejects(store.read(other), failure);
    await store.clear(other);
  }
  assert.deepEqual(await store.read(user), entries);
});

test('serializes calls in order and captures inputs before queued work', async t => {
  const {store} = await fixture(t);
  const identity = {...user};
  const copy = structuredClone(entries);
  const pending = Promise.all([store.save(user, entries.slice(1)), store.save(identity, copy),
    store.read(identity), store.clear(identity), store.read(identity)]);
  identity.id++;
  copy[0].source.line++;
  assert.deepEqual(await pending, [undefined, undefined, entries, undefined, []]);
  assert.deepEqual(await store.read(user), []);
  assert.deepEqual(await store.read(identity), []);
});

test('cancellation before writing or renaming keeps the previous file and cleans up', async t => {
  const {store, files, directory, safeStorage} = await fixture(t);
  await store.save(user, entries);
  const [path] = await files();
  const before = await readFile(path);
  const next = entries.slice(1);
  await assert.rejects(store.save(user, [], () => false), failure);
  let written;
  await assert.rejects(store.save(user, next, () => {
    const temp = readdirSync(directory).find(name => name.endsWith('.tmp'));
    if (temp) written = readFileSync(join(directory, temp));
    return !written?.length;
  }), failure);
  assert.ok(written?.length && !written.includes(next[0].text));
  const encrypt = safeStorage.encryptString;
  let valid = true;
  safeStorage.encryptString = text => { valid = false; return encrypt(text); };
  await assert.rejects(store.save(user, next, () => valid), failure);
  assert.deepEqual(await files(), [path]);
  assert.deepEqual(await readFile(path), before);
  assert.deepEqual(await store.read(user), entries);
});

test('requires a supported backend, but clear and empty save work while locked', async t => {
  const {store, files, safeStorage, make} = await fixture(t);
  for (const backend of ['kwallet','kwallet5','kwallet6','gnome_libsecret']) {
    safeStorage.getSelectedStorageBackend = () => backend;
    await store.save(user, entries);
    assert.deepEqual(await store.read(user), entries);
  }
  for (const backend of ['basic_text','unknown',null]) {
    safeStorage.getSelectedStorageBackend = () => backend;
    await assert.rejects(store.save(user, entries), failure);
    await assert.rejects(store.read(user), failure);
  }
  safeStorage.getSelectedStorageBackend = undefined;
  const windows = make('win32');
  assert.deepEqual(await windows.read(user), entries);
  const other = {...user, id:43};
  await windows.save(other, entries);
  safeStorage.isEncryptionAvailable = () => false;
  await assert.rejects(windows.save(user, entries), failure);
  await assert.rejects(windows.read(user), failure);
  safeStorage.isEncryptionAvailable = safeStorage.decryptString = () => { throw Error('locked'); };
  await store.clear(user);
  await store.clear(user);
  await store.save(other, []);
  assert.deepEqual(await files(), []);
  assert.deepEqual(await store.read(user), []);
});

test('rejects invalid owners, malformed records and private backend errors', async t => {
  const {store, safeStorage} = await fixture(t);
  for (const invalid of [null, {}, {...user, id:1.5}, {...user, id:''}, {...user, id:' bad'},
    {...user, central:'file:///tmp/other'}, {...user, central:'https://me:password@example.test'}])
    await assert.rejects(store.save(invalid, entries), failure);
  await store.save(user, entries);
  for (const invalid of [null, {}, [null], ['text'], [[]], new Array(1), [{toJSON:() => null}]])
    await assert.rejects(store.save(user, invalid), failure);
  assert.deepEqual(await store.read(user), entries);
  const decrypt = safeStorage.decryptString;
  for (const invalid of ['{', '{}', null, JSON.stringify({version:1, origin:'https://example.test', id:42, entries:[null]})]) {
    safeStorage.decryptString = () => invalid;
    await assert.rejects(store.read(user), failure);
  }
  safeStorage.decryptString = () => { throw Object.assign(Error(entries[0].text), {code:'ENOENT'}); };
  await assert.rejects(store.read(user), failure);
  safeStorage.decryptString = decrypt;
  safeStorage.encryptString = () => { throw Error(entries[0].text); };
  await assert.rejects(store.save(user, entries), failure);
  assert.deepEqual(await store.read(user), entries);
});

test('limits both UTF-8 payload and ciphertext to 4 MiB and refuses plaintext', async t => {
  const {store, safeStorage, files} = await fixture(t);
  await store.save(user, entries);
  const [file] = await files();
  await assert.rejects(store.save(user, [{text:'я'.repeat(limit / 2)}]), failure);
  for (const encrypt of [text => Buffer.from(text), () => Buffer.alloc(limit + 1), () => Buffer.alloc(0)]) {
    safeStorage.encryptString = encrypt;
    await assert.rejects(store.save(user, entries), failure);
  }
  assert.deepEqual(await store.read(user), entries);
  safeStorage.decryptString = () => ' '.repeat(limit + 1);
  await assert.rejects(store.read(user), failure);
  let calls = 0;
  safeStorage.decryptString = () => { calls++; };
  for (const size of [0, limit + 1]) {
    await truncate(file, size);
    await assert.rejects(store.read(user), failure);
  }
  assert.equal(calls, 0);
  await store.clear(user);
  assert.deepEqual(await files(), []);
});

test('refuses public permissions, symlinks and shared inodes', {skip:process.platform === 'win32'}, async t => {
  const {store, files, directory, base} = await fixture(t);
  const other = join(base, 'outside');
  await mkdir(other, {mode:0o700});
  await symlink(other, directory);
  for (const action of [() => store.save(user, entries), () => store.read(user), () => store.clear(user)])
    await assert.rejects(action(), failure);
  await rm(directory);
  await store.save(user, entries);
  const [path] = await files();
  for (const target of [directory, path]) {
    await chmod(target, 0o755);
    await assert.rejects(store.read(user), failure);
    await assert.rejects(store.save(user, entries), failure);
    await chmod(target, target === directory ? 0o700 : 0o600);
  }
  const outside = join(other, 'reference');
  await link(path, outside);
  await assert.rejects(store.read(user), failure);
  await store.clear(user);
  await symlink(outside, path);
  const original = await readFile(outside);
  await assert.rejects(store.read(user), failure);
  await assert.rejects(store.save(user, entries), failure);
  await store.clear(user);
  assert.deepEqual(await readFile(outside), original);
});
