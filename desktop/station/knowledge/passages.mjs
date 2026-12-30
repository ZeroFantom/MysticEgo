import {bodyStart} from './index.mjs';

const MAX_PASSAGES = 32, MAX_CHARS = 400;
const MIN_COSINE = 0.5;
const normalize = text => text.normalize('NFC').replace(/\s+/gu, ' ').trim();

// The index strips YAML. Treat headings as paragraph boundaries so changing
// just the title of a copy cannot turn it into additional evidence.
function* paragraphs(note) {
  const offset = bodyStart(note);
  let frontMatter = offset === 1 && /^---[ \t]*(?:\n|$)/.test(note.body);
  let excerpt = '', line;
  // Many notes are paused at once. Avoid retaining a full line array per note.
  for (let pos = 0, i = 0; pos < note.body.length; i++) {
    const end = note.body.indexOf('\n', pos);
    const raw = note.body.slice(pos, end < 0 ? undefined : end);
    pos = end < 0 ? note.body.length : end + 1;
    if (frontMatter) {
      if (i && /^(?:---|\.\.\.)[ \t]*$/.test(raw)) frontMatter = false;
      continue;
    }
    const boundary = !raw.trim() || /^ {0,3}(?:#{1,6}(?:[ \t]|$)|---[ \t]*$)/.test(raw);
    if (excerpt && (boundary || excerpt.length + raw.length + 1 > MAX_CHARS)) {
      yield {line, excerpt};
      excerpt = '';
    }
    if (boundary) continue;
    if (!excerpt) line = offset + i;
    let rest = raw;
    while (rest.length > MAX_CHARS) {
      const end = /[\uDC00-\uDFFF]/.test(rest[MAX_CHARS]) ? MAX_CHARS - 1 : MAX_CHARS;
      const chunk = rest.slice(0, end);
      if (chunk.trim()) yield {line, excerpt:chunk};
      rest = rest.slice(end);
    }
    if (rest.trim()) excerpt += (excerpt ? '\n' : '') + rest;
  }
  if (excerpt) yield {line, excerpt};
}

function addUnique(unique, item, limit) {
  const withoutTitle = item.excerpt.replace(/^ {0,3}#[ \t]+[^\n]*\n/gm, '');
  const key = normalize(withoutTitle) || normalize(item.excerpt);
  const known = unique.get(key);
  if (known) known.duplicates += 1 + (item.duplicates ?? 0);
  else if (unique.size < limit) unique.set(key, {...item, duplicates:item.duplicates ?? 0});
  else return false;
  return true;
}

/** Bounded, round-robin preview. Only the displayed excerpt is intended for embedding. */
export function preparePassages(notes) {
  const unique = new Map();
  let active = notes.map(note => ({note, reader:paragraphs(note)}));
  let truncated = false;
  for (let round = 0; active.length && round < MAX_PASSAGES; round++) {
    active = active.filter(({note, reader}) => {
      const {value, done} = reader.next();
      if (done) return false;
      const {path, title, links} = note;
      if (!addUnique(unique, {...value, path, title, links}, MAX_PASSAGES)) truncated = true;
      return true;
    });
  }
  if (active.some(({reader}) => !reader.next().done)) truncated = true;
  return {passages:[...unique.values()], truncated};
}

// Flag only identical phrasing with different explicit calendar dates or clock
// times. This is a prompt for the reader to compare, never a truth judgement.
function schedule(excerpt) {
  const values = [];
  const pattern = /(?<![\p{L}\p{N}:])(?:([01]?\d|2[0-3]):([0-5]\d)|(\d{4}-\d{2}-\d{2}|\d{2}\.\d{2}\.\d{4}))(?![\p{L}\p{N}:])/gu;
  const topic = normalize(excerpt).toLowerCase().replace(pattern, (token, h, m, calendar) => {
    if (calendar) {
      const date = calendar.includes('.') ? calendar.split('.').reverse().join('-') : calendar;
      const ms = Date.parse(date);
      if (!Number.isFinite(ms) || !new Date(ms).toISOString().startsWith(date)) return token;
      values.push(date);
      return '<date>';
    }
    values.push(Number(h) * 60 + Number(m));
    return '<time>';
  });
  if (values.length && /\p{L}/u.test(topic.replace(/<(date|time)>/g, ''))) return {topic, values:values.join('|')};
}

/** Combine equivalent passages without mutating search results or disclosing other filenames. */
export function summarizePassages(items, limit = items.length) {
  const unique = new Map();
  for (const item of items) addUnique(unique, item, limit);
  const groups = new Map();
  for (const item of unique.values()) {
    delete item.review;
    const stamp = schedule(item.excerpt);
    if (!stamp) continue;
    if (!groups.has(stamp.topic)) groups.set(stamp.topic, []);
    groups.get(stamp.topic).push({item, values:stamp.values});
  }
  for (const group of groups.values()) {
    if (group.some(entry => entry.values !== group[0].values)) {
      for (const {item} of group) item.review = true;
    }
  }
  return [...unique.values()];
}

// Scale before computing the norm to handle finite but very large or tiny values.
function unit(vector, dimensions) {
  if (!Array.isArray(vector) || vector.length !== dimensions || dimensions < 1 || dimensions > 8192)
    throw Error('embedding');
  let scale = 0;
  for (const x of vector) {
    if (!Number.isFinite(x)) throw Error('embedding');
    scale = Math.max(scale, Math.abs(x));
  }
  if (!scale) throw Error('embedding');
  const scaled = vector.map(x => x / scale);
  const length = Math.sqrt(scaled.reduce((sum, x) => sum + x*x, 0));
  return scaled.map(x => x / length);
}

// Dense models can put unrelated paragraphs in the same narrow, high-scoring band.
// Estimate the background from the whole preview, before taking the first five.
// This is a retrieval heuristic, not a probability that the passages answer the question.
function minimumScore(ranked) {
  if (ranked.length < 6) return MIN_COSINE;
  const mid = Math.floor(ranked.length/2);
  const median = (ranked[mid].score + ranked[ranked.length-1-mid].score)/2;
  const peak = ranked[0].score;
  // Ask the best candidate to close at least one sixth of the remaining gap to 1.
  // When the whole set is nearly identical, keep only near-exact vector matches.
  if (peak < 1-1e-8 && peak-median < (1-median)/6) return Infinity;
  // Preserve close alternatives (including conflicting versions) for the owner.
  return Math.max(MIN_COSINE, median + (peak-median)/3);
}

/** Cosine similarity against the query in slot zero. Reject a misaligned batch as a whole. */
export function rankPassages(passages, vectors, limit = 5) {
  if (!passages.length || !Number.isInteger(limit) || limit < 1) return [];
  if (!Array.isArray(vectors) || vectors.length !== passages.length + 1) throw Error('embedding');
  const query = unit(vectors[0], vectors[0]?.length);
  const ranked = [];
  for (let i = 0; i < passages.length; i++) {
    const vector = unit(vectors[i+1], query.length);
    const score = vector.reduce((sum, x, j) => sum + x * query[j], 0);
    ranked.push({item:passages[i], score:Math.min(1,score)});
  }
  // Stable sort preserves the preview's source order for ties.
  ranked.sort((a, b) => b.score - a.score);
  const cutoff = minimumScore(ranked);
  return summarizePassages(ranked.filter(r => r.score >= cutoff).map(r => r.item), Math.min(limit, 5));
}
