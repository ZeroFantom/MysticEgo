import {PublicNavigation} from '../app/PublicNavigation';
import {DownloadDialog} from '../app/DownloadDialog';
import {LicenseLink} from './Studio';
import {useEffect,useState} from 'react';
import {CloudCog,Download,Laptop,Monitor,Server,ShieldCheck} from 'lucide-react';
import {useApp,useRemote} from '../app/context';
import './desktop-downloads.css';
import {AndroidDownloadCard} from '../app/MobileAppOffer';
import {useLocale} from '../app/presentation';

type DownloadAsset={tag:string;url:string;fileName?:string;format?:'exe'|'run'|'zip'|'apk'};
type Downloads=Partial<Record<string,DownloadAsset>>;
const releasePage="https://github.com/ZeroFantom/MysticEgo/releases";
const publicApps=[
  {name:'AuditDesktop',icon:ShieldCheck,tone:'audit',description:'Личное рабочее пространство аудитора. Войдите в MysticEgo, чтобы запустить личный Audit и открыть его панель прямо из приложения.',
    features:['Личная панель Audit','Доступ к организациям','Заявка в команду разработки'],windows:'AuditDesktop.exe',linux:'./audit-desktop'},
  {name:'AgentDesktop',icon:Monitor,tone:'agent',description:'Приложение для компьютеров клуба. Получает профиль рабочей станции по локальной сети и запускает Agent.',
    features:['Подключение по приглашению Local','Панель рабочей станции','Статус связи с клубом'],windows:'AgentDesktop.cmd',linux:'./agent-desktop'},
  {name:'LocalDesktop',icon:Server,tone:'local',description:'Приложение администратора площадки. Загружает профиль у указанного Global и запускает Local в сети клуба.',
    features:['Получение профиля через Global','Запуск Local и журнал','Сетевые приглашения для Agent через панель Local'],windows:'LocalDesktop.cmd',linux:'./local-desktop'}
];
const cloudDesk={name:'CloudDesk',icon:CloudCog,tone:'cloud',description:'Единое приложение разработчика: локальный центр и удалённая инфраструктура MysticEgo.',
  features:['Локальные Auth, Orchestra и Audit без облачной авторизации','Инвентарь VPS Timeweb и DNS','Развёртывание через SSH','Обновление Orchestra и Global с журналом этапов'],
  windows:'tools\\MysticEgo.CloudDesk\\run-windows.cmd',linux:'bash tools/MysticEgo.CloudDesk/run.sh'};


function AppCard({app,downloads,loading}:{app:typeof cloudDesk;downloads?:Downloads;loading:boolean}){
  const t=useLocale();
  const Icon=app.icon;
  return <article className="desktop-download-card" data-product={app.tone}>
    <span className="desktop-download-icon"><Icon size={24} aria-hidden="true"/></span>
    <h2>{app.name}</h2>
    <p>{t(app.description)}</p>
    <ul>{app.features.map(feature=><li key={feature}>{t(feature)}</li>)}</ul>
    <div className="desktop-download-platforms">
      {(['windows','linux'] as const).map(platform=>{
        const direct=downloads?.[app.tone+'-'+platform];
        const asset=direct??downloads?.[platform];
        const format=asset?.format??(direct?(platform==='windows'?'exe':'run'):'zip');
        const os=platform==='windows'?'Windows x64':'Linux x64';
        return <div key={platform}>
          {asset?<a className="btn secondary" href={asset.url} rel="noreferrer" aria-label={t('Скачать {app} для {os} на GitHub').replace('{app}',app.name).replace('{os}',os)}><Download size={16} aria-hidden="true"/>{os} · {format.toUpperCase()}</a>:
            <span className="desktop-download-os">{os}</span>}
          <small>{asset?.tag??t(loading?'Проверяем GitHub…':'Прямая ссылка недоступна')}</small>
          {asset&&(format==='exe'?<small>{t('Запустите установщик EXE')}</small>:
            <code>{format==='zip'?app[platform]:`bash ./MysticEgo-${app.name}-linux-x64.run`}</code>)}
          {asset&&format==='run'&&<small>{t("Откройте терминал в папке загрузки. Запускайте через bash без sudo; скачанный файл может не иметь права выполнения.")}</small>}
          {asset&&format==='zip'&&<small>{t("Резервный ZIP-комплект")}</small>}
        </div>;
      })}
    </div>
    <DownloadDialog name={app.name}>
      <p><strong>Windows x64.</strong> {t("Запустите скачанный установщик EXE.")}</p>
      <p><strong>Linux x64.</strong> {t("В папке загрузки выполните")} <code>bash ./MysticEgo-{app.name}-linux-x64.run</code>.</p>
      <p><strong>{t("Архив ZIP.")}</strong> {t("Распакуйте его и запустите команду для своей системы.")}</p>
      <p>{t("Файлы релиза и контрольные суммы доступны на GitHub.")}</p>
      <a className="btn secondary" href={releasePage}>{t("Открыть GitHub Releases")}</a>
    </DownloadDialog>
  </article>;
}

