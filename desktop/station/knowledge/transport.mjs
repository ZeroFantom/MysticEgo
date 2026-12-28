import {validToken} from './credentials.mjs';

const origin = 'http://127.0.0.1:1234';
const catalog = ['/v1/models', '/api/v1/models'];
const generation = ['/v1/chat/completions', '/v1/embeddings'];

export function failure(code) {
  // Neither LM Studio diagnostics, parser errors nor cancellation reasons may cross IPC.
  return Object.assign(new Error(code), {code});
}

async function readJson(response, maxBytes) {
  if (response.status !== 200 || response.redirected ||
      !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '') ||
      Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel();
    return null;
  }
  // The actual body can be chunked or decompressed, regardless of Content-Length.
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > maxBytes) return null;
    chunks.push(chunk);
  }
  const text = new TextDecoder('utf-8', {fatal:true}).decode(Buffer.concat(chunks, size));
  return JSON.parse(text);
}

// The renderer never supplies a URL or headers. Each endpoint accepts one method.
export async function localRequest(path, {fetchImpl = globalThis.fetch, signal, token, data} = {}) {
  if (!(data === undefined ? catalog : generation).includes(path) ||
      (data !== undefined && (!data || typeof data !== 'object'))) throw failure('input');
  if (token !== undefined && !validToken(token)) throw failure('token');
  // 33 vectors of up to 8192 JSON numbers can require more than 5 MiB.
  const maxBytes = path === '/v1/embeddings' ? 8 * 1024 * 1024 : 256 * 1024;
  if (signal?.aborted) throw failure('cancelled');
  const timeout = AbortSignal.timeout(data ? 120_000 : 5_000);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let received = false, httpFailure;
  try {
    const headers = data ? {'Content-Type':'application/json'} : {};
    if (token !== undefined) headers.Authorization = 'Bearer ' + token;
    const response = await fetchImpl(origin + path, {
      method:data ? 'POST' : 'GET', signal:combined,
      credentials:'omit', cache:'no-store', redirect:'error', referrerPolicy:'no-referrer',
      headers,
      body:data ? JSON.stringify(data) : undefined
    });
    received = true;
    if (response.status === 401 || response.status === 403) httpFailure = 'auth';
    if ([404,405,501].includes(response.status)) httpFailure = 'unsupported';
    if (httpFailure) {
      await response.body?.cancel();
      throw failure(httpFailure);
    }
    const value = await readJson(response, maxBytes);
    combined.throwIfAborted();
    return value;
  } catch {
    if (signal?.aborted) throw failure('cancelled');
    if (httpFailure) throw failure(httpFailure);
    if (timeout.aborted) throw failure('timeout');
    if (!received) throw failure('offline');
    throw failure(data ? 'answer' : 'model');
  }
}
