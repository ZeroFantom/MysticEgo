import {useLocale} from '../app/presentation';
import {useEffect} from 'react';
import {PublicNavigation as SiteNavigation} from '../app/PublicNavigation';
import {CinematicPreview} from '../app/CinematicPreview';
import {
  ArrowDownRight, ArrowUpRight, Box, Building2, Compass, Github, Send, Users,
  Server, ShieldCheck, Workflow, Bot, Monitor,
} from 'lucide-react';
import editorialImage from './media/club-editorial.webp';
import officeConcept from './media/studio-office.webp';
import clubConcept from './media/studio-club.webp';
import barConcept from './media/studio-bar.webp';
import {EtherArtGallery} from './EtherArtGallery';
import './studio.css';

const repository = 'https://github.com/ZeroFantom/MysticEgo';

const spaces = [
  {id:'office', number:'01', title:'MysticEgo Development Studio', type:'Студия разработки', image:officeConcept, alt:'Концепт рабочего места разработчика с изогнутым монитором и видом на Москва-Сити', description:'Пространство для разработки программного обеспечения и игр: удобные рабочие места, большие экраны, отдельные зоны для обсуждения проектов и отдыха.', details:'Изогнутые мониторы от 32″ · мыши Logitech · клавиатуры с макроклавишами и управлением медиа'},
  {id:'club', number:'02', title:'MysticEgo PC Club', type:'Компьютерный клуб', image:clubConcept, alt:'Концепт компьютерного клуба с рядами игровых станций и панорамными окнами на Москва-Сити', description:'Игровое пространство в едином стиле MysticEgo. Комфортные станции для одиночных и командных игр, локальные турниры и управление оборудованием средствами собственной платформы.', details:'Изогнутые мониторы от 32″ · мыши Logitech · клавиатуры с макро- и медиаклавишами'},
  {id:'bar', number:'03', title:'MysticEgo Lounge Bar', type:'Бар и лаунж', image:barConcept, alt:'Концепт лаунж-бара с тёплым освещением, фиолетовыми акцентами и видом на Москву', description:'Место для встреч, общения и отдыха после работы или игры. Тёмные материалы, мягкий свет, спокойные зоны посадки и отсылки к dark fantasy и sci-fi.', details:'Лаунж-зоны · барная стойка · встречи сообщества'},
] as const;

function StudioSpaces(){
 const t=useLocale();
 return <section id="spaces" className="studio-section landing-spaces" aria-labelledby="spaces-title">
   <div className="studio-section-heading">
     <p className="landing-kicker">{t("Видение / Пространства")}</p>
     <h2 id="spaces-title">{t("MysticEgo за пределами экрана")}</h2>
     <p>{t("Три направления будущего пространства студии: разработка, игры и отдых. Реальные материалы и техника, эстетика тёмного фэнтези и научной фантастики.")}</p>
     <p className="studio-note">{t("Концептуальные визуализации, созданные ИИ. Это не фотографии действующих заведений; адрес, сроки открытия и оснащение пока не утверждены.")}</p>
   </div>
   <div className="landing-space-list">
     {spaces.map(space=><article className="landing-space" key={space.id} data-space={space.id}>
       <figure className="landing-space-figure">
         <a href={space.image} target="_blank" rel="noreferrer" aria-label={t('Открыть концепт «{space}»').replace('{space}',t(space.type))}>
           <img src={space.image} alt={t(space.alt)} width={1672} height={941} loading="lazy" decoding="async"/>
         </a>
         <figcaption>{t("Концепт интерьера ·")} {t(space.type)}</figcaption>
       </figure>
       <div className="landing-space-copy">
         <p className="landing-kicker">{space.number} / {t(space.type)}</p>
         <h3>{space.title}</h3>
         <p>{t(space.description)}</p>
         <p className="landing-space-details">{t(space.details)}</p>
       </div>
     </article>)}
   </div>
 </section>;
}

const roles = [
  {
    title: 'Backend и инфраструктура',
    description: 'Развивать C#-сервисы, API узлов, диагностику и сценарии развёртывания.',
  },
  {
    title: 'Интерфейсы и тестирование',
    description: 'Улучшать веб-панели и настольные приложения. Проверять управление интерфейсом на Windows и KDE Plasma X11.',
  },
  {
    title: 'ИИ, VRM и интерактивная автоматизация',
    description: 'Развивать MCP, интеграцию локальных моделей, безопасную передачу задач на рабочий стол, липсинк, анимации и генерацию ресурсов персонажей.',
  },
  {
    title: 'Игровые системы и мир',
    description: 'Проектировать правила мира, поведение персонажей и цепочки событий для прототипа.',
  },
];

