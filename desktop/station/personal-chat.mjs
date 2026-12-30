// The renderer only receives messages. Login credentials, the Orchestra origin
// and HTTP response bodies containing diagnostics all stay in the main process.
import {randomUUID} from 'node:crypto';
import {localReply} from './local-chat.mjs';

const path = '/api/v1/assistant/workbench/';
const invalidReply = () => Error('Некорректный ответ ассистента. Обновите историю.');

function message(value) {
  const {id, role, text, at} = value ?? {};
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(id) ||
      !['user', 'assistant'].includes(role) || typeof text !== 'string' ||
      typeof at !== 'string' || at.length > 48 || !Number.isFinite(Date.parse(at))) {
    throw invalidReply();
  }
  return {id, role, text, at};
}

function requestError(status, method) {
  switch (status) {
    case 401: return Error('Сессия истекла. Войдите в AuditDesktop снова.');
    case 403: return Error('Нет доступа к личному диалогу.');
    case 409: return Error('Дождитесь ответа на предыдущее сообщение.');
    case 429: return Error('Слишком много запросов. Повторите позже.');
    case 503: return Error('Сервис ассистента временно недоступен.');
    default: return Error(method === 'POST'
      ? 'Ответ не получен. Перед повторной отправкой обновите историю.'
      : 'Не удалось получить ответ от Orchestra. Проверьте подключение.');
  }
}

// Use real Orchestra traffic (topology and chat). An older request timing out
// cannot overwrite a more recent successful response or a new owner's status.
export function createOrchestraConnection(json,generation) {
  let serial=0,latest=0,owner,online=null;
  return {
    get online(){ return generation()===owner ? online : null; },
    async json(url,options) {
      const expected=generation(), ticket=++serial;
      function report(value){
        if(expected!==generation()||ticket<latest||options?.signal?.reason?.name==='AbortError')return;
        latest=ticket;
        owner=expected;
        online=value;
      }
      try {
        const value=await json(url,options);
        report(true);
        return value;
      } catch(error) {
        // A missing model, a budget limit or an expired credential can produce
        // an HTTP response even though Orchestra itself remains reachable.
        const modelUnavailable=error?.status===503&&options?.method==='POST'&&url.endsWith(path+'chat');
        report(modelUnavailable||Number.isInteger(error?.status)&&error.status>=400&&error.status<500);
        throw error;
      }
    }
  };
}