export function PublicDesktopDownloads({scope=''}:{scope?:string}={}){
  const t=useLocale();
  const title=t('Приложения MysticEgo');
  const [downloads,setDownloads]=useState<Downloads>();
  const [error,setError]=useState(false);
  const [revision,retry]=useState(0);
  useEffect(()=>{
    const previous=document.title;
    document.title=title;
    return ()=>{document.title=previous};
  },[title]);
  useEffect(()=>{
    const controller=new AbortController();
    setError(false);
    fetch('/api/v1/public/desktop-downloads',{
      credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12000)])
    }).then(async response=>{
      if(!response.ok)throw Error('GitHub');
      const data:Downloads=await response.json();
      if(!controller.signal.aborted)setDownloads(data);
    }).catch(()=>{if(!controller.signal.aborted)setError(true)});
    return ()=>controller.abort();
  },[revision]);
  return <main className="desktop-downloads desktop-downloads-public">
    <PublicNavigation current="/desktop-downloads" scope={scope}/>
    <header className="desktop-download-hero">
      <div className="desktop-download-hero-copy">
        <p className="desktop-download-kicker"><Laptop size={22} aria-hidden="true"/> {t('MysticEgo / Приложения')}</p>
        <h1>{title}</h1>
        <p>{t("Выберите нужное приложение и ОС. Windows: запустите EXE. Linux x64: запустите скачанный RUN-файл через bash. Среды выполнения включены. Для Android доступна отдельная карточка приложения. Если установщика для ПК пока нет, доступен прежний ZIP.")}</p>
        <a className="desktop-download-jump" href="#applications"><Download size={18} aria-hidden="true"/> {t("Выбрать приложение")}</a>
      </div>
    </header>
    <section id="applications" className="desktop-download-content" aria-labelledby="desktop-applications-title">
      <h2 id="desktop-applications-title">{t("Скачивание приложений")}</h2>
      {error&&<p role="status">{t("Не удалось получить актуальные ссылки.")} <a href={releasePage}>{t("Открыть GitHub Releases")}</a> · <button className="btn secondary" onClick={()=>retry(value=>value+1)}>{t("Повторить")}</button></p>}
      <div className="desktop-download-grid">{publicApps.map(app=><AppCard key={app.name} app={app} downloads={downloads} loading={!downloads&&!error}/>)}<AndroidDownloadCard asset={downloads?.android} loading={!downloads&&!error} unavailable={error}/></div>
    </section>
    <footer className="desktop-download-footnote">{t("Лицензия исходного кода")} <LicenseLink local/>.</footer>
  </main>;
}

export function CloudDeskDownloads(){
  const t=useLocale();
  const {api}=useApp();
  const releases=useRemote(()=>api.request<Downloads>('/managed/clouddesk-downloads'),[api],0,true);
  return <div className="desktop-downloads">
    <header className="desktop-download-hero"><CloudCog size={29} aria-hidden="true"/><h1>{t("Скачать CloudDesk")}</h1>
      <p>{t("Выберите установщик или резервный ZIP. CloudDesk поддерживает Windows 10/11 x64 и Linux x64. Windows-установщик включает клиентские инструменты SSH и GitHub CLI; в Linux нужны системные SSH, GitHub CLI и хранилище секретов.")}</p></header>
    {releases.error&&<section className="download-recovery" role="status">
      <div><strong>{t("Прямые ссылки CloudDesk")}</strong><p>{releases.error}</p></div>
      <div className="row-actions">
        <a className="btn secondary" href={releasePage} target="_blank" rel="noreferrer"><Download size={16} aria-hidden="true"/> {t("Открыть GitHub Releases")}</a>
        <button type="button" className="btn secondary" onClick={releases.reload}>{t("Повторить")}</button>
      </div>
    </section>}
    <AppCard app={cloudDesk} downloads={releases.value??undefined} loading={releases.loading}/>
  </div>;
}