const partnerships = [
  {
    title: 'Пилот на площадке',
    description: 'Ищем клубы и команды, готовые проверить MysticEgo на своих рабочих станциях и дать обратную связь.',
  },
  {
    title: 'Реклама и партнёрство',
    description: 'Обсудим спонсорство технических материалов, совместные демонстрации и интеграции с оборудованием или сервисами.',
  },
  {
    title: 'Инвестиции',
    description: 'Финансирование помогло бы расширить тестирование на реальных площадках, улучшить инструменты развёртывания, проверить персонального ассистента и собрать игровой прототип Ether And Chaos.',
  },
];

const stack = ['C#', '.NET 10', 'ASP.NET Core', 'SignalR', 'React', 'TypeScript', 'Electron', 'Linux / systemd', 'GitHub Actions', 'SSH', 'MCP', 'Playwright', 'Three.js / VRM', 'EF Core', 'PostgreSQL', 'MS SQL', 'Docker', 'WPF', 'Avalonia'];

function discussion(topic: string) {
  return repository + '/issues/new?' + new URLSearchParams({title: topic});
}

export function LicenseLink({className,local=false}: {className?: string;local?:boolean}) {
  return <a className={className} href={local?'/license':'https://orchestra.isdarkline.ru/license'} target="_blank" rel="noreferrer">
    PolyForm Noncommercial 1.0.0
  </a>;
}

function PublicNavigation({page,scope}: {page: 'studio' | 'developer';scope:string}) {
  const t=useLocale();
  const title=t(page === 'studio' ? 'Студия MysticEgo' : 'Дмитрий Колыхалов · MysticEgo');
  useEffect(() => {
    const previous = document.title;
    document.title = title;
    return () => {
      document.title = previous;
    };
  }, [title]);

  return <SiteNavigation current={'/'+page} scope={scope}/>;
}

function PublicFooter() {
  const t=useLocale();
  return <footer className="studio-footer">
    <a href={repository}><Github size={17} aria-hidden="true"/>{t("Исходный код")}</a>
    <span>{t("Лицензия кода")} <LicenseLink local/></span>
  </footer>;
}

