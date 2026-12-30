import {useState} from 'react';
import {Building2, ChevronDown, LayoutGrid, List, ListFilter, Monitor, RefreshCw, Search} from 'lucide-react';
import {useApp, useRemote} from '../app/context';
import {useLocale, usePresentation} from '../app/presentation';
import {Panel} from '../components/primitives';
import {DashboardHero} from '../components/DashboardHero';
import './global-sites.css';

const states = ['current', 'issue', 'stale', 'missing', 'disabled'] as const;
type State = typeof states[number];
type Reports = Record<State, number>;
type Site = {
  id: string;
  name: string;
  enabled: boolean;
  registeredAgents: number;
  lastReportAt: string | null;
  reportState?: State;
  agentReports?: Reports;
};
type Overview = {globalId?: string; organizationName: string; canManageSites?: boolean; sites: Site[]};
type Station = Pick<Site, 'id'|'name'|'enabled'|'lastReportAt'|'reportState'> & {
  inventory?: {platform: string; architecture: string; logicalProcessors: number; serviceVersion?: string | null} | null;
};
type Inventory = {siteId: string; stations: Station[]};
const endpoint = '/managed/organization/sites';
const requestOptions = {cache:'no-store', redirect:'error'} as const;
const localLabels = {
  current:'Свежий отчёт', issue:'Нужна проверка', stale:'Отчёт устарел',
  missing:'Нет отчёта', disabled:'Отключена', unknown:'Статус неизвестен'
};
const agentLabels = {
  current:'Без замечаний', issue:'Нужна проверка', stale:'Устарели',
  missing:'Нет отчёта', disabled:'Отключены'
};

// A previous Orchestra build returns registrations only. Never derive readiness
// from the registration count or the browser clock.
function reportState(site: Station): keyof typeof localLabels {
  if (!site.enabled) return 'disabled';
  return site.reportState && states.includes(site.reportState) ? site.reportState : 'unknown';
}

function summary(site: Site) {
  const state = reportState(site);
  const counts = site.agentReports;
  const reports = counts && states.every(key => Number.isSafeInteger(counts[key]) && counts[key] >= 0) &&
    states.reduce((n, key) => n + counts[key], 0) === site.registeredAgents ? counts : null;
  const attention = state !== 'disabled' && (state !== 'current' ||
    (reports ? reports.issue + reports.stale + reports.missing > 0 : site.registeredAgents > 0));
  return {site, state, reports, attention};
}

function ReportTime({seen}: {seen: string | null}) {
  const {value:{language}} = usePresentation();
  const t = useLocale();
  return seen && Number.isFinite(Date.parse(seen))
    ? <time dateTime={seen}>{new Date(seen).toLocaleString(language)}</time> : t('Нет данных');
}

function SearchBox({label, value, change}: {label: string; value: string; change: (text: string) => void}) {
  return <label>
    <Search size={16} aria-hidden="true"/>
    <input type="search" aria-label={label} placeholder={label}
      value={value} onChange={event => change(event.target.value)}/>
  </label>;
}

const platformNames: Record<string,string> = {windows:'Windows', linux:'Linux', macos:'macOS'};
const normalized = (name:string) => name.trim().toLowerCase();

function StationRow({station, hall}: {station:Station; hall:boolean}) {
  const t = useLocale();
  const state = reportState(station);
  const hardware = state === 'current' || state === 'issue' ? station.inventory : null;
  const version = hardware?.serviceVersion;
  const os = hardware && Object.hasOwn(platformNames,hardware.platform) ? platformNames[hardware.platform] : t('Другая ОС');
  return <li data-state={state}>
    <span>
      <strong>{hall && <Monitor size={17} aria-hidden="true"/>}{station.name}</strong>
      <span className="global-site-state">{t(localLabels[state])}</span>
      <ReportTime seen={station.lastReportAt}/>
    </span>
    <span>
      {hardware ? <span>{os} · {hardware.architecture}{!hall && <> · {t('Логических процессоров')} {hardware.logicalProcessors}</>}</span>
        : !hall && <small>{t('Нет данных об оборудовании')}</small>}
      {(!hall || hardware) && <small>{t('Версия службы')} {version && /^\d+(?:\.\d+){1,3}$/.test(version) ? version : '—'}</small>}
    </span>
  </li>;
}

