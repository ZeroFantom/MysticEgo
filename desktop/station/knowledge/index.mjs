import {constants} from 'node:fs';
import {lstat, open, opendir, readFile, readlink, realpath} from 'node:fs/promises';
import {basename, isAbsolute, join, parse, resolve} from 'node:path';
import {parseMetadata} from './metadata.mjs';
import {buildGraph} from './graph.mjs';

const MAX_NOTES = 500, MAX_ENTRIES = 5000, MAX_DEPTH = 20;
const MAX_FILE = 512 * 1024, MAX_TOTAL = 8 * 1024 * 1024;
const linux = process.platform === 'linux';
const skip = Symbol('unreadable or unsafe entry');
const limit = Symbol('scan limit');
const decoder = new TextDecoder('utf-8', {fatal: true});
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const fold = value => value.normalize('NFC').toLowerCase();
const unsafe = /[\p{Cc}\p{Cf}\\:\uFFFD]/u;
const details = new WeakMap();

/** One-based source line of the note body after removal of front matter. */
export function bodyStart(note) {
  return details.get(note)?.start ?? 1;
}

// No YAML deserialisation, Markdown rendering, plugin execution or link resolution.
function parseNote(path, bytes) {
  let body = decoder.decode(bytes).replace(/\r\n?/g, '\n');
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(body)) throw skip;
  let start = 1, frontmatter = '';
  if (/^---[ \t]*(?:\n|$)/.test(body)) {
    const end = /\n(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(body);
    if (!end) throw skip; // Never fall back to exposing malformed front matter.
    frontmatter = body.slice(body.indexOf('\n') + 1, end.index);
    const offset = end.index + end[0].length;
    start += body.slice(0, offset).split('\n').length - 1;
    body = body.slice(offset);
  }
  // Avoid pathological Unicode normalisation of corrupted or adversarial notes.
  if (!body.trim() || /\p{M}{64}/u.test(body)) throw skip;
  const metadata = parseMetadata(body, frontmatter, start);
  const links = new Set();
  for (const {target} of metadata.refs) {
    // Relative navigation is resolved only by the graph within the selected snapshot.
    if (target && !target.split('/').some(part => part.startsWith('.'))) links.add(target);
  }
  const note = {path, title: metadata.title || basename(path).slice(0, -3), body, links: [...links]};
  // Keep the search metadata private to the snapshot. No raw front matter in the note or IPC.
  details.set(note, {start, text: fold(body), metadata, aliases: metadata.aliases.map(fold)});
  return note;
}

async function mountId(fd) {
  const stat = await readFile('/proc/self/fdinfo/' + fd, 'utf8');
  const id = /^mnt_id:\s+(\d+)$/m.exec(stat)?.[1];
  if (!id) throw skip;
  return id;
}

function sameEntry(a, b) {
  return a.dev === b.dev && a.ino === b.ino && a.isDirectory() === b.isDirectory() &&
    (a.isDirectory() || (a.isFile() && b.isFile() && a.nlink === 1n && b.nlink === 1n &&
      a.size === b.size && a.ctimeNs === b.ctimeNs && a.mtimeNs === b.mtimeNs));
}

/** Read one user-selected local vault. All note contents remain in the returned snapshot. */
export async function indexVault(root, {signal} = {}) {
  const notes = [];
  let skipped = 0, truncated = false, entries = 0, bytes = 0, device, mount;
  const deadline = AbortSignal.timeout(15_000);
  function check() {
    signal?.throwIfAborted();
    if (deadline.aborted) throw limit;
  }

  // Pin Linux directories by descriptor. Elsewhere recheck the canonical path and
  // identity before and after each read, including the opened file's own identity.
  async function visit(actual, path, depth) {
    check();
    const expected = path ? join(root, path) : root;
    const before = await lstat(actual, {bigint: true});
    if (device === undefined) device = before.dev;
    if (before.dev !== device || before.isSymbolicLink()) throw skip;
    const dir = before.isDirectory();
    if (dir && depth > MAX_DEPTH) { truncated = true; throw skip; }
    if (!dir) {
      if (!path || !before.isFile() || before.nlink !== 1n || !/\.md$/i.test(path)) throw skip;
      if (before.size > MAX_FILE) { truncated = true; throw skip; }
      if (notes.length >= MAX_NOTES || bytes + Number(before.size) > MAX_TOTAL) throw limit;
    }
    if (!linux && await realpath(actual) !== expected) throw skip;
    const flags = constants.O_RDONLY | constants.O_NOFOLLOW |
      (dir ? constants.O_DIRECTORY : constants.O_NONBLOCK);
    const handle = linux || !dir ? await open(actual, flags) : null;
    try {
      const bound = linux ? '/proc/self/fd/' + handle.fd : actual;
      async function verify() {
        const stat = handle ? await handle.stat({bigint: true}) : await lstat(actual, {bigint: true});
        if (!sameEntry(before, stat)) throw skip;
        if (linux) {
          if (await readlink(bound) !== expected) throw skip;
          const id = await mountId(handle.fd);
          if (mount === undefined) mount = id;
          if (id !== mount) throw skip;
        } else if (await realpath(actual) !== expected ||
                   !sameEntry(before, await lstat(actual, {bigint: true}))) throw skip;
        check();
      }
      await verify();
      if (dir) {
        const children = await opendir(bound);
        for await (const child of children) {
          check();
          if (++entries > MAX_ENTRIES) throw limit;
          const name = child.name;
          if (name.startsWith('.') || unsafe.test(name) || name.toLowerCase() === 'node_modules' ||
              (!child.isDirectory() && !(child.isFile() && /\.md$/i.test(name)))) {
            skipped++;
            continue;
          }
          const subpath = path ? path + '/' + name : name;
          if (subpath.length > 1024) {
            truncated = true;
            skipped++;
            continue;
          }
          try { await visit(join(bound, name), subpath, depth + 1); }
          catch (error) {
            check();
            if (error === limit) throw error;
            skipped++;
          }
        }
      } else {
        const buffer = Buffer.alloc(Number(before.size));
        bytes += buffer.length;
        for (let offset = 0; offset < buffer.length;) {
          check();
          const {bytesRead} = await handle.read(buffer, offset, buffer.length - offset, offset);
          if (!bytesRead) throw skip;
          offset += bytesRead;
        }
        await verify();
        notes.push(parseNote(path, buffer));
      }
    } finally { await handle?.close(); }
  }

  try {
    check();
    if (!isAbsolute(root) || resolve(root) !== root || root === parse(root).root ||
        basename(root).startsWith('.') || (process.platform === 'win32' && !/^[a-z]:\\/i.test(root)) ||
        await realpath(root) !== root) throw skip;
    await visit(root, '', 0);
    check();
  } catch (error) {
    signal?.throwIfAborted();
    if (error !== limit) throw Error('vault-unavailable');
    truncated = true;
  }
  notes.sort((a, b) => compare(a.path, b.path));
  const graph = buildGraph(notes, note => details.get(note).metadata);
  signal?.throwIfAborted();
  return {notes, skipped, truncated, graph};
}

