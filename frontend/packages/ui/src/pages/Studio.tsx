import {useLocale} from '../app/presentation';
import {useEffect,useState} from 'react';
import {PublicNavigation as SiteNavigation} from '../app/PublicNavigation';
import {
  ArrowDownRight, ArrowUpRight, Box, Building2, Compass, Github, Send, Users,
  Server, Bot, Monitor,
} from 'lucide-react';
import editorialImage from './media/club-editorial.webp';
import officeConcept from './media/studio-office.webp';
import clubConcept from './media/studio-club.webp';
import barConcept from './media/studio-bar.webp';
import {ProjectArt} from './ProjectArt';
import etherLandscape from './media/ether-causeway.webp';
import waystation from './media/ether-waystation.webp';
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

function NightSky(){
  return <div className="studio-sky" aria-hidden="true">
    <i className="sky-meteor"/><i className="sky-meteor"/>
    <div className="sky-stars">{Array.from({length:18},(_,i)=>
      <i key={i} style={{left:((19*i+7)%96)+'%',top:((31*i+11)%88)+'%',animationDelay:(-i*.83)+'s'}}/>
    )}</div>
    <div className="sky-water"/>
  </div>;
}

const stories = [
  {name:"В клубе", title:"Куда пропал двенадцатый?", opening:"До начала матча пять минут. На схеме клуба погасла одна станция. Для администратора есть большая разница между «компьютер выключен» и «мы давно ничего от него не слышали».", detail:"Поэтому мы разделили роли. Agent отправляет сведения с ПК, Local собирает картину зала, а Global позволяет сравнить её с другими площадками. Так проще решить, куда идти с проверкой.", image:clubConcept, href:'#architecture', action:'Архитектура'},
  {name:"Дома", title:"Разговор продолжается", opening:"В дороге вы надиктовали идею для квеста. Дома за компьютером хотите развернуть её в диалог. Как напомнить ассистенту, на чём вы остановились, и при этом оставить запись на телефоне?", detail:"Это один из сценариев, которые мы проектируем для Audit. Хотим дать владельцу выбор, чем поделиться между своими устройствами. В клубе личная беседа должна оставаться недоступной администратору зала.", image:editorialImage, href:'/desktop-downloads', action:'Скачать приложения'},
  {name:"В игре", title:"Кто помнит путника?", opening:"Вы просите комнату в незнакомом городе. Хозяйка ставит перед вами любимую кружку и спрашивает, удалось ли исправить ошибку. В вашей памяти этой встречи нет. В её памяти вы уже старые друзья.", detail:"В Ether and Chaos нас интересует ролевая игра на стыке тёмного фэнтези и научной фантастики. Прототип уже связывает события с распорядком жителей. В сюжетном эскизе можно примерить на себя роль странника.", image:waystation, href:'/game#journey', action:'Исследовать мир Ether and Chaos →'},
] as const;

function Storybook(){
  const t=useLocale();
  const [chapter,setChapter]=useState(0);
  const item=stories[chapter];
  return <section id="studio-stories" className="studio-section storybook" aria-labelledby="storybook-title">
    <h2 className="landing-kicker" id="storybook-title">{t("Три истории студии")}</h2>
    <div className="story-tabs" role="group" aria-labelledby="storybook-title">
      {stories.map((story,i)=><button type="button" key={story.name} aria-pressed={i===chapter}
        aria-controls="story-result" onClick={()=>setChapter(i)}>{t(story.name)}</button>)}
    </div>
    <div className="story-visual" aria-hidden="true">
      <img key={item.image} src={item.image} alt="" loading="lazy" decoding="async"/>
      <span>0{chapter+1} / 03</span>
    </div>
    <div id="story-result" aria-live="polite" aria-atomic="true">
      <div key={item.title}>
        <h3>{t(item.title)}</h3>
        <p>{t(item.opening)}</p><p>{t(item.detail)}</p>
        <a href={item.href}>{t(item.action)} {!item.action.endsWith('→')&&<ArrowUpRight size={17}/>}</a>
      </div>
    </div>
  </section>;
}

// Source for the author's public portfolio: https://github.com/ZeroFantom/ZeroFantom
const projects=[
  ['Topaz','CodeTheCatsHack/Topaz',"В CodeTheCats я руководил командой и писал обе части прототипа для обработки замеров мобильной связи. На клиенте использовал Blazor, на сервере — C# и EF Core. Работал с таблицами Excel и сборкой в Docker."],
  ['Amber','CodeTheCatsHack/Amber',"Участвовал в командном хакатоне по спутниковому мониторингу. В Amber мы работали с орбитальными данными и картами, а для передачи обновлений использовали ASP.NET Core и SignalR."],
  ['VkNet','vknet/vk/pull/1258',"В .NET-библиотеке для VK API согласовал параметры и перегрузки методов удаления сообщений. Теперь у синхронного и асинхронного вызова одинаковая логика. Авторы приняли правку в проект."],
  ['FileFinder-Lab','ZeroFantom/FileFinder-Lab',"Поиск файлов и дубликатов на C# — учебный проект. Ещё я экспериментировал с воспроизведением GIF в Avalonia в отдельном форке библиотеки."],
] as const;

