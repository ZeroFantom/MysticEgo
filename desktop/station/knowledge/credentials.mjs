import {createHash, randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat, mkdir, open, rename, unlink} from 'node:fs/promises';
import {isAbsolute, join} from 'node:path';

const MAX_BLOB = 32 * 1024;
const linuxBackends = new Set(['kwallet', 'kwallet5', 'kwallet6', 'gnome_libsecret']);

// Accept RFC 6750 b64token and LM Studio's separate ID:secret format.
// Only the provider-specific prefix permits a single colon.
export function validToken(value) {
  return typeof value === 'string' && value.length <= 2048 &&
    (/^[a-zA-Z0-9._~+/-]+=*$/.test(value) || /^sk-lm-[a-zA-Z0-9_-]+:[a-zA-Z0-9_-]+$/.test(value));
}

function requireValid(value) {
  if (!value) throw Error('credential-store');
}

function account({id, central}) {
  requireValid(Number.isSafeInteger(id) ||
    (typeof id === 'string' && id.length > 0 && id.length <= 512 && id.trim() === id && !/[\p{Cc}\p{Cf}]/u.test(id)));
  requireValid(typeof central === 'string');
  const url = new URL(central);
  requireValid(['http:', 'https:'].includes(url.protocol) && !url.username && !url.password);
  return {version:1, origin:url.origin, id};
}

function privateEntry(stat) {
  return process.platform === 'win32' || (stat.uid === process.getuid() && !(stat.mode & 0o077));
}

async function inspect(path) {
  try { return await lstat(path); }
  catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
}

// Read via a single bounded descriptor, rejecting links and non-regular files.
async function readBlob(path, before) {
  requireValid(before.isFile() && before.nlink === 1 && privateEntry(before));
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    requireValid(stat.dev === before.dev && stat.ino === before.ino && stat.isFile() &&
      stat.nlink === 1 && privateEntry(stat) && stat.size > 0 && stat.size <= MAX_BLOB);
    const blob = Buffer.alloc(stat.size);
    requireValid((await file.read(blob)).bytesRead === blob.length);
    return blob;
  } finally { await file.close(); }
}

async function replaceBlob(path, blob) {
  requireValid(Buffer.isBuffer(blob) && blob.length > 0 && blob.length <= MAX_BLOB);
  const temp = path + '.' + randomUUID() + '.tmp';
  const file = await open(temp, 'wx', 0o600);
  try {
    try {
      await file.writeFile(blob);
      await file.sync();
    } finally { await file.close(); }
    await rename(temp, path);
  } catch (error) {
    await unlink(temp).catch(() => {});
    throw error;
  }
}

/** Main process only. The caller supplies Audit’s private directory and Electron safeStorage. */
export function createCredentialStore({safeStorage, directory, platform = process.platform}) {
  function checkBackend() {
    requireValid(safeStorage.isEncryptionAvailable() === true);
    requireValid(platform === 'win32' ||
      (platform === 'linux' && linuxBackends.has(safeStorage.getSelectedStorageBackend())));
  }

  // Serialise operations so that a later removal wins over an unfinished save.
  let pending = Promise.resolve();
  async function run(operation, identity, token) {
    // Capture only the owner's immutable properties before waiting for a prior write.
    let owner;
    try { owner = account(identity); }
    catch { throw Error('credential-store'); }
    const result = pending.then(async () => {
      requireValid(isAbsolute(directory));
      const name = createHash('sha256').update(JSON.stringify(owner)).digest('hex');
      const path = join(directory, name + '.bin');
      if (operation === 'save') {
        requireValid(validToken(token));
        await mkdir(directory, {recursive:true, mode:0o700});
      }
      const folder = await inspect(directory);
      if (!folder && operation !== 'save') return;
      requireValid(folder.isDirectory() && privateEntry(folder));

      if (operation === 'save') {
        checkBackend();
        const clear = JSON.stringify({...owner, token});
        const blob = safeStorage.encryptString(clear);
        requireValid(Buffer.isBuffer(blob) && !blob.equals(Buffer.from(clear)));
        await replaceBlob(path, blob);
        return;
      }
      const file = await inspect(path);
      if (!file) return;
      if (operation === 'remove') {
        await unlink(path);
        return;
      }
      const blob = await readBlob(path, file);
      checkBackend();
      const sealed = JSON.parse(safeStorage.decryptString(blob));
      requireValid(sealed.version === owner.version && sealed.origin === owner.origin &&
        sealed.id === owner.id && validToken(sealed.token));
      return sealed.token;
    }).catch(() => { throw Error('credential-store'); });
    // Do not retain the last token or a failed operation in the queue.
    pending = result.then(() => {}, () => {});
    return result;
  }

  return {
    read:identity => run('read', identity),
    save:(identity, token) => run('save', identity, token),
    remove:identity => run('remove', identity)
  };
}
