import {basename} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {indexVault, searchNotes} from './index.mjs';
import {answerFromNotes} from './answer.mjs';

const fail = code => ({ok:false, code});

// Only the main process retains the chosen path, the index and the last preview.
// No paths, model endpoints or proposed sources are accepted from the renderer.
export function createKnowledgeSession({
  generation, choose, index = indexVault, search = searchNotes, answer = answerFromNotes
}) {
  let owner, root, snapshot, preview, pending;
  function reset() {
    pending?.abort();
    pending = owner = root = snapshot = preview = undefined;
  }
  function ready() {
    const current = generation();
    if (owner !== current) reset();
    if (!Number.isSafeInteger(current)) return false;
    owner = current;
    return true;
  }
  async function request(payload) {
    if (!ready() || payload?.generation !== owner) return fail('session');
    const {op} = payload;
    const needsQuery = op === 'search' || op === 'ask';
    if (!['forget','select','refresh','search','ask'].includes(op) ||
        Object.keys(payload).some(k => k !== 'generation' && k !== 'op' && !(needsQuery && k === 'query')))
      return fail('failed');
    if (op === 'forget') { reset(); return {ok:true}; }
    if (pending) return fail('busy');
    if (op !== 'select' && !root) return fail('folder');
    if (needsQuery && (typeof payload.query !== 'string' || payload.query.length > 400 || !payload.query.trim()))
      return fail('query');

    const controller = new AbortController();
    pending = controller;
    const {signal} = controller;
    const current = () => !signal.aborted && pending === controller && ready() && owner === payload.generation;
    let error = 'folder';
    try {
      if (op === 'select' || op === 'refresh') {
        const path = op === 'select' ? await choose() : root;
        if (!current()) return fail('session');
        if (!path) return fail('cancelled');
        const result = await index(path, {signal});
        if (!current()) return fail('session');
        root = path;
        snapshot = result;
        preview = undefined;
        return {ok:true, folder:basename(root), count:result.notes.length, skipped:result.skipped, truncated:result.truncated};
      }
      const query = payload.query.trim();
      if (op === 'search') {
        if (!snapshot) return fail('stale');
        const results = search(snapshot.notes, query);
        preview = {query, sources:results.slice(0, 3)};
        // Only the matched notes receive a local graph view. Keep the approved
        // excerpts separate so backlinks and aliases never enter the model prompt.
        return {ok:true, results:results.map(hit => {
          const edges = snapshot.graph?.get(hit.path);
          if (!edges || !(edges.truncated || edges.outgoing.length || edges.incoming.length)) return hit;
          return {...hit, relations:edges};
        })};
      }
      if (query !== preview?.query || !preview.sources.length) return fail('stale');
      const {sources} = preview;
      // Do not quietly substitute new text for what the person just reviewed.
      error = 'stale';
      const fresh = await index(root, {signal});
      if (!current()) return fail('session');
      snapshot = fresh;
      if (!isDeepStrictEqual(search(fresh.notes, query).slice(0, 3), sources)) {
        preview = undefined;
        return fail('stale');
      }
      error = 'model';
      const text = await answer(query, sources.map(({excerpt}) => ({excerpt})), {
        signal,
        fetchImpl(...args) {
          if (!current()) throw Error('session');
          return globalThis.fetch(...args);
        }
      });
      return current() ? {ok:true, answer:text} : fail('session');
    } catch (cause) {
      if (!current()) return fail('session');
      if (error === 'model' && cause?.code === 'ambiguous') return fail('ambiguous');
      if (op === 'refresh' || error === 'stale') snapshot = preview = undefined;
      return fail(error);
    } finally {
      if (pending === controller) pending = undefined;
    }
  }
  return {request, ready, reset};
}
