import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, readdir, rm, stat, writeFile, symlink, chmod, mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createCredentialStore, validToken} from './credentials.mjs';

const user = {id:42, central:'https://EXAMPLE.test:443/root'};
const token = 'synthetic.LM_studio-test+12345==';
const failure = {message:'credential-store'};

async function fixture(t) {
  const base = await mkdtemp(join(tmpdir(), 'audit-keys-'));
  t.after(() => rm(base,{recursive:true,force:true}));
  const directory = join(base, 'private');
  // Simulate opaque OS-issued blobs and keep plaintext in this process only.
  const secrets = new Map();
  const safeStorage = {
    isEncryptionAvailable:()=>true,
    getSelectedStorageBackend:()=> 'kwallet6',
    encryptString(value) {
      const key = 'sealed-' + secrets.size;
      secrets.set(key, value);
      return Buffer.from(key);
    },
    decryptString(blob) {
      const value = secrets.get(blob.toString());
      if (!value) throw Error('private error: ' + token);
      return value;
    }
  };
  const make = (platform='linux') => createCredentialStore({safeStorage, directory, platform});
  const files = async () => (await readdir(directory)).map(name=>join(directory, name));
  return {base, directory, files, safeStorage, make, store:make()};
}

test('accepts only bounded RFC 6750 bearer values', () => {
  for (const value of ['abc_.-~+/==', '1', 'x'.repeat(2048), token]) assert.ok(validToken(value));
  for (const value of ['', undefined, null, false, 1, {}, ' ', '\tx', 'a b', 'a\n', 'x\r\nY', 'a=Z', '=', '授', 'A%20', 'x'.repeat(2049)])
    assert.equal(validToken(value), false);
});

test('accepts a bounded LM Studio identifier and secret without allowing arbitrary separators', async t => {
  const pair = 'sk-lm-fixture_Id:synthetic-test_value';
  assert.ok(validToken(pair));
  for (const invalid of ['id:secret', 'sk-lm-:test', 'sk-lm-test:', 'sk-lm-a:b:c',
      'sk-lm-a:b c', 'sk-lm-a:b\n', 'sk-lm-a:b\r\nX-Fake: test', 'Bearer ' + pair,
      'sk-lm-a:' + 'b'.repeat(2041)])
    assert.equal(validToken(invalid), false);
  const {store} = await fixture(t);
  await store.save(user, pair);
  assert.equal(await store.read(user), pair);
  await store.remove(user);
});

test('round trip, atomic replacement and removal use opaque names and private files', async t => {
  const {store, make, files, directory} = await fixture(t);
  assert.equal(await store.read(user), undefined);
  await store.save(user, token);
  const [file] = await files();
  assert.ok(!(await readFile(file)).includes(token));
  assert.ok(!file.includes('example.test') && !file.includes(token));
  if (process.platform !== 'win32') {
    assert.equal((await stat(directory)).mode & 0o077, 0);
    assert.equal((await stat(file)).mode & 0o077, 0);
  }
  assert.equal(await make().read({id:42,central:'https://example.test/other'}),token);
  await store.save(user, 'new');
  assert.equal(await store.read(user), 'new');
  assert.deepEqual(await files(), [file]);
  await store.remove(user);
  await store.remove(user);
  assert.deepEqual(await files(), []);
});

test('different IDs and origins are isolated even after a blob is copied', async t => {
  const {store,files} = await fixture(t);
  await store.save(user,token);
  const [source] = await files();
  for (const identity of [{...user,id:'42'}, {...user,id:'other'}, {...user,central:'https://else.test'}, {...user,central:'https://example.test:444'}]) {
    assert.equal(await store.read(identity),undefined);
    await store.save(identity,'other');
    const target = (await files()).find(path => path !== source);
    await writeFile(target,await readFile(source));
    await assert.rejects(store.read(identity),failure);
    await store.remove(identity);
    assert.equal(await store.read(user),token);
  }
});

