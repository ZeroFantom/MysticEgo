import {failure, localRequest} from './transport.mjs';

function check(value) {
  if (!value) throw failure('embedding');
}

function checkId(id, token) {
  check(typeof id === 'string' && id.length > 0 && id.length <= 256 && id.trim() === id &&
    !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(id) && (token === undefined || (typeof token === 'string' && !id.includes(token))));
}

async function request(path, {fetchImpl,signal,token}, data) {
  try {
    const reply = await localRequest(path, {fetchImpl,signal,token,data});
    check(reply && !reply.error && !signal?.aborted);
    return reply;
  } catch (error) {
    if (path === '/api/v1/models' && error?.code === 'unsupported' && !signal?.aborted) return null;
    throw failure(error?.code === 'auth' ? 'auth' : 'embedding');
  }
}

/** Select one loaded instance. A downloaded model key alone must never trigger JIT loading. */
export async function embeddingModel(options = {}) {
  check(options && typeof options === 'object');
  const native = await request('/api/v1/models', options);
  let selected;
  function select(id) {
    check(selected === undefined);
    checkId(id, options.token);
    selected = id;
  }
  if (native) {
    check(Array.isArray(native.models));
    for (const model of native.models) {
      check(typeof model?.type === 'string');
      if (model.type !== 'embedding') continue;
      check(Array.isArray(model.loaded_instances));
      for (const instance of model.loaded_instances) select(instance?.id);
    }
    if (selected) return selected;
    // A compatible alias cannot turn a downloaded model into a loaded instance.
    check(!native.models.some(model => model.type === 'embedding'));
  }

  const compatible = await request('/v1/models', options);
  check(Array.isArray(compatible.data));
  for (const model of compatible.data) {
    const alias = model?.id === 'local-embedding' &&
      (model.type === undefined || model.type === 'embedding') &&
      (model.state === undefined || model.state === 'loaded');
    if (alias || (model?.type === 'embedding' && model.state === 'loaded')) select(model.id);
  }
  check(selected);
  return selected;
}

/** One confirmed batch. Validate and reorder every vector before it can affect ranking. */
export async function embedPassages(model, query, excerpts, options = {}) {
  check(options && typeof options === 'object');
  checkId(model, options.token);
  check(Array.isArray(excerpts) && excerpts.length > 0 && excerpts.length <= 32);
  const input = [query, ...excerpts];
  check(input.every(s => typeof s === 'string' && s.length <= 400 && s.trim() && s.isWellFormed()));
  const reply = await request('/v1/embeddings', options, {model, input});
  check(reply.model === model && Array.isArray(reply.data) && reply.data.length === input.length);
  const vectors = new Array(input.length);
  let dimensions;
  for (const row of reply.data) {
    const index = row?.index, vector = row?.embedding;
    check(Number.isInteger(index) && index >= 0 && index < vectors.length && !Object.hasOwn(vectors,index));
    check(Array.isArray(vector) && vector.length > 0 && vector.length <= 8192);
    dimensions ??= vector.length;
    check(vector.length === dimensions && vector.every(Number.isFinite));
    const squaredNorm = vector.reduce((sum,n) => sum + n*n, 0);
    check(Number.isFinite(squaredNorm) && squaredNorm > 0);
    vectors[index] = vector;
  }
  return vectors;
}
