import {ArrowUpRight,Boxes,ShieldCheck} from 'lucide-react';
import {useLocale} from '../app/presentation';
import {ThemeToggle} from './Settings';
import type {NodeMode} from '@mysticego/sdk';
const roles:Record<NodeMode,{title:string;description:string}>={
  orchestra:{title:'Orchestra',description:'Центр разработки и управления экосистемой.'},
  global:{title:'Global',description:'Управление организацией и сетью площадок.'},
  local:{title:'Local',description:'Управление площадкой и рабочими станциями.'},
  agent:{title:'Agent',description:'Рабочая станция и инструменты диагностики.'},
  audit:{title:'Audit',description:'Личное пространство и профиль MysticEgo.'}
};
export function SharePage({mode,portal,scope}:{mode:NodeMode;portal:boolean;scope:string}){
  const t=useLocale();
  const role=roles[mode];
  return <main className="mystic-share" data-share-role={mode}>
    <section className="mystic-share-card"><ThemeToggle scope={scope}/>
      <p className="mystic-share-brand"><Boxes size={23} aria-hidden="true"/> MysticEgo</p>
      <span className="mystic-share-kicker">{t('Сеть управления')}</span>
      <h1>{role.title}</h1>
      <p>{t(role.description)}</p>
      <a className="btn mystic-share-open" href={portal?'/audit-portal/':'/'}>{t('Открыть панель')} <ArrowUpRight size={18} aria-hidden="true"/></a>
      <small><ShieldCheck size={15} aria-hidden="true"/> {t('Доступ к рабочим данным только после входа.')}</small>
    </section>
  </main>;
}
