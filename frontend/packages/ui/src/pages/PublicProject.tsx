import {useEffect} from 'react';
import {PublicNavigation} from '../app/PublicNavigation';
import {CreatorFundingKit} from './CreatorFundingKit';
import {StudioEconomics} from './StudioEconomics';
import {EtherArtGallery} from './EtherArtGallery';
import waystation from './media/ether-waystation.webp';
import landscape from './media/ether-causeway.webp';
import './public-project.css';

const source = 'https://github.com/ZeroFantom/MysticEgo';
const contact = 'mailto:zero.dark.lie@gmail.com';
const titles = {game:'Ether and Chaos', finance:'Финансирование MysticEgo', investors:'Инвесторам и партнёрам'};

function Game() {
  return <>
    <header className="world-cover">
      <img src={landscape} alt="Путник с фонарём смотрит с разрушенной дороги на город между парящими островами"/>
      <div><p>Игровой мир MysticEgo</p><h1>Ether and Chaos</h1>
        <p>Мир помнит, что здесь произошло. У жителей есть свои дела, а след путешественника может пережить его возвращение домой.</p>
        <a className="studio-button" href="#journey">Как устроено путешествие ↓</a></div>
    </header>
    <p className="art-caption">Художественный концепт мира, созданный для этой презентации.</p>
    <section id="journey" className="studio-section"><h2>Один вечер путешественника</h2>
      <p>Представьте, что вы ищете жителя, у которого взяли поручение. Чтобы встретиться, нужно оказаться в подходящем месте в нужное время. Важны и ваш выбор, и расписание самого жителя.</p>
      <p>В прототипе сервер хранит состояние мира, проверяет условия задания и ведёт летопись. Проверить этот цикл можно через «Путешествие души» в Audit на экземпляре с настроенным миром.</p>
      <a href={source+'/blob/main/docs/spiritual-connection.md'}>Правила и возможности прототипа ↗</a>
      <figure className="waystation"><img src={waystation} loading="lazy" width={1080} height={720} alt="Путник передаёт сияющий осколок хозяйке постоялого двора. Рядом с фонарём дремлет кот."/><figcaption>Встреча у Башни Маны. Концепт возможного задания, созданный для презентации.</figcaption></figure></section>
    <section className="studio-section"><h2>По ту сторону Океана Хаоса</h2>
      <p>В ранней географии есть Верхний, Средний и Нижний миры. Пять континентов Среднего мира разделяет Океан Хаоса. Башни Маны связывают далёкие земли и дают путешествию узнаваемые ориентиры.</p>
      <p>Ярусы развития, судьба души после гибели и возможность перерождения всего мира остаются вопросами игрового дизайна. Сохранится ли память о прежней жизни? Это один из вопросов для будущего прототипа.</p></section>
    <EtherArtGallery/>
  </>;
}

function Finance() {
  return <>
    <header className="project-heading"><p>MysticEgo / Развитие проекта</p><h1>На что нужны средства</h1>
      <p>Ближайшая цель — провести воспроизводимый пилот. Для него нужны время разработчика, работающий стенд и участники, готовые повторить сценарий на своём оборудовании.</p></header>
    <section className="studio-section"><h2>Что оплачивает пилот</h2>
      <dl className="funding-lines"><dt>Инфраструктура</dt><dd>Аренда узлов и трафик для испытания связи между площадками. Результат — журнал развёртывания, восстановления и очистки стенда.</dd>
      <dt>Устройства и связь</dt><dd>Испытания на телефоне и ПК. Результат — отчёт о передаче экрана, потере сети и повторном входе в комнату.</dd>
      <dt>Игровой прототип</dt><dd>Работа над одним завершённым заданием. Результат — демонстрация, в которой два игрока видят согласованное состояние после перезапуска мира.</dd></dl></section>
    <StudioEconomics/>
    <CreatorFundingKit/>
    <section className="studio-section"><h2>Как поддержать разработку</h2>
      <p>Можно предложить площадку, оборудование или заказать работу с заранее согласованным результатом. Опишите задачу и ожидаемый результат. Автор согласует объём, срок и стоимость в личной переписке.</p>
      <p>Онлайн-оплата на сайте пока закрыта. Для оплаченной работы автор оформляет чек по применимым правилам НПД. Условия участия инвестора обсуждаются отдельно.</p>
      <p>Для самозанятого без ИП первый сценарий — оплата согласованной работы по реквизитам и чек. Эквайринг Т-Бизнеса доступен при регистрации ИП и подключении расчётного счёта. После сверки поступлений можно распределять бюджет по этапам и готовить платежи поставщикам на подтверждение владельцу.</p>
      <a href={source+'/blob/main/docs/project-funding.md'}>Порядок расчётов и схема интеграции →</a>
      <div className="studio-actions"><a className="studio-button primary" href={contact+'?subject=MysticEgo — запрос на пилот'}>Обсудить пилот</a><a className="studio-button" href="/investors">Материалы для инвестора</a></div></section>
  </>;
}

