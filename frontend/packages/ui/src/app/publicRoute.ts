import {useEffect, useLayoutEffect, useState} from 'react';
import {flushSync} from 'react-dom';
import {usePresentation,t} from './presentation';
import pages from './publicPages.json';

const clean=(path:string)=>path.replace(/\/+$/,'');
const isPage=(path:string)=>path.startsWith('/')&&Object.hasOwn(pages,path.slice(1));

// The site shares an origin with authenticated panels. Only intercept links
// between these known editorial pages. Sign-in, downloads and OAuth stay native.
export function usePublicRoute(orchestra:boolean,initialPath:string) {
  const {value:{language}}=usePresentation();
  const [path,setPath]=useState(initialPath);
  const editorial=orchestra&&isPage(initialPath);
  useLayoutEffect(()=>{
    if(!editorial)return;
    const metadata=pages[path.slice(1) as keyof typeof pages];
    const canonical=path==='/investors'?'/finance':path;
    const url=new URL(canonical,location.origin).href;
    document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.setAttribute('href',url);
    for(const element of document.querySelectorAll<HTMLMetaElement>('meta[property="og:url"]'))element.content=url;
    for(const element of document.querySelectorAll<HTMLMetaElement>('meta[property="og:title"],meta[name="twitter:title"]'))element.content=t(metadata.title,language);
    for(const element of document.querySelectorAll<HTMLMetaElement>('meta[property="og:description"],meta[name="description"],meta[name="twitter:description"]'))element.content=t(metadata.description,language);
    for(const element of document.querySelectorAll<HTMLMetaElement>('meta[property="og:image"],meta[name="twitter:image"]'))
      element.content=new URL(path==='/desktop-downloads'?'/og/agent.png':'/og/orchestra.png',location.origin).href;
  },[editorial,path,language]);
  useEffect(()=>{
    if(!editorial)return;
    let generation=0;
    const pop=()=>{
      ++generation;
      const next=clean(location.pathname);
      if(isPage(next))flushSync(()=>setPath(next));
    };
    const click=(event:MouseEvent)=>{
      if(event.defaultPrevented||event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
      const anchor=event.target instanceof Element?event.target.closest('a[href]'):null;
      if(!(anchor instanceof HTMLAnchorElement)||anchor.hasAttribute('download')||anchor.target&&anchor.target!=='_self')return;
      const url=new URL(anchor.href);
      const next=clean(url.pathname);
      if(url.origin!==location.origin||url.search||!isPage(next)||next===clean(location.pathname))return;
      event.preventDefault();
      const seq=++generation;
      const update=()=>{
        if(seq!==generation)return;
        history.pushState(null,'',url);
        flushSync(()=>setPath(next));
        const heading=document.querySelector<HTMLElement>('#root main h1');
        if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true})}
        const section=url.hash&&document.getElementById(url.hash.slice(1));
        if(section)section.scrollIntoView({behavior:'instant'});
        else window.scrollTo({top:0,left:0,behavior:'instant'});
      };
      if(document.startViewTransition && document.documentElement.dataset.uiMotion!=='off' &&
         !matchMedia('(prefers-reduced-motion: reduce)').matches){
        document.startViewTransition(update);
      }else update();
    };
    document.addEventListener('click',click);
    window.addEventListener('popstate',pop);
    return ()=>{++generation;document.removeEventListener('click',click);window.removeEventListener('popstate',pop)};
  },[editorial]);
  return editorial?path:initialPath;
}
