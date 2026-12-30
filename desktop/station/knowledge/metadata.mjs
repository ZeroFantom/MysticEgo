const MAX_REFS = 32, MAX_HEADINGS = 128, MAX_ALIASES = 16, MAX_KEY = 200;
const unsafe = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\uFFFD]/u;

// Keep identifiers intact. Truncating a name could resolve a different note.
function key(value, result) {
  if (value.length > MAX_KEY) { result.truncated = true; return ''; }
  if (unsafe.test(value)) return '';
  const name = value.trim().normalize('NFC');
  if (name.length > MAX_KEY) { result.truncated = true; return ''; }
  return name;
}

function safePath(value) {
  if (!value || /[:\\|#\[\]]/.test(value)) return false;
  const parts = value.split('/');
  return !['.', '..'].includes(parts.at(-1)) &&
    parts.every(part => part && (!part.startsWith('.') || part === '.' || part === '..'));
}

// A small whitelist of plain scalars and one-line lists. Never deserialize YAML
// objects, follow aliases, expand tags or pass other front matter to the graph.
function simpleValues(text) {
  if (!text.startsWith('[')) return [text];
  if (!text.endsWith(']')) return [];
  const values = [];
  let start = 1, quote = '';
  for (let i = 1; i < text.length - 1; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '[' || ch === ']' || ch === '{' || ch === '}') {
      return [];
    } else if (ch === ',') {
      values.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  if (quote) return [];
  values.push(text.slice(start, -1).trim());
  return values;
}

function readAliases(text, result) {
  if (text.length > 64 * 1024) { result.truncated = true; return; }
  let block = false, indent;
  for (const raw of text.split('\n')) {
    const comment = raw.search(/(?:^|[ \t])#/);
    const line = (comment < 0 ? raw : raw.slice(0, comment)).trimEnd();
    if (!line) continue;
    const field = /^alias(?:es)?[ \t]*:(?=[ \t]|$)/.exec(line);
    let value;
    if (field) {
      value = line.slice(field[0].length).trim();
      block = !value;
      indent = undefined;
    } else {
      const item = block && /^( *)-[ \t]+/.exec(line);
      if (!item || (indent !== undefined && indent !== item[1])) { block = false; continue; }
      indent = item[1];
      value = line.slice(item[0].length);
    }
    for (let alias of field ? simpleValues(value) : [value]) {
      if (alias.startsWith("'") || alias.startsWith('"')) {
        if (alias.length < 2 || alias.at(-1) !== alias[0] || alias.slice(1,-1).includes(alias[0])) continue;
        alias = alias.slice(1, -1);
      } else if (/^[!&*|>%@`'"]|[{}]/.test(alias)) continue;
      const name = key(alias, result);
      if (!safePath(name) || name.includes('/') || result.aliases.includes(name)) continue;
      if (result.aliases.length === MAX_ALIASES) { result.truncated = true; return; }
      result.aliases.push(name);
    }
  }
}

// Replace opaque spans with a separator that cannot appear in a link target.
// Delimiters in a comment cannot open a code span, or vice versa.
function visibleText(line, state) {
  const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
  if (state.fence) {
    if (marker?.[0] === state.fence[0] && marker.length >= state.fence.length &&
        line.trim() === marker) state.fence = '';
    return '';
  }
  if (!state.close && marker) { state.fence = marker; return ''; }
  if (!state.close && !/[\\`<%]/.test(line)) return line;
  const chunks = [];
  let start = 0;
  for (const match of line.matchAll(/\\.|`+|<!--|-->|%%/g)) {
    const token = match[0];
    if (state.close) {
      if (token !== state.close) continue;
      state.close = '';
    } else {
      if (token === '-->') continue;
      chunks.push(line.slice(start, match.index), '\0');
      if (token[0] !== '\\') state.close = token === '<!--' ? '-->' : token;
    }
    start = match.index + token.length;
  }
  if (!state.close) chunks.push(line.slice(start));
  return chunks.join('');
}

/** Extract local graph identifiers and original one-based line numbers from a normalised Markdown note. */
export function parseMetadata(body, frontmatter = '', start = 1) {
  const result = {title:'', refs:[], headings:[], aliases:[], truncated:false};
  readAliases(frontmatter, result);
  const state = {fence:'', close:''};
  let line = start - 1;
  for (const raw of body.split('\n')) {
    line++;
    if (!raw) continue;
    const text = visibleText(raw, state);
    if (!text) continue;
    const id = /(?:^|[ \t])(\^[-_\p{L}\p{N}]+)$/u.exec(text.trimEnd())?.[1];
    const marker = /^ {0,3}#{1,6}[ \t]/.exec(text);
    if (marker || id) {
      const anchors = [];
      if (id) anchors.push(id);
      if (marker) {
        let heading = text.slice(marker[0].length, id ? text.lastIndexOf(id) : undefined)
          .replaceAll('\0', ' ').trim();
        let end = heading.length;
        while (end && heading[end - 1] === '#') end--;
        if (end < heading.length && (!end || /[ \t]/.test(heading[end - 1])))
          heading = heading.slice(0, end).trimEnd();
        if (!result.title && marker[0].trim() === '#' && !unsafe.test(heading)) {
          // A display title may be shortened, but a linkable heading must never be clipped.
          const limit = /[\uDC00-\uDFFF]/.test(heading[MAX_KEY]) ? MAX_KEY - 1 : MAX_KEY;
          result.title = heading.slice(0, limit);
        }
        anchors.push(heading);
      }
      for (const anchor of anchors) {
        const title = key(anchor, result);
        if (!title) continue;
        if (result.headings.length === MAX_HEADINGS) { result.truncated = true; break; }
        result.headings.push({title, line});
      }
    }
    if (!text.includes('[[')) continue;
    for (const match of text.matchAll(/\[\[([^\[\]]+)\]\]/g)) {
      if (result.refs.length === MAX_REFS) { result.truncated = true; break; }
      const ref = match[1].split('|', 1)[0];
      const hash = ref.indexOf('#');
      const target = key(hash < 0 ? ref : ref.slice(0, hash), result);
      const anchor = hash < 0 ? '' : key(ref.slice(hash + 1), result);
      if (hash !== 0 && !safePath(target)) continue;
      if (hash >= 0 && (!anchor || /[#\\]|:\/\//.test(anchor))) continue;
      result.refs.push({target, anchor, line});
    }
  }
  return result;
}
