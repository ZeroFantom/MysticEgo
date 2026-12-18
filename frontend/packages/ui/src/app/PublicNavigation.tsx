import {useEffect, useRef, useState} from 'react';
import {ArrowUpRight, Download, Menu, X} from 'lucide-react';
import {useLocale} from './presentation';
import {ThemeToggle} from '../pages/Settings';
import './public-navigation.css';

const pages = [
  ['/studio', 'Студия'],
  ['/game', 'Игра'],
  ['/finance', 'Финансы'],
  ['/developer', 'Разработчик'],
  ['/desktop-downloads', 'Приложения'],
  ['/license', 'Лицензия'],
] as const;

export function MysticMark(){
  return <svg className="mystic-mark" width="32" height="32" viewBox="0 0 40 40" fill="none" aria-hidden="true">
    <path d="M20 0C22 14 26 18 40 20C26 22 22 26 20 40C18 26 14 22 0 20C14 18 18 14 20 0Z" fill="currentColor"/>
    <path d="M20 12 23 20 20 28 17 20Z" fill="var(--mystic-bg)"/>
    <path d="m6 6 8 4M6 6l4 8M34 34l-8-4m8 4-4-8M6 34l8-4m-8 4 4-8M34 6l-8 4m8-4-4 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
  </svg>;
}

export function PublicNavigation({current, scope = ''}:{current:string;scope?:string}) {
  const t = useLocale();
  const [expanded,setExpanded] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const header = useRef<HTMLElement>(null);
  useEffect(()=>{
    if(!expanded)return;
    const dismiss=(e:Event)=>{if(!header.current?.contains(e.target as Node)) setExpanded(false)};
    document.addEventListener('pointerdown',dismiss);
    document.addEventListener('focusin',dismiss);
    return ()=>{document.removeEventListener('pointerdown',dismiss);document.removeEventListener('focusin',dismiss)};
  },[expanded]);
  return <header className="mystic-public-navigation" ref={header} onKeyDown={event=>{
    if(expanded && event.key==='Escape'){setExpanded(false);trigger.current?.focus()}
  }}>
    <a className="public-brand" href="/studio"><MysticMark/>MysticEgo</a>
    <button ref={trigger} type="button" className="public-nav-toggle" aria-label={t('Разделы сайта')} aria-expanded={expanded} aria-controls="public-site-links" onClick={()=>setExpanded(!expanded)}>
      {expanded?<X size={21}/>:<Menu size={21}/>}
    </button>
    <nav id="public-site-links" data-expanded={expanded} aria-label={t('Страницы MysticEgo')} onClick={e=>{if((e.target as Element).closest('a'))setExpanded(false)}}>
      {pages.map(([href,label]) => <a key={href} href={href} aria-current={current===href?'page':undefined}
        aria-label={href==='/desktop-downloads'?t('Скачать приложения'):href==='/finance'?t('Финансы и партнёрство'):undefined}>
        {href==='/desktop-downloads'&&<Download size={15} aria-hidden="true"/>}{t(label)}</a>)}
      <a className="public-login" href="/" aria-label={t('Вход в панель')}>{t('Вход')} <ArrowUpRight size={16} aria-hidden="true"/></a>
    </nav>
    <div className="public-preferences" onClick={()=>setExpanded(false)}><ThemeToggle scope={scope}/></div>
  </header>;
}
