import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat, open, opendir, readFile, readlink} from 'node:fs/promises';
import {isAbsolute, join, normalize, sep} from 'node:path';

const directoryFlags = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;
const fileFlags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
const rootFd = handle => '/proc/self/fd/' + handle.fd;
const recoverable = new Set(['EACCES', 'EPERM', 'ENOENT', 'ENOTDIR', 'ELOOP', 'ESTALE', 'ENXIO', 'EISDIR', 'ENAMETOOLONG', 'EIO']);
const changed = Symbol('file changed');
const limit = Symbol('scan limit');
const blockSize = 128 * 1024;
const displayLimit = 250;

async function mountId(handle) {
  const info = await readFile('/proc/self/fdinfo/' + handle.fd, 'utf8');
  const id = /^mnt_id:\s+(\d+)$/m.exec(info)?.[1];
  if (!id) throw new Error('Mount identity unavailable.');
  return id;
}

function sameFile(a, b) {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size &&
    a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs && b.nlink === 1n && b.isFile();
}

function hiddenOrAmbiguous(name) {
  return name.startsWith('.') || name.includes('\uFFFD') || /[\p{Cc}\p{Cf}]/u.test(name);
}

// Linux directory descriptors anchor traversal. O_NOFOLLOW applies at every name, not just the leaf.
async function withDirectory(parent, names, use) {
  const handles = [];
  let directory = parent;
  try {
    for (const name of names) {
      directory = await open(join(rootFd(directory), name), directoryFlags);
      handles.push(directory);
    }
    return await use(directory);
  } finally {
    for (const handle of handles.reverse()) await handle.close();
  }
}