function SiteInventory({siteId}: {siteId: string}) {
  const {api} = useApp();
  const t = useLocale();
  const {value:{language}} = usePresentation();
  const [query, setQuery] = useState({text:'', pinned:new Set<string>()});
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [hall, setHall] = useState(false);
  const inventory = useRemote(async () => {
    const data = await api.request<Inventory>(endpoint + '/' + encodeURIComponent(siteId) + '/stations', requestOptions);
    if (data?.siteId !== siteId || !Array.isArray(data.stations)) throw Error('Wrong inventory');
    const ids = new Set<string>();
    for (const row of data.stations) {
      if (!row?.id || typeof row.id !== 'string' || ids.has(row.id) || typeof row.name !== 'string' ||
          !row.name.trim() || typeof row.enabled !== 'boolean') throw Error('Invalid station');
      ids.add(row.id);
    }
    return data.stations;
  }, [api, siteId], 30_000);
  const stations = inventory.error ? null : inventory.value;
  if (!stations) return <p role="status">{t(inventory.error
    ? 'Инвентарь недоступен. Проверьте подключение и права владельца.'
    : 'Загружаем инвентарь…')}</p>;
  if (!stations.length) return <p role="status">{t('Нет зарегистрированных станций.')}</p>;

  // Keep exact matches tied to their identity across refreshes. If PC1 leaves
  // this site, a search for it must not suddenly show PC10 instead.
  const search = (text:string) => {
    const term = normalized(text);
    const exact = term ? stations.filter(row => normalized(row.name) === term) : [];
    setQuery({text, pinned:new Set(exact.map(row => row.id))});
  };
  const needle = normalized(query.text);
  const matching = stations.filter(row => query.pinned.size ? query.pinned.has(row.id) :
    normalized(row.name).includes(needle));
  const attention = matching.filter(row => {
    const state = reportState(row);
    return state !== 'disabled' && state !== 'current';
  });
  const order = new Intl.Collator(language,{numeric:true,sensitivity:'base'});
  const visible = (attentionOnly ? attention : matching).sort((a,b) => order.compare(a.name,b.name) || a.id.localeCompare(b.id));
  return <div className="global-inventory">
    <div className="global-sites-tools">
      <SearchBox label={t('Поиск по имени станции')} value={query.text} change={search}/>
      <button type="button" aria-pressed={attentionOnly} onClick={() => setAttentionOnly(!attentionOnly)}>
        <ListFilter size={16} aria-hidden="true"/>{t('Требуют внимания')} <strong>{attention.length}</strong>
      </button>
    </div>
    <div className="global-sites-tools global-inventory-layout">
      <span role="status">{t('Станции Agent')} <strong>{visible.length} / {stations.length}</strong></span>
      <div role="group" aria-label={t('Вид станций')}>
        <button type="button" aria-pressed={!hall} onClick={() => setHall(false)}>
          <List size={16} aria-hidden="true"/>{t('Список')}
        </button>
        <button type="button" aria-pressed={hall} onClick={() => setHall(true)}>
          <LayoutGrid size={16} aria-hidden="true"/>{t('Зал')}
        </button>
      </div>
    </div>
    {visible.length ? <ul className={hall ? 'global-station-hall' : undefined} aria-label={t('Станции Agent')}>
      {visible.map(station => <StationRow key={station.id} station={station} hall={hall}/>)}
    </ul> : <p>{t('По этим условиям станций нет.')}</p>}
  </div>;
}

function InventoryToggle({siteId}: {siteId: string}) {
  const [open, setOpen] = useState(false);
  const t = useLocale();
  return <div className="global-site-inventory">
    <button className="btn secondary" aria-expanded={open} onClick={() => setOpen(!open)}>
      {t(open ? 'Скрыть станции' : 'Показать станции')}
    </button>
    {open && <SiteInventory siteId={siteId}/>}
  </div>;
}

