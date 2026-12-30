// Only use typed local status flags. Server errors, invitation data, paths and
// the loopback address are not suitable for a shared PC's welcome screen.
export function renderStation(state,t){
  const el=id=>document.getElementById(id);
  const assigned=state.node?.kind==='agent';
  const online=assigned&&state.online;
  const connected=online&&state.clubAvailable;
  const local=connected&&state.clubSource==='local';
  const global=connected&&state.clubSource==='global';
  const invited=!assigned&&state.hasInvitation;
  const expired=invited&&state.invitationExpired;
  const signedIn=Boolean(state.actor);
  const paused=assigned&&state.agentPaused&&!online;
  const service=online?'Работает':paused?'Приостановлена':state.running?'Запускается':assigned?'Остановлена':'Не запущена';
  const network=local?'Через Local':global?'Через Global':connected?'На связи':online?'Нет ответа':'Не проверено';
  const field=(id,text,level='pending')=>{
    const value=el('check-'+id);
    value.textContent=t(text);
    value.dataset.level=level;
  };
  field('profile',assigned?'Получен':expired?'Срок истёк':invited?'Запрошен':'Не назначен',assigned?'ok':expired?'attention':'pending');
  field('service',service,online?'ok':paused?'attention':'pending');
  field('network',network,connected&&!global?'ok':online?'attention':'pending');
  field('account',signedIn?'Вход выполнен':'Гость',signedIn?'ok':'pending');

  // Older Agents can confirm club presence without identifying which node answered.
  el('club-parent').textContent=local?'Local':global?'Global':t('Клуб');
  el('device-card').classList.toggle('local-available',Boolean(local));
  el('state').classList.toggle('online',Boolean(connected));
  el('state').textContent=t(connected?'На связи':online?'Нет связи с клубом':assigned?service:'Ожидание подключения');
  el('agent-sign-in').hidden=!assigned||signedIn;
  const platform=state.platform==='win32'?'Windows':state.platform==='linux'?'Linux':'';
  const name=assigned&&typeof state.node.name==='string'&&/^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,31}$/u.test(state.node.name)
    ? state.node.name : '';
  const recording=state.platform!=='win32'?'Запись сценариев доступна только в Windows.'
    :signedIn?'Запись сценариев доступна в инструментах ПК.':'Запись сценариев доступна после входа.';
  el('current').textContent=[name,platform,t(recording)].filter(Boolean).join(' · ');
  const hint=!assigned
    ? expired?'Запросите у администратора новое приглашение Local.'
      : invited?'Ожидаем профиль. Проверьте сеть клуба. Agent повторит запрос автоматически.'
      :'Вставьте приглашение от Local. ПК должен находиться в сети клуба.'
    : !online
      ? paused?(signedIn?'Нажмите «Запустить», чтобы возобновить работу Agent.':'Войдите в аккаунт, чтобы возобновить работу Agent.')
        :state.running?'Ждём ответа службы. Если запуск затянулся, откройте журнал.'
        :signedIn?'Запустите Agent. Если служба не отвечает, откройте журнал.':'Проверьте журнал запуска или войдите для ручного запуска.'
      : !connected?'Проверьте подключение ПК к сети клуба. Agent повторит проверку автоматически.'
        : global?'Ответил Global. Проверьте связь с Local в сети клуба.'
        : signedIn?'Откройте инструменты ПК для проверки мыши и клавиатуры.'
        :'Войдите в аккаунт, чтобы открыть инструменты ПК.';
  const step=el('agent-step');
  if(step.textContent!==t(hint))step.textContent=t(hint);
}