export function createPersonalChat({authorized,isAgent,generation,json,prepareReply,
  sessionActive=()=>false,replyLocal=localReply,onSwitch}) {
  let mode='online', memory=[], memoryOwner, pending=false, scope=new AbortController();
  function cancel(){
    scope.abort();
    scope=new AbortController();
    pending=false;
  }
  function reset(){
    cancel();
    memory=[];
    memoryOwner=undefined;
    mode='online';
  }
  function owner(expected){
    if (isAgent !== false) throw Error('Личный диалог доступен только в AuditDesktop.');
    if (!Number.isSafeInteger(expected) || expected !== generation())
      throw Error('Учётная запись изменилась. Откройте диалог снова.');
  }
  function requireActive(){
    if(!sessionActive())throw Error('Сессия истекла. Войдите в AuditDesktop снова.');
  }
  function select(next,expected){
    owner(expected);
    if(!['online','offline'].includes(next))throw Error('Режим диалога изменился. Откройте диалог снова.');
    if(next==='offline')requireActive();
    if(next!==mode||next==='offline'&&memoryOwner!==expected){
      cancel();
      if(memoryOwner!==expected){
        memory=[];
        memoryOwner=expected;
      }
      mode=next;
      onSwitch?.();
    }
    return mode;
  }
  async function request(method, expected, requested, text) {
    const {signal}=scope;
    const check = () => {
      owner(expected);
      if(signal.aborted||requested!==mode)
        throw Error('Режим диалога изменился. Откройте диалог снова.');
      if(mode==='offline'){
        if(memoryOwner!==expected)throw Error('Учётная запись изменилась. Откройте диалог снова.');
        requireActive();
      }
    };
    check();
    if(mode==='offline'){
      if(method==='GET')return memory.slice();
      if(pending)throw requestError(409);
      if(method==='DELETE'){
        memory=[];
        return [];
      }
      const sent={role:'user',text,id:randomUUID(),at:new Date().toISOString()};
      const react=prepareReply?.(expected);
      pending=true;
      try{
        const reply=await replyLocal({history:memory,text,check,signal:AbortSignal.any([signal,AbortSignal.timeout(150000)])});
        check();
        const received={role:'assistant',text:reply.text,id:randomUUID(),at:new Date().toISOString()};
        memory=[...memory.slice(-38),sent,received];
        react?.(reply.avatar);
        return [sent,received];
      }catch(error){
        check();
        react?.({motion:'shrug',mood:'sad'});
        throw error;
      }finally{if(!signal.aborted)pending=false}
    }
    let session;
    try { session = await authorized(); }
    catch { throw Error('Сначала войдите в AuditDesktop.'); }
    check();
    if (typeof session?.token !== 'string' || !session.token.trim()) throw Error('Сначала войдите в AuditDesktop.');
    let origin;
    try { origin = new URL(session.central); }
    catch { throw Error('Проверьте адрес Orchestra.'); }
    if (origin.protocol !== 'https:' || origin.username || origin.password ||
        origin.pathname !== '/' || origin.search || origin.hash)
      throw Error('Для личного диалога укажите HTTPS-адрес Orchestra.');

    const sending = method === 'POST';
    const react = sending ? prepareReply?.(expected) : null;
    const options = {
      method, redirect: 'error', cache: 'no-store', credentials: 'omit',
      headers: {Authorization: 'Bearer ' + session.token},
      // The service allows 145 seconds for LM inference.
      signal: AbortSignal.any([signal,AbortSignal.timeout(sending ? 150000 : 10000)])
    };
    if (sending) {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify({text});
    }

    let result;
    try { result = await json(origin.origin + path + (sending ? 'chat' : 'history'), options); }
    catch (error) {
      check();
      react?.({motion:'shrug',mood:'sad'});
      throw requestError(error?.status, method);
    }
    // No message crosses accounts on a 204. The journal must be able to
    // finish clearing the captured owner even if the user has just signed out.
    if (method === 'DELETE' && result === null) return [];
    check();
    if (method === 'DELETE') throw invalidReply();
    if (sending) {
      let pair;
      try {
        if (result?.sent?.role !== 'user' || result?.received?.role !== 'assistant') throw invalidReply();
        pair = [message(result.sent), message(result.received)];
      } catch (error) {
        react?.({motion:'shrug',mood:'sad'});
        throw error;
      }
      react?.(result.received.avatar);
      return pair;
    }
    if (!Array.isArray(result)) throw invalidReply();
    return result.map(message);
  }

  return {
    get mode(){return mode}, select, reset, cancel,
    history: (expected = generation(), requested='online') => request('GET', expected, requested),
    async send(text, expected = generation(), requested='online') {
      if (typeof text !== 'string' || !text.trim() || text.length > 4000)
        throw Error('Текст должен содержать от 1 до 4000 символов.');
      return request('POST', expected, requested, text.trim());
    },
    clear: (expected = generation(), requested='online') => request('DELETE', expected, requested)
  };
}

// A local conversation lives in RAM only. A stale confirmation from another
// mode must not clear either history or the owner's local decision journal.
export async function clearPersonalHistory(chat,decisions,generation,mode) {
  if(mode!==chat.mode||!['online','offline'].includes(mode))
    throw Error('Режим диалога изменился. Откройте диалог снова.');
  if(mode==='offline')return chat.clear(generation,mode);
  return decisions.clearHistory(generation,chat.clear);
}
