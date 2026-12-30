import {lstat, realpath} from 'node:fs/promises';
import {isAbsolute, join, relative, resolve, sep} from 'node:path';

const check = ok => { if (!ok) throw Error('obsidian'); };

async function inspect(path, directory) {
  check(isAbsolute(path) && resolve(path) === path && !/[\p{Cc}]/u.test(path) &&
    (process.platform !== 'win32' || /^[A-Za-z]:\\/.test(path)));
  const stat = await lstat(path, {bigint:true});
  check((directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1n) &&
    !stat.isSymbolicLink() && await realpath(path) === path);
  return stat;
}

// Obsidian resolves an absolute path only inside a registered vault. A new
// folder must be explicitly opened as a vault by its owner. No registry edits.
async function vaultRoot(folder) {
  try { return (await lstat(join(folder, '.obsidian'))).isDirectory(); }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

/** Main-process adapter. All paths originate in a native picker or a checked index. */
export function createObsidian({hasHandler,openExternal,openFolder,showLocation}) {
  return async function open({folder,file,parent,valid,language}) {
    const before = await inspect(folder,true);
    if (parent) check(resolve(folder,'..') === parent);
    if (file) {
      const path = relative(folder,file);
      check(path && !isAbsolute(path) && !path.split(sep).includes('..') && /\.md$/i.test(file));
      await inspect(file,false);
    }
    const known = await vaultRoot(folder) || (parent && await vaultRoot(parent));
    async function verify() {
      const current = await inspect(folder,true);
      check(before.dev === current.dev && before.ino === current.ino);
      if (file) await inspect(file,false);
      check(valid());
    }
    let choose = false;
    // Do not guess by vault name. Two owners can have folders named "Notes".
    // A # is an Obsidian heading selector even when percent-encoded.
    let registered = false;
    try { registered = !!hasHandler(); } catch { /* No protocol resolver on this desktop. */ }
    if (!(file || folder).includes('#') && registered) {
      await verify();
      try {
        if (known) {
          await openExternal('obsidian://open?path=' + encodeURIComponent(file || folder));
          return 'requested';
        }
        await openExternal('obsidian://choose-vault');
        choose = true;
      } catch { /* Missing or unusable protocol registration. Reveal the folder below. */ }
    }
    await verify();
    let shown = false;
    try { shown = await openFolder(folder) === ''; } catch { /* Use native text fallback. */ }
    if (!shown) {
      check(valid());
      await showLocation(folder,language);
    }
    return choose ? 'choose' : shown ? 'folder' : 'saved';
  };
}
