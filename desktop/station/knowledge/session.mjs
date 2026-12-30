import {basename,join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {indexVault, searchNotes} from './index.mjs';
import {answerFromNotes} from './answer.mjs';
import {preparePassages, rankPassages, summarizePassages} from './passages.mjs';
import {embeddingModel, embedPassages} from './embeddings.mjs';
import {validToken} from './credentials.mjs';

const fail = code => ({ok:false, code});

// The renderer may choose positions in the last preview, never replacement text,
// paths or a model ID. Snapshot the choice before the first asynchronous check.
function selectedPositions(payload, {sources, batch, fallback}) {
  const count = sources.length;
  // Only a direct word search has preselected sources. A semantic search,
  // even when it falls back to word matches, requires an explicit choice.
  if (!Object.hasOwn(payload,'positions')) {
    if (batch || fallback) return;
    return Array.from({length:Math.min(count,3)}, (_,i)=>i);
  }
  const {positions} = payload;
  if (!Array.isArray(positions) || !positions.length || positions.length > 3) return;
  const selected = [];
  for (const position of positions) {
    if (!Number.isSafeInteger(position) || position < 0 || position >= count ||
        position <= (selected.at(-1) ?? -1)) return;
    selected.push(position);
  }
  return selected;
}

// Only the main process retains the chosen path, the index and the last preview.
// No paths, model endpoints or proposed sources are accepted from the renderer.
export function createKnowledgeSession({
  generation, choose, index = indexVault, search = searchNotes, answer = answerFromNotes,
  credentials, identity, openObsidian, fetchImpl = globalThis.fetch
}) {
  let owner, root, snapshot, preview, pending, sessionToken, displayed;
  function reset() {
    pending?.abort();
    pending = owner = root = snapshot = preview = sessionToken = displayed = undefined;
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
    const needsQuery = ['search','prepareSemantic','semantic','ask'].includes(op);
    const tokenChange = op === 'setToken' || op === 'removeToken';
    const opening = op === 'openVault' || op === 'openNote';
    const extra = opening ? (op === 'openNote' ? ['language','position'] : ['language']) :
      op === 'ask' ? ['query','positions'] : needsQuery ? ['query'] : op === 'setToken' ? ['token','persist'] : [];
    if ((!needsQuery && !tokenChange && !opening && !['forget','select','refresh'].includes(op)) ||
        Object.keys(payload).some(k => k !== 'generation' && k !== 'op' && !extra.includes(k)))
      return fail('failed');
    if (op === 'forget') { reset(); return {ok:true}; }
    if (pending) return fail('busy');
    if (!tokenChange && op !== 'select' && !root) return fail('folder');
    if (needsQuery && (typeof payload.query !== 'string' || payload.query.length > 400 || !payload.query.trim()))
      return fail('query');

    const controller = new AbortController();
    pending = controller;
    const {signal} = controller;
    const current = () => !signal.aborted && pending === controller && ready() && owner === payload.generation;
    let error = 'folder';
    try {
      if (opening) {
        const {language,position} = payload;
        if (!['ru','en','zh-CN','ko'].includes(language) || typeof openObsidian !== 'function') return fail('failed');
        let file;
        if (op === 'openNote') {
          if (!Number.isSafeInteger(position) || position < 0 || !displayed?.[position]) return fail('stale');
          error = 'stale';
          const selected = displayed[position];
          const fresh = await index(root,{signal});
          if (!current()) return fail('session');
          if (!selected || !isDeepStrictEqual(fresh.notes.find(n=>n.path===selected.path),selected)) return fail('stale');
          file = join(root,selected.path);
        }
        error = 'folder';
        const opened = await openObsidian({folder:root,file,valid:current,language});
        return current() ? {ok:true,opened} : fail('session');
      }
      if (tokenChange) {
        error = 'storage';
        if (op === 'removeToken') {
          sessionToken = undefined;
          await credentials.remove(identity());
        } else {
          if (!validToken(payload.token) || typeof payload.persist !== 'boolean') return fail('token');
          if (payload.persist) await credentials.save(identity(), payload.token);
          if (!current()) return fail('session');
          sessionToken = payload.persist ? undefined : payload.token;
        }
        return current() ? {ok:true} : fail('session');
      }
      if (op === 'select' || op === 'refresh') {
        const path = op === 'select' ? await choose() : root;
        if (!current()) return fail('session');
        if (!path) return fail('cancelled');
        const result = await index(path, {signal});
        if (!current()) return fail('session');
        root = path;
        snapshot = result;
        preview = displayed = undefined;
        return {ok:true, folder:basename(root), count:result.notes.length, skipped:result.skipped, truncated:result.truncated};
      }
      const query = payload.query.trim();
      const lexical = () => summarizePassages(search(snapshot.notes, query));
      const prepare = () => {
        const batch = preparePassages(snapshot.notes);
        return {...batch, truncated:batch.truncated || !!snapshot.truncated};
      };
      function show(results, extra = {}, fallback) {
        displayed = results.map(hit => snapshot.notes.find(note=>note.path===hit.path));
        preview = {query, sources:results, fallback, ...extra};
        // Backlinks and aliases belong to the local UI, never the prompt.
        return {ok:true, ...(fallback ? {fallback} : {}), results:results.map(hit => {
          const edges = snapshot.graph?.get(hit.path);
          if (!edges || !(edges.truncated || edges.outgoing.length || edges.incoming.length)) return hit;
          return {...hit, relations:edges};
        })};
      }
      const reviewed = preview;
      async function recheck() {
        error = 'stale';
        if (!current()) throw Error('session');
        const fresh = await index(root, {signal});
        if (!current()) throw Error('session');
        snapshot = fresh;
        if (op === 'semantic' || op === 'ask') {
          const same = reviewed.batch ? isDeepStrictEqual(prepare(), reviewed.batch)
            : isDeepStrictEqual(lexical(), reviewed.sources);
          if (!same) throw Error('stale');
        }
        error = 'model';
      }
      if (op === 'search' || op === 'prepareSemantic') {
        preview = displayed = undefined;
        await recheck();
        if (!current()) return fail('session');
        if (op === 'search') return show(lexical());
        const batch = prepare();
        preview = {query, batch};
        return {ok:true, truncated:batch.truncated, passages:batch.passages.map(
          ({path,title,line,excerpt,duplicates}) => ({path,title,line,excerpt,duplicates}))};
      }
      if (query !== reviewed?.query) return fail('stale');
      if (op === 'semantic') {
        if (reviewed.sources || !reviewed.batch?.passages.length) return fail('stale');
        preview = undefined; // Consume confirmation once, even if the request fails.
      } else if (!reviewed.sources?.length) return fail('stale');
      const positions = op === 'ask' ? selectedPositions(payload,reviewed) : [];
      if (!positions) return fail('failed');

      await recheck();
      if (!current()) return fail('session');
      const options = {signal, fetchImpl(...args) {
        if (!current()) throw Error('session');
        return fetchImpl(...args);
      }};
      // Credentials are only read for explicit inference, never for a preview.
      async function authorize() {
        error = 'storage';
        options.token = sessionToken ?? await credentials?.read(identity());
        if (!current()) throw Error('session');
        error = 'model';
      }
      if (op === 'semantic') {
        const {batch} = reviewed;
        let model, ranked;
        try {
          await authorize();
          model = await embeddingModel(options);
          await recheck();
          const vectors = await embedPassages(model, query, batch.passages.map(p => p.excerpt), options);
          if (await embeddingModel(options) !== model) {
            error = 'stale';
            throw Error('stale');
          }
          ranked = rankPassages(batch.passages, vectors);
        } catch (cause) {
          if (error === 'stale' || !current()) throw cause;
          const reason = error === 'storage' ? 'storage' : cause?.code === 'auth' ? 'auth' : 'embedding';
          await recheck();
          return current() ? show(lexical(), {}, reason) : fail('session');
        }
        await recheck();
        return current() ? show(ranked, {batch, model}) : fail('session');
      }

      await authorize();
      async function verifySources() {
        if (reviewed.model) {
          error = 'stale';
          if (await embeddingModel(options) !== reviewed.model) throw Error('stale');
        }
        await recheck();
      }
      if (reviewed.model) await verifySources();
      if (!current()) return fail('session');
      const sources = positions.map(i=>({excerpt:reviewed.sources[i].excerpt}));
      const text = await answer(query, sources, {...options, embeddingId:reviewed.model, beforeSend:verifySources});
      await verifySources();
      if (!current()) return fail('session');
      if (text === null) return fail('insufficient');
      // answerFromNotes already validated the dense local citation numbers.
      // Keep UI numbers stable even when e.g. only rows [2] and [4] were sent.
      return {ok:true, answer:text.replace(/\[([1-3])\]/g, (_,id)=>'[' + (positions[Number(id)-1]+1) + ']')};
    } catch (cause) {
      if (!current()) return fail('session');
      if (error === 'model' && cause?.code === 'answer') return fail('invalidAnswer');
      if (error === 'model' && ['ambiguous','auth','token','unverifiedNumber','disagreement'].includes(cause?.code)) return fail(cause.code);
      if (op === 'refresh' || error === 'stale') snapshot = preview = displayed = undefined;
      return fail(error);
    } finally {
      if (pending === controller) pending = undefined;
    }
  }
  return {request, ready, reset};
}