function DeveloperJournal(){
  const t=useLocale();
  return <>
    <section id="experience" className="studio-section journal-intro" aria-labelledby="journal-title">
      <div>
        <p className="landing-kicker">01 / {t("Как я работаю")}</p>
        <h2 id="journal-title">{t("От рабочей станции к миру игры")}</h2>
        <p>{t("Работа с компьютерным парком началась с практического вопроса: как администратору узнать, что происходит на конкретном ПК? Я связал агент станции с локальным API площадки. Общий сервис собирал сведения по сети и мог обратиться к агенту напрямую при недоступности локального узла.")}</p>
        <p>{t("В MysticEgo я развиваю тот же подход к наблюдаемости. Для клуба важно понять, почему станция потеряла связь. Для игрового мира — восстановить, какое событие изменило состояние персонажа.")}</p>
        <a href={repository+'/blob/main/docs/architecture-examples.md'}>{t('Сценарии проверок')} <ArrowUpRight size={16}/></a>
      </div>
      <div className="journal-figure" aria-hidden="true">
        <img src={editorialImage} loading="lazy" alt=""/>
        <img src={etherLandscape} loading="lazy" alt=""/>
      </div>
    </section>
    <section className="studio-section journal-projects" aria-labelledby="portfolio-title">
      <div>
        <p className="landing-kicker">02 / {t("Практика / Разработка")}</p>
        <h2 id="portfolio-title">{t("Команда и открытый код")}</h2>
        <a href="https://github.com/CodeTheCatsHack">CodeTheCats <ArrowUpRight size={16}/></a>
      </div>
      <ol>
        {projects.map(([name,repo,story])=><li key={name}>
          <h3><a href={'https://github.com/'+repo}>{name} <ArrowUpRight size={21}/></a></h3>
          <p>{t(story)}</p>
          {name==='FileFinder-Lab'&&<a href="https://github.com/ZeroFantom/Avalonia.GIF">Avalonia.GIF <ArrowUpRight size={16}/></a>}
        </li>)}
      </ol>
    </section>
    <section className="studio-section journal-work" aria-labelledby="journal-work-title">
      <p className="landing-kicker">03 / DarkLie-Zero</p>
      <h2 id="journal-work-title">{t("Что я делаю в MysticEgo")}</h2>
      <p>{t("Для CloudDesk я связал выпуск на GitHub с установкой по SSH. Мне важно, чтобы по журналу можно было выяснить, на каком шаге остановилось обновление, и повторить его на чистой машине.")}</p>
      <p>{t("В Audit я работал с OpenRGB и Logitech G HUB, проверкой оборудования и командами MCP. Когда ассистент получает просьбу изменить подсветку, он должен понимать, о каком устройстве идёт речь и разрешено ли ему менять профиль.")}</p>
      <p>{t("В Ether and Chaos я хочу дать персонажам собственное расписание. Если торговец отправился в путь, игроку придётся выяснить, где его искать. Для этого серверу нужно помнить, когда и почему торговец покинул город.")}</p>
      <div className="studio-actions">
        <a href="https://github.com/DarkLie-Zero">DarkLie-Zero <ArrowUpRight size={17}/></a>
        <a href="/studio#studio-stories">{t("Подробнее о проектах студии")} <ArrowUpRight size={16}/></a>
      </div>
    </section>
  </>;
}

