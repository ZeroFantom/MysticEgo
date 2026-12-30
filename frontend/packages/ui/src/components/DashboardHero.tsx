import {useLocale} from '../app/presentation';
import type {ReactNode} from 'react';
import {Activity} from 'lucide-react';
import './dashboard.css';

export function DashboardHero({title,description,eyebrow,action,status}:{title:string;description:string;eyebrow:string;action?:ReactNode;status?:ReactNode}){
 const t=useLocale();
 return <section className="dashboard-hero">
   <div className="dashboard-horizon" aria-hidden="true">
     <div className="dashboard-landscape"/>
     <svg className="dashboard-constellation" viewBox="0 0 448 160" fill="none" focusable="false">
       <path d="M5 129Q183 -5 389 46 M16 117Q198 -8 427 65" stroke="currentColor" opacity=".34" strokeWidth=".7"/>
       <path className="light-route" d="M5 129Q183 -5 389 46" pathLength="300" stroke="currentColor" strokeDasharray="0 300" strokeLinecap="round" strokeWidth="1.6"/>
       <g fill="currentColor" className="sky-lights">
         <path d="M94 69 Q95 78 103 79 Q95 80 94 89 Q93 80 85 79 Q93 78 94 69 M343 32l1.5 5.5L350 39l-5.5 1.5L343 46l-1.5-5.5L336 39l5.5-1.5Z"/>
         <circle cx="23" cy="116" r="1.5"/><circle cx="143" cy="59" r="2"/><circle cx="196" cy="28" r="1.2"/>
         <circle cx="421" cy="62" r="1.5"/><circle cx="409" cy="89" r="1.4"/>
       </g>
     </svg>
   </div>
   <div className="dashboard-hero-copy"><span className="dashboard-eyebrow"><Activity size={15} aria-hidden="true"/>{eyebrow.split(' · ').map(tPart=>t(tPart)).join(' · ')}</span>
   <h1>{t(title)}</h1><p>{t(description)}</p>
   {status&&<div className="dashboard-hero-status">{status}</div>}
   {action&&<div className="dashboard-hero-actions">{action}</div>}
   </div>
 </section>;
}
