import {useId, useLayoutEffect, useRef, useState, type KeyboardEvent} from 'react';
import {Aperture, ChevronDown, Layers, Phone, ScanLine, type LucideIcon} from 'lucide-react';
import {Link} from 'react-router-dom';
import {useLocale} from './presentation';
import './navigation-groups.css';

type Destination={to:string;label:string;icon:LucideIcon};
export type Section={name:string;items:Destination[]};

// Personal destinations with distinct symbols in the expanded rail.
const railIcons:Partial<Record<string,LucideIcon>>={
  '/dimensions':Layers, '/nearby':ScanLine, '/calls':Phone, '/creator-hub':Aperture,
};

function matches(to:string,path:string){
  return to===path || (to!=='/' && path.startsWith(to+'/'))
    || (to==='/infrastructure/graphs/macro' && path==='/infrastructure/graphs/micro');
}

/** One accordion with real links. Hidden groups remain available to interface control. */
export function NavigationGroups({sections,pathname,onSelect}:{
  sections:Section[];pathname:string;onSelect:()=>void;
}){
  const t=useLocale();
  const id=useId();
  const nav=useRef<HTMLElement>(null);
  const current=sections.find(group=>group.items.some(item=>matches(item.to,pathname)))?.name;
  const [expanded,setExpanded]=useState<string|null>(current??null);
  const previous=useRef<{group:string;top:number;path:string}|undefined>(undefined);

  useLayoutEffect(()=>setExpanded(current??null),[pathname,current]);
  useLayoutEffect(()=>{
    const marker=nav.current?.querySelector<HTMLElement>('[aria-current=page] .workspace-pointer');
    if(!marker||!current||expanded!==current) {
      previous.current=undefined;
      return;
    }
    const last=previous.current;
    const top=marker.getBoundingClientRect().top+(nav.current?.closest('aside')?.scrollTop??0);
    previous.current={group:current,top,path:pathname};
    if(!last||last.group!==current||last.path===pathname||Math.abs(last.top-top)<2||
        document.documentElement.dataset.uiMotion!=='normal'||matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const glide=marker.animate([{transform:'translateY('+(last.top-top)+'px)'},{transform:'translateY(0)'}],
      {duration:230,easing:'cubic-bezier(.22,.74,.2,1)'});
    return ()=>glide.cancel();
  },[expanded,current,pathname]);

  function moveBetweenGroups(e:KeyboardEvent<HTMLButtonElement>,i:number){
    if(e.altKey||e.ctrlKey||e.metaKey||e.shiftKey) return;
    const count=sections.length;
    const next=e.key==='Home'?0:e.key==='End'?count-1:e.key==='ArrowDown'?(i+1)%count:
      e.key==='ArrowUp'?(i+count-1)%count:-1;
    if(next<0) return;
    e.preventDefault();
    nav.current?.querySelectorAll<HTMLButtonElement>('[data-interface-group]')[next]?.focus();
  }

  return <nav ref={nav} data-interface-nav className="workspace-groups" aria-label={t('Главная навигация')}>
    {sections.map((section,index)=>{
      const open=expanded===section.name;
      const panel=id+'-'+index;
      return <div className="nav-section workspace-group" key={section.name} data-current={current===section.name}>
        <button type="button" className="workspace-group-trigger" data-interface-group
          aria-expanded={open} aria-controls={panel} onKeyDown={event=>moveBetweenGroups(event,index)}
          onClick={()=>setExpanded(value=>value===section.name?null:section.name)}>
          <span>{t(section.name)}</span><ChevronDown size={16} aria-hidden="true"/>
        </button>
        <div id={panel} className="workspace-group-body" data-open={open} hidden={!open} inert={!open}>
          {section.items.map(item=>{
            const active=matches(item.to,pathname);
            const label=t(item.label);
            const Icon=railIcons[item.to]??item.icon;
            return <Link key={item.to} to={item.to} data-interface-path={item.to} onClick={onSelect}
              className={'nav-link'+(active?' active':'')} aria-current={active?'page':undefined}
              aria-label={label} title={label}>
              <Icon size={18} strokeWidth={1.75} aria-hidden="true"/>
              <span>{label}</span>
              {active&&<i aria-hidden="true" className="workspace-pointer"/>}
            </Link>;
          })}
        </div>
      </div>;
    })}
  </nav>;
}