export function StudioPage({scope=''}:{scope?:string}={}) {
  const t=useLocale();
  return <div className="studio-site studio-landing" data-landing="studio">
    <PublicNavigation page="studio" scope={scope}/>
    <main className="studio-content">
      <section className="studio-hero studio-hero-cover landing-hero" aria-labelledby="studio-title">
        <span className="appearance-art-outgoing" aria-hidden="true" hidden/>
        <div className="landing-hero-copy">
          <p className="landing-kicker">{t("MysticEgo / Независимая студия")}</p>
          <h1 id="studio-title">{t("Студия")}<br/>MysticEgo</h1>
          <p>{t("Единая экосистема инфраструктуры, личных цифровых ассистентов и живых миров. От управления компьютерными площадками до персонального VRM, который сопровождает человека на компьютере и телефоне.")}</p>
          <div className="studio-actions">
            <a className="studio-button primary" href="#join">{t("Присоединиться к проекту")} <ArrowDownRight size={17} aria-hidden="true"/></a>
            <a className="studio-button" href="#partners">{t("Предложить партнёрство")}</a>
            <a className="studio-button" href="#spaces">{t("Будущие пространства")}</a>
          </div>
          <a className="landing-scroll" href="#projects">{t("Исследовать проекты")} <ArrowDownRight size={19} aria-hidden="true"/></a>
        </div>
        <span className="landing-index" aria-hidden="true">01 / 04</span>
      </section>

      <nav className="studio-section landing-section-nav" aria-label={t("На этой странице")}>
        <a className="studio-button" href="#projects">{t("Проекты")}</a>
        <a className="studio-button" href="#spaces">{t("Пространства")}</a>
        <a className="studio-button" href="#architecture">{t("Архитектура")}</a>
        <a className="studio-button" href="/developer">{t("Автор проекта")}</a>
      </nav>
      <section id="projects" className="studio-section landing-projects" aria-labelledby="studio-direction">
        <h2 id="studio-direction">{t("Над чем работаем")}</h2>
        <div className="studio-grid two landing-project-grid">
          <article className="studio-card landing-project">
            <img className="landing-project-image" src={editorialImage} alt={t("Рабочие станции компьютерного клуба")} loading="lazy" decoding="async"/>
            <div className="landing-project-copy">
            <span className="landing-kicker">{t("01 / Инфраструктура")}</span>
            <Server size={24} aria-hidden="true"/>
            <h3>{t("Инфраструктура MysticEgo")}</h3>
            <p>{t("Orchestra, Global, Local и Agent связывают организации, площадки и рабочие станции. Audit предоставляет личное пространство и подключение к организациям. Приоритет — надёжность развёртывания, диагностики и обновлений.")}</p>
            <a href={repository}>{t("Исходный код")} <ArrowUpRight size={16} aria-hidden="true"/></a>
            </div>
          </article>
          <article className="studio-card landing-project">
            <div className="landing-project-copy">
              <span className="landing-kicker">{t("02 / Инструменты разработки")}</span>
              <Monitor size={24} aria-hidden="true"/>
              <h3>MysticEgo CloudDesk</h3>
              <p>{t("Настольный центр развёртывания, обновления и диагностики серверов. Связывает локальные инструменты с удалённой инфраструктурой и GitHub Releases.")}</p>
              <a href={repository+'/releases'}>{t("Релизы")} <ArrowUpRight size={16} aria-hidden="true"/></a>
            </div>
          </article>
          <article className="studio-card landing-project">
            <div className="landing-project-copy">
              <span className="landing-kicker">{t("03 / ИИ · Экспериментальная разработка")}</span>
              <Bot size={24} aria-hidden="true"/>
              <h3>MysticEgo Assistant</h3>
              <p>{t("Персональный ассистент с VRM-аватаром, голосом, эмоциями, анимациями и локальными моделями. Цель — «вторые руки»: помощь в браузере и приложениях без перехвата физического ввода.")}</p>
              <p>{t("В разработке: локальный MCP, управление интерфейсами, переход аватара Web → Desktop, VRMA и процедурная генерация. Бесшовный переход, независимый курсор и нейросетевая генерация остаются целями.")}</p>
              <p className="studio-note">{t("Windows и KDE Plasma X11 — приоритетные среды. Прототип требует испытаний; не все функции входят в опубликованные релизы.")}</p>
              <a href={repository+'/pull/72'}>{t("Экспериментальная разработка")} <ArrowUpRight size={16} aria-hidden="true"/></a>
            </div>
          </article>
          <article className="studio-card landing-project">
            <div className="landing-world-image" aria-hidden="true"/>
            <div className="landing-project-copy">
            <span className="landing-kicker">{t("04 / Игровой замысел")}</span>
            <Compass size={24} aria-hidden="true"/>
            <h3>Ether And Chaos</h3>
            <p>{t("Концепция живого мира, где игроки и самостоятельные персонажи участвуют в общих событиях. Решения порождают локальные истории, а открытия развивают цивилизации в рамках законов мира.")}</p>
            <p>{t("Одна из идей — непрерывная история мира с возможностью его перерождения после гибели.")}</p>
            <a href="/game">{t("Исследовать мир Ether and Chaos →")}</a>
            <a href="#ether-art">{t('Галерея «Грани эфира»')} <ArrowDownRight size={16} aria-hidden="true"/></a>
            </div>
          </article>
        </div>
      </section>

      <section className="studio-section landing-band" aria-labelledby="identity-title">
        <div className="studio-section-heading"><p className="landing-kicker">{t("Видение / Персональная экосистема")}</p><h2 id="identity-title">{t("Личность в центре системы")}</h2><p>{t("Целевая архитектура: мобильный ключ, собственный интеллект на устройствах и единое присутствие ассистента. Эти возможности развиваются поэтапно.")}</p></div>
        <div className="studio-grid landing-identity-grid">
          <article className="studio-card"><ShieldCheck size={24}/><h3>DarkIdentity</h3><p>{t("DarkCard и телефон — основные ключи восстановления. DarkRing — быстрый NFC-вход; полная потеря доступа требует ручной проверки разработчиками.")}</p></article>
          <article className="studio-card"><Monitor size={24}/><h3>MysticEgo Mobile</h3><p>{t("Главный доверенный персональный узел: управление своими устройствами, подтверждение сессий, ассистент и VRM. Права ограничены ролью владельца.")}</p></article>
          <article className="studio-card"><Bot size={24}/><h3>VRM Presence</h3><p>{t("Личный ассистент на Mobile, Audit и Agent, локальный LM Studio на каждом ПК, раздельные контексты и разрешённая синхронизация.")}</p></article>
          <article className="studio-card"><Workflow size={24}/><h3>Distributed Labs</h3><p>{t("Цель CloudDesk — проверяемые временные топологии, отдельные базы, AI, голос и мониторинг с подтверждённой стоимостью и очисткой.")}</p></article>
        </div>
        <div className="studio-actions"><a className="studio-button primary" href={repository+'/blob/main/docs/architecture.md'}>{t("Архитектура")} <ArrowUpRight size={17}/></a><a className="studio-button" href={repository+'/blob/main/docs/architecture-examples.md'}>{t("Примеры сценариев")}</a></div>
      </section>
      <EtherArtGallery/>
      <StudioSpaces/>

      <section className="studio-section landing-scene" aria-labelledby="scene-title">
        <div className="studio-section-heading">
          <p className="landing-kicker">{t("Атмосфера / Оформление")}</p>
          <h2 id="scene-title">{t("Мир MysticEgo")}</h2>
          <p>{t("Живой пейзаж, свет и движение. Воспроизведение по желанию.")}</p>
        </div>
        <CinematicPreview/>
      </section>

      <section id="architecture" className="studio-section landing-band" aria-labelledby="studio-workflow">
        <div className="studio-section-heading">
          <h2 id="studio-workflow">{t("От инфраструктуры до личности")}</h2>
          <p>{t("Orchestra отвечает за установки и обновления. Global объединяет площадки, Local знает оборудование каждого клуба, Agent сообщает о состоянии конкретного ПК, а Audit связывает личный профиль и компьютер пользователя. Mobile становится главным персональным ключом, а не очередным интерфейсом.")}</p>
        </div>
        <ol className="studio-steps">
          <li><strong>Orchestra</strong><span>{t("Реестр, версии и состояние развёртывания")}</span></li>
          <li><strong>Global</strong><span>{t("Доступ и управление сетью площадок")}</span></li>
          <li><strong>Local</strong><span>{t("Регистрация и работа внутри площадки")}</span></li>
          <li><strong>Agent</strong><span>{t("Диагностика и разрешённые операции на ПК")}</span></li>
          <li><strong>Audit</strong><span>{t("Личный компьютер и ассистент")}</span></li>
        </ol>
        <p>{t("Личный контур Audit и Mobile не зависит от клуба. Local и Agent работают в LAN; облачный стенд имитирует эту границу.")}</p>
        <p>{t("Приоритет пилота — измерить время подключения станции, восстановления после сбоя и обновления нескольких площадок. Для Ether And Chaos ближайшая цель — небольшой игровой прототип, где событие возникает из действий участников, а его последствия сохраняются.")}</p>
      </section>

      <section className="studio-section"><h2>{t("Как студия проверяет свои идеи")}</h2><p>{t("Сначала воспроизводим задачу на одном ПК. Затем подключаем второй узел и проверяем, что произойдёт при потере связи. Так команда собирает материал для инструкции, которую можно повторить на другой площадке.")}</p><a href="/finance">{t("Бюджет и критерии пилота →")}</a></section>

      <section id="join" className="studio-section" aria-labelledby="studio-recruitment">
        <h2 id="studio-recruitment">{t("Присоединиться к разработке")}</h2>
        <p>{t("Ищем участников для задач проекта и раннего прототипирования.")}</p>
        <div className="studio-grid">
          {roles.map(role => <article className="studio-card" key={role.title}>
            <h3>{t(role.title)}</h3>
            <p>{t(role.description)}</p>
          </article>)}
        </div>
        <div className="studio-actions">
          <a className="studio-button primary" href={discussion(t('Участие в разработке MysticEgo'))}>{t("Предложить участие")} <ArrowUpRight size={16} aria-hidden="true"/></a>
          <a className="studio-button" href={repository + '/blob/main/CONTRIBUTING.md'}>{t("Как внести вклад")}</a>
        </div>
        <p className="studio-note">{t("Тема в GitHub Issues будет публичной. Достаточно указать направление и ссылку на открытое портфолио.")}</p>
      </section>

      <section id="partners" className="studio-section" aria-labelledby="studio-partners">
        <h2 id="studio-partners">{t("Партнёрство и финансирование")}</h2>
        <div className="studio-grid">
          {partnerships.map(item => <article className="studio-card" key={item.title}>
            <Building2 size={21} aria-hidden="true"/>
            <h3>{t(item.title)}</h3>
            <p>{t(item.description)}</p>
            <a href={item.title === 'Инвестиции' ? '/investors' : discussion(t(item.title) + ' · MysticEgo')}>{t("Начать обсуждение")} <ArrowUpRight size={15} aria-hidden="true"/></a>
          </article>)}
        </div>
        <p className="studio-note">{t("Для первого сообщения достаточно описать формат сотрудничества. Для коммерческих разрешений или непубличного обсуждения напишите")} <a href="mailto:zero.dark.lie@gmail.com">DarkLie:Zero</a>.</p>
      </section>
    </main>
    <PublicFooter/>
  </div>;
}

