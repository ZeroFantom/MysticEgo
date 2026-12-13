import {RefreshCw} from 'lucide-react';
import {useApp, useRemote} from '../app/context';
import {useLocale} from '../app/presentation';
import {Panel} from '../components/primitives';
import {DashboardHero} from '../components/DashboardHero';

type Site = {
  id: string;
  name: string;
  enabled: boolean;
  registeredAgents: number;
  lastReportAt: string | null;
};
type Overview = {organizationName: string; sites: Site[]};

export function GlobalSites() {
  const {api} = useApp();
  const t = useLocale();
  const overview = useRemote(() => api.request<Overview>('/managed/organization/sites'), [api], 30_000);
  const data = overview.error ? null : overview.value;

  return <>
    <DashboardHero eyebrow="GLOBAL · ОБЗОР" title={data?.organizationName || 'Обзор организации'} description="Площадки Local и зарегистрированные рабочие станции"
      action={<button className="btn secondary" disabled={overview.loading} onClick={overview.reload}>
        <RefreshCw size={16} aria-hidden="true"/> {t('Обновить')}
      </button>}/>
    <Panel title="Площадки Local">
      {!data ? <p role="status">{t(overview.error
        ? 'Площадки недоступны. Проверьте подключение Global к Orchestra и права на организацию.'
        : 'Загружаем площадки…')}</p>
      : data.sites.length === 0 ? <p role="status">{t('У этой организации пока нет площадок.')}</p>
      : <div className="table-wrap"><table aria-label={t('Площадки организации')}>
        <thead><tr>
          <th scope="col">{t('Площадка')}</th><th scope="col">{t('Регистрация')}</th>
          <th scope="col">{t('Станции Agent')}</th><th scope="col">{t('Последний отчёт')}</th>
        </tr></thead>
        <tbody>{data.sites.map(site => <tr key={site.id}>
          <th scope="row">{site.name}</th>
          <td>{t(site.enabled ? 'Включена' : 'Отключена')}</td>
          <td>{site.registeredAgents}</td>
          <td>{site.lastReportAt ? <time dateTime={site.lastReportAt}>
            {new Date(site.lastReportAt).toLocaleString()}
          </time> : t('Нет отчёта')}</td>
        </tr>)}</tbody>
      </table></div>}
    </Panel>
  </>;
}
