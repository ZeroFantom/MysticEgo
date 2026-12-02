import {RefreshCw} from 'lucide-react';
import {useLocale, usePresentation} from '../app/presentation';
import {useMaintenance} from './MaintenanceStatus';

type Props = {report: ReturnType<typeof useMaintenance>};

/** Показывает замеры подключения к хранилищу Orchestra из отчёта обслуживания. */
export function DatabaseHealthHistory({report}: Props) {
  const t = useLocale();
  const {value: {language}} = usePresentation();
  const database = report.value?.database;
  const checks = database?.history ?? [];
  const available = checks.filter(check => check.state === 'available').length;
  const formatTime = new Intl.DateTimeFormat(language, {dateStyle: 'short', timeStyle: 'medium'});
  const connectionMessage = report.stale
    ? 'Связь с Orchestra прервана. Показаны последние замеры.'
    : report.error ? 'Не удалось получить историю замеров.' : '';
  const emptyMessage = report.loading ? 'Загружаем историю замеров…'
    : database ? 'Первый замер ещё не получен.' : 'История недоступна на этой версии Orchestra.';

  return <section className="panel infra-db-history" aria-labelledby="infra-db-history-title">
    <header className="infra-db-heading">
      <div>
        <h2 id="infra-db-history-title">{t('История доступности')}</h2>
        <p>{t('Проверки подключения к хранилищу Orchestra')}</p>
      </div>
      <button type="button" className="btn secondary" onClick={report.reload} disabled={report.loading}>
        <RefreshCw size={16} aria-hidden="true"/> {t('Обновить статус')}
      </button>
    </header>
    <div className="infra-db-connection" role="status">{connectionMessage && t(connectionMessage)}</div>
    {database && <dl className="infra-db-totals">
      <div><dt>{t('Провайдер хранилища')}</dt><dd>{database.provider}</dd></div>
      <div><dt>{t('Успешные проверки')}</dt><dd>{checks.length ? `${available} / ${checks.length}` : '—'}</dd></div>
    </dl>}
    {checks.length > 0 ? <>
      <div className="infra-db-samples" aria-hidden="true">
        {checks.map(check => <span key={check.checkedAt} data-state={check.state}/>)}
      </div>
      <details className="infra-db-details">
        <summary>{t('Показать замеры')}</summary>
        <table aria-label={t('Последние проверки подключения')}>
          <thead><tr><th scope="col">{t('Время проверки')}</th><th scope="col">{t('Состояние')}</th></tr></thead>
          <tbody>{[...checks].reverse().map(check => <tr key={check.checkedAt}>
            <td><time dateTime={check.checkedAt}>{formatTime.format(new Date(check.checkedAt))}</time></td>
            <td><span className="infra-db-result" data-state={check.state}>{t(check.state === 'available' ? 'Подключение доступно' : 'Ошибка подключения')}</span></td>
          </tr>)}</tbody>
        </table>
      </details>
    </> : !report.error && <p className="footnote">{t(emptyMessage)}</p>}
  </section>;
}