export function DeveloperPage({scope=''}:{scope?:string}={}) {
  const t=useLocale();
  return <div className="studio-site studio-landing" data-landing="developer">
    <PublicNavigation page="developer" scope={scope}/>
    <main className="studio-content developer-content">
      <section className="studio-hero developer-hero landing-hero" aria-labelledby="developer-title">
        <span className="appearance-art-outgoing" aria-hidden="true" hidden/>
        <div className="landing-hero-copy">
          <p className="studio-role landing-kicker">Zero Fantom / C# · .NET</p>
          <h1 id="developer-title">{t("Колыхалов")}<br/>{t("Дмитрий")}<br/>{t("Антонович")}</h1>
          <p className="developer-meta">{t("C# / .NET · Серверные и настольные приложения")}</p>
          <p>{t("Автор и разработчик MysticEgo. Проектирую распределённые C#/.NET-сервисы, веб-панели, настольные приложения и автоматизацию рабочих станций. Развиваю интеграцию локальных ИИ-моделей и VRM-персонажей с программным обеспечением.")}</p>
          <div className="studio-actions">
            <a className="studio-button primary" href="https://github.com/ZeroFantom"><Github size={18} aria-hidden="true"/>{t("Профиль GitHub")}</a>
            <a className="studio-button" href={repository}>{t("Код MysticEgo")} <ArrowUpRight size={17} aria-hidden="true"/></a>
          </div>
          <a className="landing-scroll" href="#experience">{t("Смотреть проекты")} <ArrowDownRight size={19} aria-hidden="true"/></a>
        </div>
        <span className="landing-index" aria-hidden="true">Zero / Developer</span>
      </section>
      <nav className="studio-section landing-section-nav" aria-label={t("На этой странице")}>
        <a className="studio-button" href="#experience">{t("Проекты и опыт")}</a>
        <a className="studio-button" href="#developer-contact">{t("Контакты и стек")}</a>
        <a className="studio-button" href="https://github.com/ZeroFantom" rel="noreferrer">GitHub</a>
      </nav>
      <section className="studio-section"><h2>{t("От рабочей станции к миру игры")}</h2><p>{t("Работа с компьютерным парком началась с практического вопроса: как администратору узнать, что происходит на конкретном ПК? Я связал агент станции с локальным API площадки. Общий сервис собирал сведения по сети и мог обратиться к агенту напрямую при недоступности локального узла.")}</p><p>{t("В MysticEgo я развиваю тот же подход к наблюдаемости. Для клуба важно понять, почему станция потеряла связь. Для игрового мира — восстановить, какое событие изменило состояние персонажа.")}</p></section>
      <section id="developer-contact" className="studio-section landing-contact" aria-labelledby="contact-title">
        <div className="studio-section-heading">
          <p className="landing-kicker">{t("Контакты / Стек")}</p>
          <h2 id="contact-title">{t("На связи")}</h2>
          <div className="developer-links">
            <a href="https://t.me/ZeroPhantomLie"><Send size={18} aria-hidden="true"/><span><strong>Telegram</strong><small>@ZeroPhantomLie</small></span><ArrowUpRight size={16} aria-hidden="true"/></a>
            <a href="https://vk.com/id154351348"><Users size={18} aria-hidden="true"/><span><strong>{t("ВКонтакте")}</strong><small>{t("Профиль")}</small></span><ArrowUpRight size={16} aria-hidden="true"/></a>
          </div>
        </div>
        <div className="landing-tech">
          <h2>{t("Технический стек")}</h2>
          <ul className="studio-stack">{stack.map(tech => <li key={tech}>{tech}</li>)}</ul>
        </div>
      </section>
      <section id="experience" className="studio-section landing-band landing-experience">
        <p className="landing-kicker">{t("Практика / Разработка")}</p>
        <h2>{t("Проекты и опыт")}</h2>
        <div className="studio-grid">
          <article className="studio-card">
            <Workflow size={24} aria-hidden="true"/>
            <h3>{t("Распределённая система управления ПК")}</h3>
            <p>{t("Спроектировал схему с агентами на рабочих станциях, локальным API площадки и глобальным API. Global агрегирует данные и при недоступности Local может обратиться к агентам напрямую.")}</p>
          </article>
          <article className="studio-card">
            <Server size={24} aria-hidden="true"/>
            <h3>MysticEgo CloudDesk</h3>
            <p>{t("Настольный инструмент на C# и Electron для развёртывания, обновления и диагностики серверов. Работал с SSH, интеграцией GitHub Releases и журналами операций.")}</p>
          </article>
          <article className="studio-card">
            <Bot size={24} aria-hidden="true"/>
            <h3>{t("Персональный ИИ и VRM")}</h3>
            <p>{t("Развиваю MCP-интеграцию, управление браузерным и настольным интерфейсом, передачу действий между Agent/Audit и интерактивным исполнителем. Работаю над общим VRM-рендерером, липсинком, анимациями и генерацией ресурсов. Экспериментальная ветка, испытания ещё предстоят.")}</p>
          </article>
          <article className="studio-card">
            <ShieldCheck size={24} aria-hidden="true"/>
            <h3>{t("Диагностика рабочих станций")}</h3>
            <p>{t("Работал с проверкой устройств, журналированием, интеграциями OpenRGB и Logitech G HUB и диагностическими командами MCP для Audit.")}</p>
          </article>
        </div>
      </section>
      <section className="studio-section landing-band" aria-labelledby="developer-architecture-title">
        <p className="landing-kicker">{t("Инженерный фокус")}</p><h2 id="developer-architecture-title">{t("Проектирование экосистем")}</h2>
        <div className="studio-grid landing-identity-grid">
          <article className="studio-card"><Workflow size={24}/><h3>{t("Распределённые системы")}</h3><p>{t("Разделение локального, организационного и центрального управления; API, SignalR, диагностика и отказоустойчивость.")}</p></article>
          <article className="studio-card"><ShieldCheck size={24}/><h3>{t("Идентификация и мобильный клиент")}</h3><p>{t("Проектирую модель доверенных устройств, NFC-ключей, восстановления личности и разрешений. Это целевая архитектура, а не готовый механизм авторизации.")}</p></article>
          <article className="studio-card"><Bot size={24}/><h3>{t("Персональный интеллект")}</h3><p>{t("Локальные модели и MCP-инструменты, изолированные контексты, VRM и связь между личными устройствами.")}</p></article>
        </div>
        <div className="studio-actions"><a className="studio-button primary" href={repository+'/blob/main/docs/architecture.md'}>{t("Инженерная архитектура")} <ArrowUpRight size={17}/></a><a className="studio-button" href={repository+'/blob/main/docs/architecture-examples.md'}>{t("Сценарии проверок")}</a></div>
      </section>
      <section className="studio-section studio-ideas">
        <h2>{t("Идеи, которые хочу развивать")}</h2>
        <p>{t("Инфраструктура с прозрачными правами доступа, персональный ИИ как параллельный помощник пользователя и живые цифровые персонажи. В играх — самостоятельные жители, локальные события и последствия, которые сохраняются после выхода игрока.")}</p>
        <div className="studio-actions"><a className="studio-button primary" href={repository+'/blob/main/docs/architecture.md'}>{t("Архитектура проекта")} <ArrowUpRight size={17}/></a><a className="studio-button" href={repository+'/actions'}>{t("Проверки CI")}</a></div>
        <a href="/studio">{t("Подробнее о проектах студии")} <ArrowUpRight size={16} aria-hidden="true"/></a>
      </section>
    </main>
    <PublicFooter/>
  </div>;
}