function Investors() {
  return <>
    <header className="project-heading"><p>MysticEgo / Партнёрство</p><h1>Инвесторам и партнёрам</h1>
      <p>Первый предмет проверки — может ли небольшая команда обслуживать несколько компьютерных площадок из одного центра и восстанавливать работу после сбоя.</p></header>
    <section className="studio-section"><h2>Что можно проверить сегодня</h2>
      <p>В репозитории доступны исходники серверных узлов, настольные клиенты, Android Preview и сценарии испытаний. Партнёр может изучить путь команды от панели до станции и сверить результат с журналом.</p>
      <p>Преимущество для пилота — повторное использование одного контура идентификации, диагностики и обновлений. Насколько это сокращает время администратора, покажут замеры на площадке.</p>
      <div className="studio-actions"><a href={source+'/releases'}>Сборки для проверки ↗</a><a href={source+'/actions'}>Протоколы CI ↗</a></div></section>
    <section className="studio-section"><h2>Этапы финансирования</h2>
      <ol><li><strong>Пилот на одной площадке.</strong> Зафиксировать исходное время установки и восстановления. Повторить операции с CloudDesk и сравнить журналы.</li>
      <li><strong>Вторая площадка.</strong> Проверить изоляцию доступа, откат обновления и расходы на обслуживание обеих точек.</li>
      <li><strong>Игровая вертикаль.</strong> После согласования отдельной сметы показать совместное задание, сохранение последствий и повторный вход двух игроков.</li></ol></section>
    <section className="studio-section"><h2>Что обсудить до вложения</h2>
      <p>Основные риски — зависимость от одного разработчика, стоимость медиатрафика и трудоёмкость интеграции с оборудованием. Для каждого этапа нужны ответственный, предел бюджета и критерий остановки.</p>
      <p>Фактические продажи, оценка компании и доходность здесь не опубликованы. Предмет финансирования, лицензия на коммерческое использование и права на результат согласуются индивидуально.</p>
      <div className="studio-actions"><a className="studio-button primary" href={contact+'?subject=MysticEgo — партнёрское предложение'}>Связаться с разработчиком</a><a href="/finance#model">Проверить экономику пилота</a></div></section>
  </>;
}

export function PublicProject({page,scope}:{page:keyof typeof titles;scope:string}) {
  useEffect(()=>{const old=document.title;document.title=titles[page];return ()=>{document.title=old}},[page]);
  return <div className="studio-site studio-landing project-site"><PublicNavigation current={'/'+page} scope={scope}/>
    <main lang="ru" className="studio-content">{page==='game'?<Game/>:page==='finance'?<Finance/>:<Investors/>}</main>
    <footer className="studio-footer"><a href="/studio">Студия MysticEgo</a><a href="/developer">Об авторе</a><a href="/license">Лицензия</a></footer></div>;
}
