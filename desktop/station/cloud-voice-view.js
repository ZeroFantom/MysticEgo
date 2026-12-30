export function mountCloudVoice(api, t, root = document) {
  const panel = root.getElementById('cloud-voice');
  const el = key => root.getElementById('cloud-voice-' + key);
  const actions = ['status', 'verify', 'bind', 'unbind', 'checkout'];
  let owner = null, busy = false, state = null;

  const hasBank = () => (state?.bankAvailable ?? state?.enabled) === true;

  function render(note = '') {
    panel.hidden = owner === null;
    panel.setAttribute('aria-busy', String(busy));
    for (const action of actions) el(action).disabled = busy;
    const bank = hasBank(), ready = bank && state.enabled === true;
    el('details').hidden = !bank;
    el('bind').hidden = !ready || state.bound || state.pending;
    el('checkout').hidden = !ready || !state.bound || state.pending;
    el('unbind').hidden = !bank || !state.bound || state.pending;
    el('verify').hidden = !bank;
    el('card').textContent = bank ? t(state.bound ? 'Карта привязана' : 'Карта не привязана') : '';
    el('remaining').textContent = bank ? String(state.remaining) : '';
    el('offer').textContent = ready ? state.units + ' ' + t('ед. за') + ' ' +
      (state.priceKopecks / 100).toLocaleString('ru-RU', {minimumFractionDigits:2}) + ' ₽' :
      bank ? t('Озвучка недоступна') : '';
    el('note').textContent = t(note || (state && !bank
      ? 'Оператор не подключил эквайринг и облачную озвучку'
      : state?.pending ? 'Завершите операцию в Т-Банке и нажмите «Проверить в банке». Если срок действия формы истёк, повторите проверку.' : ''));
  }

  async function run(action) {
    if (busy || owner === null || el(action).hidden) return;
    const expected = owner;
    const quote = action === 'checkout' ? {priceKopecks:state.priceKopecks, units:state.units} : undefined;
    busy = true;
    render('Запрос отправлен…');
    let note = '';
    try {
      const result = await api['cloud-voice'](action, expected, quote);
      if (expected !== owner) return;
      state = result.status;
      if (hasBank() && !state.pending) {
        if (result.changed) note = 'Условия изменились. Проверьте данные перед продолжением.';
        else if (result.cancelled) note = 'Действие отменено.';
        else if (action === 'unbind') note = 'Карта отвязана.';
        else if (action === 'verify') note = 'Проверка завершена. Статус карты и остаток обновлены.';
      }
    } catch {
      if (expected !== owner) return;
      // Do not display IPC exceptions, bank URLs or diagnostics. Avoid reusing a stale offer.
      state = null;
      note = 'Обновите статус. Для операций необходимы вход в Audit и подключение к Orchestra по HTTPS.';
    } finally {
      if (expected === owner) { busy = false; render(note); }
    }
  }

  for (const action of actions) el(action).onclick = () => run(action);
  return {
    bind(generation) {
      const next = Number.isSafeInteger(generation) ? generation : null;
      if (next === owner) return;
      owner = next;
      state = null;
      busy = false;
      render();
    }
  };
}
