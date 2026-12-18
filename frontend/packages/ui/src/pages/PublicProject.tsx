import {useEffect} from 'react';
import {PublicNavigation} from '../app/PublicNavigation';
import {useLocale} from '../app/presentation';
import {EtherJourney} from './EtherJourney';
import {ProjectFunding} from './ProjectFunding';
import './studio.css';

export function PublicProject({page,scope}:{page:'game'|'finance'|'investors';scope:string}) {
  const t=useLocale();
  const game=page==='game';
  const title=game?'Ether and Chaos':t('Финансы и партнёрство');
  useEffect(()=>{const old=document.title;document.title=title;return ()=>{document.title=old}},[title]);
  return <div className="studio-site studio-landing project-site" data-landing={game?'game':'finance'}>
    <PublicNavigation current={game?'/game':'/finance'} scope={scope}/>
    <main lang="ru" className="studio-content">{game?<EtherJourney/>:<ProjectFunding/>}</main>
    <footer className="studio-footer"><a href="/studio">{t('Студия MysticEgo')}</a><a href="/developer">{t('Разработчик')}</a><a href="/license">{t('Лицензия')}</a></footer>
  </div>;
}
