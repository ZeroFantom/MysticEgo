import {Link} from 'react-router-dom';
import {UserRound,UsersRound,Boxes,Bot,ShieldCheck,Building2,Radio,Clapperboard,Globe,HardDrive} from 'lucide-react';
import {useLocale} from '../app/presentation';
import {useApp} from '../app/context';
import {Panel,ErrorBanner} from '../components/primitives';
import {DashboardHero} from '../components/DashboardHero';

export function AuditHome(){
 const t=useLocale();
 const {personal,profileError,reloadProfile,portal}=useApp();
 return <>
  <DashboardHero title="MysticEgo · Audit" eyebrow="AUDIT · ETHER AND CHAOS" description="Личное пространство игрока, зрителя и автора контента." action={<Link className="btn secondary" to="/profile">Мой профиль</Link>}/>
  <ErrorBanner text={profileError}/>
  <Panel title="Ваш персонаж" aside={<Link className="btn secondary" to="/profile">Мой профиль</Link>}>
   {personal?<div className="infra-status-grid">
    <article className="infra-status-card"><small>Имя</small><h3>{personal.profile.displayName||personal.game.nickname}</h3></article>
    <article className="infra-status-card"><small>Ранг</small><h3>{personal.game.rank}</h3></article>
    <article className="infra-status-card"><small>Уровень</small><h3>{personal.game.level}</h3></article>
   </div>:<><p>{profileError?'Профиль временно недоступен.':'Загружаем ваш профиль…'}</p>{profileError&&<button type="button" className="btn secondary" onClick={reloadProfile}>Повторить загрузку</button>}</>}
   <p className="footnote">Данные текущего авторизованного аккаунта. Межстудийный вход и перенос игрового состояния ещё не активированы.</p>
  </Panel>
  <Panel title="Играть и общаться">
   <div className="two-col">
    <article className="panel stack"><h3><Globe size={18}/> Ether and Chaos</h3><p>Откройте игровой профиль, характеристики, задания и доступную историю персонажа.</p><Link className="btn secondary" to="/profile">Открыть игровой профиль</Link></article>
    <article className="panel stack"><h3><UsersRound size={18}/> Коллектив</h3><p>Социальные связи, общение и сообщество.</p><Link className="btn secondary" to="/collective">Открыть коллектив</Link></article>
    <article className="panel stack"><h3><Bot size={18}/> Ассистент</h3><p>Личный диалог и взаимодействие с ассистентом.</p><Link className="btn secondary" to="/assistant">Открыть ассистента</Link></article>
    <article className="panel stack"><h3><Boxes size={18}/> Студия аватаров</h3><p>Создание, импорт и настройка персонажа и движений.</p><Link className="btn secondary" to="/avatars">Открыть VRM Studio</Link></article>
   </div>
  </Panel>
  <Panel title="Трансляции и студии">
   <div className="two-col">
    <article className="panel stack"><h3><Radio size={18}/> Смотреть трансляции</h3><p>Каталог добровольных объявлений Twitch и YouTube текущей Orchestra. Статус эфира пока не подтверждается площадками.</p><Link className="btn secondary" to="/streams">Открыть трансляции</Link></article>
    <article className="panel stack"><h3><Clapperboard size={18}/> Вести трансляцию</h3><p>Опубликуйте объявление эфира. Автоматический запуск вещания ещё в разработке.</p><Link className="btn secondary" to="/streams">Объявить эфир</Link><Link className="btn secondary" to="/avatars">Подготовить аватар</Link></article>
    <article className="panel stack"><h3><Radio size={18}/> {t('Кабинет автора')}</h3><p>Личные цели поддержки, заказы и ссылки OBS. Доступность проверяется сервером.</p><Link className="btn secondary" to="/creator-hub">Открыть кабинет автора</Link></article>
    <article className="panel stack"><h3><Building2 size={18}/> Организации</h3><p>Текущие подключения и заявки. Это не каталог независимых студий федерации.</p><Link className="btn secondary" to="/organizations">Открыть организации</Link></article>
    <article className="panel stack"><h3><ShieldCheck size={18}/> Единый аккаунт</h3><p>Цель: один аккаунт для всех официальных студий. Пока действует авторизация текущего сервера; новая федеративная сессия не выдаётся.</p><Link className="btn secondary" to="/account-security">Безопасность аккаунта</Link></article>
   </div>
  </Panel>
  {!portal&&<Panel title="Локальный компьютер"><p>Инструменты устройства доступны отдельно от игрового аккаунта.</p><Link className="btn secondary" to="/system"><HardDrive size={17}/> Мой компьютер</Link></Panel>}
  <Link className="btn secondary" to="/profile"><UserRound size={17}/> Профиль и развитие</Link>
 </>;
}
