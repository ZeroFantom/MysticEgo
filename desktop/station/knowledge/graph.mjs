const MAX_EDGES = 32;
const fold = text => text.normalize('NFC').toLowerCase();
const stem = path => path.replace(/\.md$/i, '');
const unsafe = /[\p{Cc}\p{Cf}\\:\uFFFD]/u;

// null means a collision, including differently cased names on Linux.
// Multiple spellings for the same file are harmless.
function register(index, name, value) {
  const key = fold(name);
  if (!index.has(key)) index.set(key, value);
  else if (index.get(key) !== value) index.set(key, null);
}

// Invalid targets are ignored (false). Distinguish an unavailable note
// (undefined) from a reference with multiple possible destinations (null).
function resolveTarget(source, target, names, paths) {
  if (!target) return source;
  const key = fold(stem(target));
  const parts = key.split('/');
  const folder = source.split('/').slice(0, -1);
  let start = 0;
  while (parts[start] === '.' || parts[start] === '..') {
    if (parts[start] === '..' && !folder.pop()) return false;
    start++;
  }
  const rest = parts.slice(start);
  if (!rest.length || rest.some(part => !part || part.startsWith('.') || part === 'node_modules'))
    return false;
  if (!start && rest.length === 1) return names.get(key);
  const local = paths.get(fold([...folder, ...rest].join('/')));
  if (start) return local;
  // A slash without a dot prefix can denote either a vault path or a sibling folder.
  const root = paths.get(key);
  if (root === undefined) return local;
  if (local === undefined || local === root) return root;
  return null;
}

/** Resolve wiki links solely against this snapshot. No filesystem lookups or recursive traversal. */
export function buildGraph(notes, metadata) {
  const paths = new Map(), names = new Map(), headings = new Map();
  const graph = new Map(), references = new Map();
  // Stable order also determines which backlinks survive the per-note cap.
  for (const note of [...notes].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)) {
    const {path} = note;
    const info = metadata(note) ?? {};
    register(paths, stem(path), path);
    register(names, stem(path.split('/').at(-1)), path);
    for (const alias of info.aliases ?? []) register(names, alias, path);
    const sections = new Map();
    for (const {title, line} of info.headings ?? []) register(sections, title, line);
    headings.set(path, sections);
    references.set(path, info.refs ?? []);
    graph.set(path, {outgoing:[], incoming:[], truncated:!!info.truncated});
  }
  for (const [source, refs] of references) {
    const node = graph.get(source);
    for (const {target = '', anchor = '', line} of refs) {
      if ((!target && !anchor) || unsafe.test(target) || /[\p{Cc}\p{Cf}]/u.test(anchor)) continue;
      const path = resolveTarget(source, target, names, paths);
      if (path === false) continue;
      if (node.outgoing.length === MAX_EDGES) { node.truncated = true; break; }
      const label = anchor ? target + '#' + anchor : target;
      const section = path && anchor ? headings.get(path).get(fold(anchor)) : undefined;
      if (path === null || section === null) {
        node.outgoing.push({target:label, status:'ambiguous'});
      } else if (!path) {
        node.outgoing.push({target:label, status:'missing'});
      } else if (anchor && !section) {
        node.outgoing.push({target:label, status:'anchor', path});
      } else {
        const edge = {target:label, status:'resolved', path};
        if (section) edge.line = section;
        node.outgoing.push(edge);
        const destination = graph.get(path);
        if (destination.incoming.some(link => link.path === source && link.line === line)) continue;
        if (destination.incoming.length === MAX_EDGES) destination.truncated = true;
        else destination.incoming.push({path:source, line});
      }
    }
  }
  return graph;
}
