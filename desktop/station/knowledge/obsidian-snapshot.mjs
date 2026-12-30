import {constants} from 'node:fs';
import {lstat, mkdtemp, open, realpath, rmdir, unlink} from 'node:fs/promises';
import {basename, isAbsolute, join, resolve} from 'node:path';

const labels = {
  ru: {
    title:'Память ассистента', user:'Ваше сообщение', assistant:'Предположение ассистента',
    message:'Сообщение', updated:'Сохранено', version:'Версия', expires:'В Audit до', notes:'Записи',
    empty:'В журнале пока нет сохранённых решений.',
    warning:'Это отдельная незашифрованная копия. Изменения, удаление и сроки хранения в Audit на неё не влияют.'
  },
  en: {
    title:'Assistant memory', user:'Your message', assistant:'Assistant assumption',
    message:'Message', updated:'Saved', version:'Version', expires:'Expires in Audit', notes:'Entries',
    empty:'There are no saved decisions yet.',
    warning:'This is a separate, unencrypted copy. Changes, deletions and expiry in Audit do not affect it.'
  },
  'zh-CN': {
    title:'助手记忆', user:'你的消息', assistant:'助手的推测',
    message:'消息时间', updated:'保存时间', version:'版本', expires:'在 Audit 中的到期时间', notes:'记录',
    empty:'尚未保存任何决策。',
    warning:'这是独立的未加密副本。Audit 中的修改、删除和保存期限不会影响此副本。'
  },
  ko: {
    title:'도우미 메모리', user:'내 메시지', assistant:'도우미의 추정',
    message:'메시지 시각', updated:'저장 시각', version:'버전', expires:'Audit 만료일', notes:'기록',
    empty:'아직 저장한 결정이 없습니다.',
    warning:'별도의 암호화되지 않은 사본입니다. Audit에서 변경되거나 삭제되거나 만료되어도 이 사본은 유지됩니다.'
  }
};

function check(value) {
  if (!value) throw Error('snapshot');
}

const stamp = date => new Date(date).toISOString().replace('T', ' ').replace('Z', ' UTC');
const link = (name, title) => '[[' + name + '|' + title + ']]';

// Keep all user/model text in a literal, language-free code block. An embedded
// fence, HTML tag, URL or wiki link must never turn into active Markdown.
function literal(text) {
  check(typeof text === 'string' && text.trim() && text.length <= 2000 && text.isWellFormed() &&
    !/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(text));
  const size = Math.max(3, ...[...text.matchAll(/`+/g)].map(m => m[0].length + 1));
  const fence = '`'.repeat(size);
  return [fence, text.replace(/\r\n?/g, '\n'), fence].join('\n');
}

// Keep each page below the graph's 32-link limit, including its backlink.
// Namespace filenames by snapshot so multiple copies in one vault stay separate.
function pages(entries, t, namespace) {
  const size = 25, files = new Map(), home = '00 ' + namespace;
  const title = 'Audit · ' + t.title;
  const top = ['# ' + title, t.warning, '## ' + t.notes + ' · ' + entries.length];
  if (!entries.length) top.push(t.empty);
  for (let offset = 0; offset < entries.length; offset += size) {
    const group = entries.slice(offset, offset + size);
    const section = t.notes + ' ' + (offset + 1) + '–' + (offset + group.length);
    const paged = entries.length > size;
    const parent = paged ? section + ' · ' + namespace : home;
    const rows = [];
    for (const [i, item] of group.entries()) {
      check(['user','assistant'].includes(item.role) && Number.isSafeInteger(item.version) && item.version > 0);
      const n = String(offset + i + 1).padStart(3, '0');
      const name = n + ' · ' + namespace;
      const label = n + ' · ' + t[item.role];
      const saved = stamp(item.updatedAt);
      rows.push('- ' + link(name, label) + ' · ' + saved);
      files.set(name, [
        '# ' + label, literal(item.text),
        ['- ' + t.message + ' · ' + stamp(item.sourceAt), '- ' + t.updated + ' · ' + saved,
          '- ' + t.version + ' · ' + item.version, '- ' + t.expires + ' · ' + stamp(item.expiresAt)].join('\n'),
        t.warning, link(parent, paged ? section : title)
      ]);
    }
    if (paged) {
      files.set(parent, ['# ' + section, rows.join('\n'), link(home, title)]);
      top.push('- ' + link(parent, section));
    } else top.push(rows.join('\n'));
  }
  files.set(home, top);
  return {files, home};
}

const info = path => lstat(path, {bigint:true});
const same = (a,b) => a.dev === b.dev && a.ino === b.ino;

async function unchanged({path, stat, written}) {
  const current = await info(path);
  return current.isFile() && current.nlink === 1n && same(current,stat) &&
    (!written || (written.size === current.size && written.ctimeNs === current.ctimeNs));
}

async function directory(path, original) {
  check(await realpath(path) === path);
  const stat = await info(path);
  check(stat.isDirectory() && (!original || same(stat, original)));
  return stat;
}

/** Write a new, independent Markdown folder after explicit owner confirmation.
 * The native picker supplies parent. The caller rechecks session and expiry in valid. */
export async function writeSnapshot({parent, entries, valid, language = 'en'}) {
  const created = [];
  let folder, original, handle, base;
  try {
    check(isAbsolute(parent) && resolve(parent) === parent && !parent.startsWith('//') && !/\p{Cc}/u.test(parent) &&
      (process.platform !== 'win32' || /^[a-z]:\\/i.test(parent)));
    check(valid() === true && Array.isArray(entries) && entries.length <= 200 && Object.hasOwn(labels, language));
    const records = entries.map(({role, text, version, sourceAt, updatedAt, expiresAt}) =>
      ({role, text, version, sourceAt, updatedAt, expiresAt}));
    const owner = await directory(parent);
    const prefix = 'Audit ' + new Date().toISOString().slice(0,19).replace('T',' ').replaceAll(':','-') + ' ';
    folder = await mkdtemp(join(parent, prefix));
    original = await directory(folder);
    check(process.platform === 'win32' || (original.uid === BigInt(process.getuid()) && !(original.mode & 0o077n)));
    await directory(parent, owner);
    // Pin the destination on Linux. Check canonical paths and identities on
    // both platforms before touching file contents and again before handoff.
    if (process.platform === 'linux') {
      handle = await open(folder, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
      check(same(original, await handle.stat({bigint:true})));
    }
    base = handle ? '/proc/self/fd/' + handle.fd : folder;
    const {files, home} = pages(records, labels[language], basename(folder));
    for (const [name, lines] of files) {
      check(valid() === true);
      await directory(folder, original);
      const item = {path:join(base, name + '.md')};
      const file = await open(item.path, 'wx', 0o600);
      try {
        item.stat = await file.stat({bigint:true});
        created.push(item);
        check(valid() === true && await unchanged(item));
        await directory(folder, original);
        await file.writeFile(lines.join('\n\n') + '\n');
      } finally { await file.close(); }
      item.written = await info(item.path);
    }
    await directory(parent, owner);
    await directory(folder, original);
    for (const item of created) check(await unchanged(item));
    check(valid() === true);
    return {folder, file:join(folder, home + '.md')};
  } catch {
    // Never recursively delete a user folder or remove a replacement file.
    for (const item of created) {
      try {
        if (!handle) await directory(folder, original);
        if (await unchanged(item)) await unlink(item.path);
      } catch { /* No longer our file or directory. */ }
    }
    if (original) {
      try { await directory(folder, original); await rmdir(folder); } catch { /* Moved or non-empty. */ }
    }
    throw Error('snapshot');
  } finally { await handle?.close(); }
}
