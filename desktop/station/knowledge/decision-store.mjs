import {createHash, randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat, mkdir, open, rename, unlink} from 'node:fs/promises';
import {isAbsolute, join} from 'node:path';

const MAX_BYTES = 4 * 1024 * 1024;
const linuxBackends = new Set(['kwallet', 'kwallet5', 'kwallet6', 'gnome_libsecret']);

function check(value) {
  if (!value) throw Error('decision-store');
}

// Keep the same account boundary as the LM Studio credentials.
function account({id, central}) {
  check(Number.isSafeInteger(id) ||
    (typeof id === 'string' && id.length > 0 && id.length <= 512 && id.trim() === id && !/[\p{Cc}\p{Cf}]/u.test(id)));
  check(typeof central === 'string');
  const url = new URL(central);
  check(['http:', 'https:'].includes(url.protocol) && !url.username && !url.password);
  return {version:1, origin:url.origin, id};
}

function records(entries) {
  return Array.isArray(entries) && entries.every(entry =>
    entry !== null && typeof entry === 'object' && !Array.isArray(entry));
}

function privateEntry(stat) {
  return process.platform === 'win32' || (stat.uid === process.getuid() && !(stat.mode & 0o077));
}

function privateFile(stat) {
  return stat.isFile() && stat.nlink === 1 && privateEntry(stat);
}

async function inspect(path) {
  try { return await lstat(path); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

async function readBlob(path, before) {
  check(privateFile(before));
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    check(privateFile(stat) && stat.dev === before.dev && stat.ino === before.ino &&
      stat.size > 0 && stat.size <= MAX_BYTES);
    const blob = Buffer.alloc(stat.size);
    for (let offset = 0; offset < blob.length;) {
      const {bytesRead} = await file.read(blob, offset, blob.length - offset, offset);
      check(bytesRead > 0);
      offset += bytesRead;
    }
    check((await file.stat()).size === stat.size);
    return blob;
  } finally { await file.close(); }
}

async function replaceBlob(path, blob, valid) {
  const temp = path + '.' + randomUUID() + '.tmp';
  const file = await open(temp, 'wx', 0o600);
  try {
    try {
      check(valid() === true);
      await file.writeFile(blob);
      await file.sync();
    } finally { await file.close(); }
    check(valid() === true);
    await rename(temp, path);
  } catch (error) {
    await unlink(temp).catch(() => {});
    throw error;
  }
}

/** Main process only. The caller supplies a dedicated private directory for decisions. */
export function createDecisionStore({directory, safeStorage, platform = process.platform}) {
  function checkBackend() {
    check(safeStorage.isEncryptionAvailable() === true);
    check(platform === 'win32' ||
      (platform === 'linux' && linuxBackends.has(safeStorage.getSelectedStorageBackend())));
  }

  let pending = Promise.resolve();
  async function run(operation, identity, entries, valid = () => true) {
    // Snapshot the account and records before waiting on any previous operation.
    let owner, plain;
    try {
      owner = account(identity);
      if (operation === 'save') {
        check(Array.isArray(entries));
        if (entries.length === 0) operation = 'clear';
        else {
          plain = JSON.stringify({...owner, entries});
          check(Buffer.byteLength(plain) <= MAX_BYTES);
          // A sparse array or custom toJSON must not replace a readable file with invalid records.
          const serialized = JSON.parse(plain).entries;
          check(records(serialized) && serialized.length === entries.length);
        }
      }
    } catch { throw Error('decision-store'); }

    const result = pending.then(async () => {
      check(isAbsolute(directory) && valid() === true);
      const name = createHash('sha256').update('decisions:').update(JSON.stringify(owner)).digest('hex');
      const path = join(directory, name + '.bin');
      if (operation === 'save') await mkdir(directory, {recursive:true, mode:0o700});
      const folder = await inspect(directory);
      if (!folder && operation !== 'save') return operation === 'read' ? [] : undefined;
      check(folder.isDirectory() && privateEntry(folder));
      const file = await inspect(path);
      if (operation === 'clear') {
        // Even a locked keyring or a corrupt blob must not prevent removal.
        check(valid() === true);
        if (file) await unlink(path);
        return;
      }
      if (operation === 'save') {
        check(!file || privateFile(file));
        checkBackend();
        const blob = safeStorage.encryptString(plain);
        check(Buffer.isBuffer(blob) && blob.length > 0 && blob.length <= MAX_BYTES && !blob.includes(plain));
        await replaceBlob(path, blob, valid);
        return;
      }
      if (!file) return [];
      const blob = await readBlob(path, file);
      checkBackend();
      const value = safeStorage.decryptString(blob);
      check(typeof value === 'string' && Buffer.byteLength(value) <= MAX_BYTES);
      const sealed = JSON.parse(value);
      check(sealed.version === owner.version && sealed.origin === owner.origin &&
        sealed.id === owner.id && records(sealed.entries));
      return sealed.entries;
    }).catch(() => { throw Error('decision-store'); });
    // Drop the result, including any decrypted records, from the queue.
    pending = result.then(() => {}, () => {});
    return result;
  }

  return {
    read:identity => run('read', identity),
    save:(identity, entries, valid) => run('save', identity, entries, valid),
    clear:identity => run('clear', identity)
  };
}
