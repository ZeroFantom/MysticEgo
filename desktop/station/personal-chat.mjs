// The renderer only receives messages. Login credentials, the Orchestra origin
// and HTTP response bodies containing diagnostics all stay in the main process.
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

export function createPersonalChat({authorized, isAgent, generation, json, prepareReply}) {
  async function request(method, expected, text) {
    if (isAgent !== false) throw Error('Личный диалог доступен только в AuditDesktop.');
    const check = () => {
      if (!Number.isSafeInteger(expected) || expected !== generation())
        throw Error('Учётная запись изменилась. Откройте диалог снова.');
    };
    check();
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
      signal: AbortSignal.timeout(sending ? 150000 : 10000)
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
    check();
    if (method === 'DELETE') {
      if (result !== null) throw invalidReply();
      return [];
    }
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
    history: (expected = generation()) => request('GET', expected),
    async send(text, expected = generation()) {
      if (typeof text !== 'string' || !text.trim() || text.length > 4000)
        throw Error('Текст должен содержать от 1 до 4000 символов.');
      return request('POST', expected, text.trim());
    },
    clear: (expected = generation()) => request('DELETE', expected)
  };
}