function SiteCard({entry, canManage}: {entry: ReturnType<typeof summary>; canManage: boolean}) {
  const {site, state, reports} = entry;
  const t = useLocale();
  const [expanded, setExpanded] = useState(false);
  return <details className="global-site-card" name="global-site" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>
      <span className="global-site-name">
        <Building2 size={20} aria-hidden="true"/>
        <span><strong>{site.name}</strong>
          <span className="global-site-state" data-state={state}>{t(localLabels[state])}</span>
        </span>
      </span>
      <span className="global-site-time">
        <small>{t('Последний отчёт Local')}</small>
        <ReportTime seen={site.lastReportAt}/>
      </span>
      <span className="global-site-agents">
        {reports && site.registeredAgents > 0 ? <>
          <span>{t('Agent без замечаний')} <strong>{reports.current} / {site.registeredAgents}</strong></span>
          <span className="global-site-bar" aria-hidden="true">
            {states.map(key => reports[key] > 0 && <span key={key} data-state={key} style={{flexGrow:reports[key]}}/>)}
          </span>
        </> : <><small>{t('Зарегистрировано Agent')}</small><strong>{site.registeredAgents}</strong></>}
      </span>
      <ChevronDown className="global-site-chevron" size={18} aria-hidden="true"/>
    </summary>
    {reports ? <dl aria-label={t('Сводка по Agent')}>
      {states.map(key => <div key={key} data-state={key}>
        <dt>{t(agentLabels[key])}</dt><dd>{reports[key]}</dd>
      </div>)}
    </dl> : <p>{t('Сводка по отчётам Agent недоступна.')}</p>}
    {expanded && canManage && site.enabled === true && <InventoryToggle siteId={site.id}/>}
  </details>;
}

function SiteList({sites, canManage}: {sites: Site[]; canManage: boolean}) {
  const t = useLocale();
  const [query, setQuery] = useState('');
  const [attentionOnly, setAttentionOnly] = useState(false);
  const entries = sites.map(summary);
  const needle = query.trim().toLowerCase();
  const matching = entries.filter(entry => entry.site.name.toLowerCase().includes(needle));
  const attention = matching.filter(entry => entry.attention);
  const visible = attentionOnly ? attention : matching;
  return <div className="global-sites">
    <div className="global-sites-tools">
      <SearchBox label={t('Поиск по названию площадки')} value={query} change={setQuery}/>
      <button type="button" aria-pressed={attentionOnly} onClick={() => setAttentionOnly(!attentionOnly)}>
        <ListFilter size={16} aria-hidden="true"/>{t('Требуют внимания')} <strong>{attention.length}</strong>
      </button>
    </div>
    <div className="global-sites-totals" role="status">
      <span>{t('Площадки Local')} <strong>{visible.length} / {sites.length}</strong></span>
      <span>{t('Зарегистрировано Agent')} <strong>{visible.reduce((n,item) => n + item.site.registeredAgents, 0)}</strong></span>
    </div>
    {visible.length ? visible.map(entry => <SiteCard key={entry.site.id} entry={entry} canManage={canManage}/>)
      : <p>{t('По этим условиям площадок нет.')}</p>}
  </div>;
}

export function GlobalSites() {
  const {api} = useApp();
  const t = useLocale();
  const {value:{language}} = usePresentation();
  const overview = useRemote(async () => {
    const data = await api.request<Overview>(endpoint, requestOptions);
    if (!Array.isArray(data?.sites)) throw Error('Missing site overview');
    return {api, data};
  }, [api], 30_000);
  const data = !overview.error && overview.value?.api === api ? overview.value.data : null;

  return <>
    <DashboardHero eyebrow="GLOBAL · ОБЗОР" title={data?.organizationName || 'Обзор организации'} description="Площадки Local и зарегистрированные рабочие станции"
      action={<button className="btn secondary" disabled={overview.loading} onClick={overview.reload}>
        <RefreshCw size={16} aria-hidden="true"/> {t('Обновить')}
      </button>}/>
    <Panel title="Площадки Local" aside={data && overview.lastSuccess &&
      <span className="global-sites-asof">{t('Снимок получен')} {new Date(overview.lastSuccess).toLocaleTimeString(language)}</span>}>
      {!data ? <p role="status">{t(overview.error
        ? 'Площадки недоступны. Проверьте подключение Global к Orchestra и права на организацию.'
        : 'Загружаем площадки…')}</p>
      : data.sites.length === 0 ? <p role="status">{t('У этой организации пока нет площадок.')}</p>
      : <SiteList key={data.globalId} sites={data.sites} canManage={data.canManageSites === true && Boolean(data.globalId)}/>}
    </Panel>
  </>;
}