function clip(text, match, length) {
  let left = Math.max(0, Math.min(match - 64, text.length - length));
  if (left && /[\uDC00-\uDFFF]/.test(text[left])) left++;
  let end = left + length;
  if (end < text.length && /[\uDC00-\uDFFF]/.test(text[end])) end--;
  return text.slice(left, end);
}

// The display title can be a private filename. Cite only the body, even on a
// filename-only match. Prefer a line containing several query terms to an H1.
function citation({note, text, start}, phrase, terms) {
  const {path, title, body, links} = note;
  const lines = body.split('\n');
  const present = terms.filter(term => text.includes(term));
  const hasPhrase = text.includes(phrase);
  let best = -1, index = 0, position = 0;
  let row = 0;
  for (const source of text.split('\n')) {
    if (source.trim()) {
      const exact = hasPhrase ? source.indexOf(phrase) : -1;
      let score = exact < 0 ? 0 : present.length + 1;
      let first = Infinity;
      for (const term of present) {
        const pos = source.indexOf(term);
        if (pos >= 0) { score++; first = Math.min(first, pos); }
      }
      if (score > best) {
        best = score;
        index = row;
        position = exact >= 0 ? exact : Number.isFinite(first) ? first : source.search(/\S/);
      }
      if (exact >= 0 || (!hasPhrase && score === present.length)) break;
    }
    row++;
  }
  let source = lines[index];
  // Keep the original line and include the first paragraph line under a chain
  // of headings. Do not cross a sibling heading or copy an unbounded section.
  const heading = /^ {0,3}(#{1,6})(?:[ \t]|$)/;
  const level = heading.exec(source)?.[1].length;
  if (level) {
    for (let i = index + 1; i < lines.length && i <= index + 12 && source.length < 500; i++) {
      const next = heading.exec(lines[i])?.[1].length;
      if (next && next <= level) break;
      source += '\n' + lines[i];
      if (!next && lines[i].trim()) break;
    }
  }
  // Character offsets in decomposed text may differ from the folded search index.
  if (source.length > 500) source = source.normalize('NFC');
  const excerpt = clip(source, position, 500);
  return {path, title, excerpt, line: start + index, links: [...links]};
}

/** Return one plain-text citation per note, never the whole index or an absolute path. */
export function searchNotes(notes, query, limit = 8) {
  if (typeof query !== 'string' || query.length > 400 || !Number.isInteger(limit) || limit < 1) return [];
  const phrase = fold(query.trim().replace(/\s+/gu, ' '));
  const words = [...new Set(phrase.match(/[\p{L}\p{M}\p{N}]+/gu))];
  if (!words.length) return [];
  // A conjunction such as «и» can match nearly every title. Keep exact phrase
  // scoring and literal short queries, including numbers and single CJK letters.
  const keywords = words.filter(word => !/^(?:и|или|когда|где|a|an|the|and|or|when|where)$/.test(word));
  const terms = (keywords.length ? keywords : words).slice(0, 16);
  const matches = [];
  for (const note of notes) {
    const {start, text, aliases = []} = details.get(note) ?? {start: 1, text: fold(note.body)};
    const label = fold(note.title), targets = fold(note.links.join('\n'));
    let score = 0;
    for (const term of terms) {
      if (label.includes(term) || aliases.some(alias => alias.includes(term))) score += 5;
      else if (targets.includes(term)) score += 3;
      else if (text.includes(term)) score++;
    }
    if (!score) continue;
    if (text.includes(phrase)) score += 4;
    if (label === phrase || aliases.includes(phrase)) score += 12;
    matches.push({score, note, start, text});
  }
  matches.sort((a, b) => b.score - a.score || compare(a.note.path, b.note.path));
  return matches.slice(0, Math.min(limit, 20)).map(match => citation(match, phrase, terms));
}
