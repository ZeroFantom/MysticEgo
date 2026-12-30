// The renderer supplies an action and the displayed offer, never a URL, identity or card.
const path = '/api/v1/audit/cloud';
const actions = new Set(['status', 'verify', 'bind', 'unbind', 'checkout']);
const bankAddress = /^https:\/\/(?:securepayments|securepay)\.tinkoff\.ru(?::443)?\/[A-Za-z0-9._~!$&'()*+,;=:/?%-]+$/;
const invalid = () => Error('Неверный ответ сервиса. Обновите статус.');
const positive = value => Number.isSafeInteger(value) && value > 0;
const changed = () => Error('Учётная запись изменилась. Откройте раздел снова.');

function status(data) {
  const {enabled, bankAvailable = enabled, bound, remaining, pending, priceKopecks, units} = data ?? {};
  if (![enabled, bankAvailable, bound, pending].every(value => typeof value === 'boolean') ||
      ![remaining, priceKopecks, units].every(value => Number.isSafeInteger(value) && value >= 0) ||
      (enabled && (!positive(priceKopecks) || !positive(units)))) throw invalid();
  return {enabled, bankAvailable, bound, remaining, pending, priceKopecks, units};
}

function paymentPage(raw, session) {
  if (typeof raw !== 'string' || raw.length > 2048 || !bankAddress.test(raw)) throw invalid();
  let url, decoded;
  try {
    url = new URL(raw);
    decoded = decodeURIComponent(raw);
  } catch { throw invalid(); }
  if (!url.pathname.replaceAll('/', '') || /[\x00-\x1f\x7f\\]/.test(decoded) ||
      [session.token, session.refreshToken].some(secret => secret && decoded.includes(secret))) throw invalid();
  return url.href;
}

function prompt(action, offer) {
  const unlink = action === 'unbind';
  const buy = action === 'checkout';
  const rubles = (offer.priceKopecks / 100).toLocaleString('ru-RU', {minimumFractionDigits:2});
  const pack = 'Пакет Orchestra · ' + offer.units + ' ед. за ' + rubles + ' ₽.';
  return {
    type:'question', title:'AuditDesktop · Облачная озвучка',
    message:unlink ? 'Отвязать карту от Audit?' : buy ? 'Перейти к разовой оплате в Т-Банке?' : 'Открыть привязку карты в Т-Банке?',
    detail:unlink ? 'Для следующей покупки нужно будет снова привязать карту.' :
      pack + (buy ? '' : ' Привязка карты не включает покупку пакета.') +
      '\nТолько для озвучки ответов в Audit. Сторонние подписки оплачивать нельзя. Автосписаний нет.' +
      '\nВводите данные карты только на странице Т-Банка в браузере.',
    buttons:['Отмена', unlink ? 'Отвязать' : buy ? 'Перейти к оплате' : 'Перейти в банк'],
    cancelId:0, defaultId:0, noLink:true
  };
}

export function createCloudVoice({isAgent, generation, authorized, json, confirm, openExternal}) {
  let active;
  return async function cloudVoice(action, expected, quote) {
    if (isAgent !== false || !actions.has(action)) throw Error('Доступно только в AuditDesktop.');
    const check = () => {
      if (!Number.isSafeInteger(expected) || expected !== generation()) throw changed();
    };
    check();
    if (active === expected) throw Error('Дождитесь завершения операции.');
    active = expected;
    try {
      let session;
      try { session = await authorized(); }
      catch { throw Error('Сначала войдите в AuditDesktop.'); }
      check();
      if (typeof session?.token !== 'string' || !session.token.trim()) throw Error('Сначала войдите в AuditDesktop.');
      let origin;
      try { origin = new URL(session.central); }
      catch { throw Error('Проверьте адрес Orchestra.'); }
      if (origin.protocol !== 'https:' || origin.username || origin.password ||
          origin.pathname !== '/' || origin.search || origin.hash) throw Error('Требуется HTTPS-адрес Orchestra.');

      async function request(operation, body) {
        check();
        const get = operation === 'status';
        const options = {method:get ? 'GET' : 'POST', redirect:'error', cache:'no-store', credentials:'omit',
          headers:{Authorization:'Bearer ' + session.token}, signal:AbortSignal.timeout(20000)};
        if (body) {
          options.headers['Content-Type'] = 'application/json';
          options.body = JSON.stringify(body);
        }
        let result;
        try { result = await json(origin.origin + path + (get ? '' : '/' + operation), options); }
        catch (error) {
          check();
          if ([401,403].includes(error?.status)) throw Error('Для этой операции нужен вход в личный Audit.');
          throw Error('Проверьте статус операции перед повторной попыткой.');
        }
        check();
        return result;
      }

      // Re-read the trusted offer before asking for a native confirmation.
      const current = status(await request(action === 'verify' ? 'verify' : 'status'));
      check();
      if (action === 'status' || action === 'verify') return {status:current};
      if (!current.bankAvailable || (!current.enabled && action !== 'unbind') || current.pending ||
          current.bound !== (action !== 'bind') ||
          (action === 'checkout' && (quote?.units !== current.units || quote?.priceKopecks !== current.priceKopecks))) {
        return {status:current, changed:true};
      }
      let acceptance;
      try { acceptance = await confirm(prompt(action, current)); }
      catch { throw Error('Подтверждение недоступно.'); }
      check();
      if (acceptance?.response !== 1) return {status:current, cancelled:true};
      const {priceKopecks, units} = current;
      const result = await request(action, action === 'checkout' ? {priceKopecks, units} : undefined);
      check();
      if (action === 'unbind') {
        if (result !== null) throw invalid();
        return {status:{...current, bound:false}};
      }
      const page = paymentPage(result?.url, session);
      try { await openExternal(page); }
      catch { throw Error('Браузер не открылся. Проверьте статус операции.'); }
      check();
      return {status:{...current, pending:true}, opened:true};
    } finally { if (active === expected) active = undefined; }
  };
}