/** Scan one explicitly selected Linux directory and return bounded, relative names of byte-identical files. */
export async function scanDuplicates(folder, {signal, timeoutMs = 30_000, maxEntries = 10_000, maxBytes = 1024 ** 3} = {}) {
  if (process.platform !== 'linux' || !isAbsolute(folder) || normalize(folder) !== folder || folder === sep) {
    throw new Error('Выберите отдельный каталог на Linux.');
  }
  const clock = AbortSignal.timeout(timeoutMs);
  const check = () => {
    signal?.throwIfAborted();
    if (clock.aborted) throw limit;
  };
  let entries = 0, skipped = 0, byteCount = 0, shown = 0, omitted = false;
  const groups = [];
  const candidates = new Map();

  async function tryRead(task) {
    try { return await task(); }
    catch (error) {
      check();
      if (error !== changed && !recoverable.has(error?.code)) throw error;
      skipped++;
    }
  }

  try {
    check();
    const systemRoot = await open(sep, directoryFlags);
    try {
      await withDirectory(systemRoot, folder.slice(1).split(sep), async selected => {
        if (await readlink(rootFd(selected)) !== folder) throw changed;
        const volume = (await selected.stat({bigint: true})).dev;
        const mount = await mountId(selected);

        async function walk(directory, parents) {
          check();
          if (parents.length > 32 || await readlink(rootFd(directory)) !== join(folder, ...parents)) {
            skipped++;
            return;
          }
          const children = await opendir(rootFd(directory));
          for await (const child of children) {
            check();
            if (++entries > maxEntries) throw limit;
            if (hiddenOrAmbiguous(child.name)) { skipped++; continue; }
            const names = [...parents, child.name];
            if (child.isDirectory()) {
              await tryRead(() => withDirectory(directory, [child.name], async nested => {
                if (await mountId(nested) !== mount) throw changed;
                await walk(nested, names);
              }));
            } else if (child.isFile()) {
              await tryRead(async () => {
                const meta = await lstat(join(rootFd(directory), child.name), {bigint: true});
                if (!meta.isFile() || meta.dev !== volume || meta.nlink !== 1n) throw changed;
                const bucket = candidates.get(meta.size) ?? [];
                bucket.push({names, meta});
                candidates.set(meta.size, bucket);
              });
            } else skipped++;
          }
        }

        function candidateFile(candidate, use) {
          const {names, meta} = candidate;
          return withDirectory(selected, names.slice(0, -1), async parent => {
            check();
            const file = await open(join(rootFd(parent), names.at(-1)), fileFlags);
            try {
              const expected = join(folder, ...names);
              if (await mountId(file) !== mount || await readlink(rootFd(file)) !== expected ||
                  !sameFile(meta, await file.stat({bigint: true}))) throw changed;
              const value = await use(file);
              check();
              if (await readlink(rootFd(file)) !== expected || !sameFile(meta, await file.stat({bigint: true}))) throw changed;
              return value;
            } finally { await file.close(); }
          });
        }

        async function read(file, buffer) {
          check();
          const max = Math.min(buffer.length, maxBytes - byteCount);
          if (max <= 0) throw limit;
          const {bytesRead} = await file.read(buffer, 0, max, null);
          byteCount += bytesRead;
          return buffer.subarray(0, bytesRead);
        }

        const left = Buffer.alloc(blockSize), right = Buffer.alloc(blockSize);
        async function digest(file) {
          const hash = createHash('sha256');
          for (let block; (block = await read(file, left)).length;) hash.update(block);
          return hash.digest('hex');
        }
        async function identical(first, second) {
          for (;;) {
            const a = await read(first, left);
            const b = await read(second, right);
            if (!a.equals(b)) return false;
            if (!a.length) return true;
          }
        }

        await walk(selected, []);
        for (const [size, bucket] of candidates) {
          check();
          if (bucket.length < 2) continue;
          const hashed = new Map();
          for (const candidate of bucket) {
            const hash = await tryRead(() => candidateFile(candidate, digest));
            if (hash === undefined) continue;
            const matches = hashed.get(hash) ?? [];
            matches.push(candidate);
            hashed.set(hash, matches);
          }
          for (const matches of hashed.values()) {
            if (matches.length < 2) continue;
            if (shown + 2 > displayLimit) { omitted = true; continue; }
            const files = [matches[0]];
            for (const candidate of matches.slice(1)) {
              if (shown + files.length >= displayLimit) { omitted = true; break; }
              const match = await tryRead(() => candidateFile(files[0], a => candidateFile(candidate, b => identical(a, b))));
              if (match) files.push(candidate);
            }
            if (files.length > 1) {
              shown += files.length;
              groups.push({size: Number(size), files: files.map(file => file.names.join('/')).sort()});
            }
          }
        }
      });
    } finally { await systemRoot.close(); }
    check();
    return {status: 'complete', groups, skipped, omitted};
  } catch (error) {
    signal?.throwIfAborted();
    if (error === limit || clock.aborted) return {status: 'limited', groups: [], skipped, omitted: false};
    throw new Error('Каталог недоступен. Выберите доступную локальную папку без символических ссылок.');
  }
}

/** One operation at a time. Only the native directory chooser can name the scan root. */
export function createDuplicateSearch({authorize, choose, scan = scanDuplicates}) {
  let operation;
  return {
    get active() { return Boolean(operation); },
    cancel() { operation?.abort(); },
    async start() {
      if (operation) throw new Error('Поиск уже выполняется.');
      const current = new AbortController();
      operation = current;
      try {
        const owner = await authorize();
        current.signal.throwIfAborted();
        const folder = await choose();
        if (!folder || current.signal.aborted) return {status: 'cancelled'};
        if (await authorize() !== owner) return {status: 'cancelled'};
        current.signal.throwIfAborted();
        const result = await scan(folder, {signal: current.signal});
        current.signal.throwIfAborted();
        if (await authorize() !== owner || current.signal.aborted) return {status: 'cancelled'};
        return result;
      } catch (error) {
        if (current.signal.aborted) return {status: 'cancelled'};
        throw error;
      } finally { operation = undefined; }
    }
  };
}