export function StudioPage({scope=''}:{scope?:string}={}) {
  const t=useLocale();
  return <div className="studio-site studio-landing" data-landing="studio">
    <PublicNavigation page="studio" scope={scope}/>
    <main className="studio-content">
      <section className="studio-hero studio-hero-cover landing-hero" aria-labelledby="studio-title">
        <span className="appearance-art-outgoing" aria-hidden="true" hidden/>
        <div className="landing-hero-copy">
          <p className="landing-kicker">{t("Независимая студия")}</p>
          <h1 id="studio-title" lang="en">MysticEgo</h1>
          <p>{t("Проектируем сети компьютерных клубов, создаём личного ассистента с голосом и аватаром и строим мир, который помнит решения игроков.")}</p>
          <div className="studio-actions">
            <a className="studio-button primary" href="#projects">{t("Исследовать проекты")} <ArrowDownRight size={17} aria-hidden="true"/></a>
            <a className="studio-button" href="/game">{t("Ether and Chaos")} <ArrowUpRight size={16} aria-hidden="true"/></a>

          </div>

        </div>
        <NightSky/>
      </section>

      <nav className="studio-section landing-section-nav" aria-label={t("На этой странице")}>
        <a className="studio-button" href="#join">{t("Присоединиться к проекту")}</a>
        <a className="studio-button" href="#spaces">{t("Пространства")}</a>
        <a className="studio-button" href="#architecture">{t("Архитектура")}</a>
        <a className="studio-button" href="#partners">{t("Предложить партнёрство")}</a>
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
            <ProjectArt kind="cloud"/>
            <div className="landing-project-copy">
              <span className="landing-kicker">{t("02 / Инструменты разработки")}</span>
              <Monitor size={24} aria-hidden="true"/>
              <h3>MysticEgo CloudDesk</h3>
              <p>{t("Настольный центр развёртывания, обновления и диагностики серверов. Связывает локальные инструменты с удалённой инфраструктурой и GitHub Releases.")}</p>
              <a href={repository+'/releases'}>{t("Релизы")} <ArrowUpRight size={16} aria-hidden="true"/></a>
            </div>
          </article>
          <article className="studio-card landing-project">
            <ProjectArt kind="companion"/>
            <div className="landing-project-copy">
              <span className="landing-kicker">{t("03 / ИИ · Экспериментальная разработка")}</span>
              <Bot size={24} aria-hidden="true"/>
              <h3>MysticEgo Assistant</h3>
              <p>{t("Персональный ассистент с VRM-аватаром, голосом, эмоциями, анимациями и локальными моделями. Цель — «вторые руки»: помощь в браузере и приложениях без перехвата физического ввода.")}</p>

              <p className="studio-note">{t("Windows и KDE Plasma X11 — приоритетные среды. Прототип требует испытаний; не все функции входят в опубликованные релизы.")}</p>
              <a href={repository+'/pull/72'}>{t("Экспериментальная разработка")} <ArrowUpRight size={16} aria-hidden="true"/></a>
            </div>
          </article>
          <article className="studio-card landing-project">
            <img className="landing-project-image" src={etherLandscape} alt="" loading="lazy" decoding="async"/>
            <div className="landing-project-copy">
            <span className="landing-kicker">{t("04 / Игровой замысел")}</span>
            <Compass size={24} aria-hidden="true"/>
            <h3>Ether And Chaos</h3>
            <p>{t("Концепция живого мира, где игроки и самостоятельные персонажи участвуют в общих событиях. Решения порождают локальные истории, а открытия развивают цивилизации в рамках законов мира.")}</p>
            <p>{t("Одна из идей — непрерывная история мира с возможностью его перерождения после гибели.")}</p>
            <a href="/game">{t("Исследовать мир Ether and Chaos →")}</a>

            </div>
          </article>
        </div>
      </section>

      <Storybook/>

      <StudioSpaces/>

      <section id="architecture" className="studio-section landing-band studio-architecture" aria-labelledby="studio-workflow">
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

      <section className="studio-section editorial-split"><h2>{t("Как студия проверяет свои идеи")}</h2><p>{t("Сначала воспроизводим задачу на одном ПК. Затем подключаем второй узел и проверяем, что произойдёт при потере связи. Так команда собирает материал для инструкции, которую можно повторить на другой площадке.")}</p><a href="/finance">{t("Бюджет и критерии пилота →")}</a></section>

      <section id="join" className="studio-section" aria-labelledby="studio-recruitment">
        <h2 id="studio-recruitment">{t("Присоединиться к разработке")}</h2>
        <p>{t("Ищем участников для задач проекта и раннего прототипирования.")}</p>
        <div className="studio-grid studio-roles">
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
            <a href={item.title === 'Инвестиции' ? '/finance#partners' : discussion(t(item.title) + ' · MysticEgo')}>{t("Начать обсуждение")} <ArrowUpRight size={15} aria-hidden="true"/></a>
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
          <h1 id="developer-title"><span>{t("Дмитрий")}</span> <span>{t("Колыхалов")}</span></h1>
          <p className="developer-meta">{t("C# / .NET · Серверные и настольные приложения")}</p>
          <p>{t("Я основал DarkLie-Zero. В студии занимаюсь MysticEgo, от серверных API до приложений для Windows и Linux. В команде CodeTheCats работал над прототипами для хакатонов.")}</p>
          <div className="studio-actions">
            <a className="studio-button primary" href="https://github.com/ZeroFantom"><Github size={18} aria-hidden="true"/>{t("Профиль GitHub")}</a>
            <a className="studio-button" href={repository}>{t("Код MysticEgo")} <ArrowUpRight size={17} aria-hidden="true"/></a>
          </div>
          <a className="landing-scroll" href="#experience">{t("Смотреть проекты")} <ArrowDownRight size={19} aria-hidden="true"/></a>
        </div>
        <NightSky/>
        <span className="landing-index" aria-hidden="true">Zero / Developer</span>
      </section>
      <nav className="studio-section landing-section-nav" aria-label={t("На этой странице")}>
        <a className="studio-button" href="#experience">{t("Проекты и опыт")}</a>
        <a className="studio-button" href="#developer-contact">{t("Контакты и стек")}</a>
        <a className="studio-button" href="https://github.com/ZeroFantom" rel="noreferrer">GitHub</a>
      </nav>
      <DeveloperJournal/>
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
    </main>
    <PublicFooter/>
  </div>;
}