test('requires a supported backend, without raw fallback or leaked errors', async t => {
  const {store,make,safeStorage,files} = await fixture(t);
  for (const name of ['kwallet','kwallet5','kwallet6','gnome_libsecret']) {
    safeStorage.getSelectedStorageBackend = () => name;
    await store.save(user,token);
    assert.equal(await store.read(user),token);
  }
  for (const name of ['unknown','basic_text','other',null]) {
    safeStorage.getSelectedStorageBackend = () => name;
    await assert.rejects(store.save(user,'x'),failure);
    await assert.rejects(store.read(user),failure);
  }
  safeStorage.getSelectedStorageBackend = undefined;
  await assert.rejects(store.read(user),failure);
  const windows = make('win32');
  assert.equal(await windows.read(user),token);
  safeStorage.encryptString = () => { throw Error(token); };
  await assert.rejects(windows.save(user, 'next'),failure);
  assert.equal(await windows.read(user),token);
  assert.equal((await files()).length,1);
  safeStorage.isEncryptionAvailable = () => false;
  await assert.rejects(windows.read(user),failure);
  await assert.rejects(windows.save(user,token),failure);
  await store.remove(user);
  assert.equal(await store.read(user),undefined);
});

test('rejects invalid identities, malformed data and unsuitable tokens without leaking details', async t => {
  const {store, files} = await fixture(t);
  for (const identity of [null, {}, {...user,id:''}, {...user,id:{}}, {...user,id:1.5},
    {...user,central:'file:///tmp/other'}, {...user,central:'https://me:password@example.test'}])
    await assert.rejects(store.save(identity,token),failure);
  await assert.rejects(store.save(user,'x\nAuthorization: other'),failure);
  await store.save(user,token);
  const [path] = await files();
  for (const data of ['', 'invalid', Buffer.alloc(65536)]) {
    await writeFile(path,data);
    await assert.rejects(store.read(user),failure);
  }
  await store.remove(user);
  assert.equal(await store.read(user),undefined);
});

test('never follows a linked storage directory or file', {skip:process.platform==='win32'}, async t => {
  const {store,files,base,directory} = await fixture(t);
  const other = join(base,'other');
  await mkdir(other,{mode:0o700});
  await symlink(other,directory);
  await assert.rejects(store.save(user,token),failure);
  await rm(directory);
  await store.save(user,token);
  const [file] = await files();
  await chmod(file,0o644);
  await assert.rejects(store.read(user),failure);
  const outside = join(other,'outside');
  await writeFile(outside,'original');
  await rm(file);
  await symlink(outside,file);
  await assert.rejects(store.read(user),failure);
  await store.remove(user);
  assert.equal(await readFile(outside,'utf8'),'original');
});

test('a later deletion cannot be overwritten by a queued save', async t => {
  const {store} = await fixture(t);
  await Promise.all([store.save(user,token), store.remove(user)]);
  assert.equal(await store.read(user),undefined);
});

test('captures the requesting identity before queued work, even if the actor object changes', async t => {
  const {store} = await fixture(t);
  const identity = {...user};
  const action = store.save(identity,token);
  identity.id = 'later';
  await action;
  assert.equal(await store.read(identity),undefined);
  assert.equal(await store.read(user),token);
});

test('rejects plaintext, malformed ciphertext payloads and private backend errors', async t => {
  const {store,safeStorage,files} = await fixture(t);
  await store.save(user,token);
  safeStorage.encryptString = text => Buffer.from(text);
  await assert.rejects(store.save(user,'replacement'),failure);
  assert.equal(await store.read(user),token);
  assert.equal((await files()).length,1);
  for (const bad of [null, '{}', '{', JSON.stringify({id:user.id,version:1,origin:'https://example.test',token:'bad value'})]) {
    safeStorage.decryptString = () => bad;
    await assert.rejects(store.read(user),failure);
  }
  safeStorage.decryptString = () => { throw Object.assign(Error('sensitive: '+token),{code:'ENOENT'}); };
  await assert.rejects(store.read(user),failure);
});
