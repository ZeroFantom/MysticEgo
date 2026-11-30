import {useRef, useState} from 'react';
import {ArrowUpRight, Box} from 'lucide-react';
import {useLocale} from './presentation';
import {ThemeToggle} from '../pages/Settings';
import './public-navigation.css';

const pages = [
  ['/studio', 'Студия'],
  ['/game', 'Игра'],
  ['/finance', 'Финансы'],
  ['/investors', 'Инвесторам'],
  ['/developer', 'Разработчик'],
  ['/desktop-downloads', 'Скачать приложения'],
  ['/license', 'Лицензия'],
] as const;

export function PublicNavigation({current, scope = ''}:{current:string;scope?:string}) {
  const t = useLocale();
  const [expanded,setExpanded] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return <header className="mystic-public-navigation">
    <a className="public-brand" href="/studio"><Box size={22} aria-hidden="true"/>MysticEgo</a>
    <button ref={trigger} type="button" className="public-nav-toggle" aria-expanded={expanded} aria-controls="public-site-links" onClick={()=>setExpanded(!expanded)}>{t('Разделы сайта')} {expanded?'−':'+'}</button>
    <nav id="public-site-links" data-expanded={expanded} onKeyDown={event=>{
      if(expanded && event.key==='Escape'){setExpanded(false);trigger.current?.focus()}
    }} aria-label={t('Страницы MysticEgo')}>
      {pages.map(([href,label]) => <a key={href} href={href} aria-current={current===href?'page':undefined}>{t(label)}</a>)}
      <a href="/">{t('Вход в панель')} <ArrowUpRight size={15} aria-hidden="true"/></a>
    </nav>
    <div className="public-preferences"><ThemeToggle scope={scope}/></div>
  </header>;
}
