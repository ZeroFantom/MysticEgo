import React, {useLayoutEffect, useMemo, useSyncExternalStore} from 'react';
import {LocalVrmSelection} from './localSessionModel';

/** The opaque identity changes whenever the owner, account session or service changes. */
export function useLocalSessionVrm(identity: string | null) {
  const session = useMemo(() => new LocalVrmSelection(), [identity]);
  const state = useSyncExternalStore(session.subscribe, session.snapshot);
  useLayoutEffect(() => () => session.clear(), [session]);

  return {
    url: identity ? state.url : undefined,
    modelId: identity ? state.modelId : undefined,
    controls: identity ? <fieldset>
      <legend>Личная VRM на этот сеанс</legend>
      <label>Файл .vrm до 24 МиБ
        <input type="file" accept=".vrm" onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void session.choose(file);
        }}/>
      </label>
      <small role="status">{state.error ?? (state.loading ? 'Проверка модели…' :
        state.name ? 'Выбрана локально: ' + state.name : 'Файл открывается только на этом ПК.')}</small>
      {(state.url || state.loading) && <button type="button" onClick={session.clear}>Вернуться к модели профиля</button>}
    </fieldset> : null,
  };
}
