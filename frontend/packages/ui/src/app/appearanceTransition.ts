import type {Style} from './appearancePreferences';

const artwork=import.meta.glob<string>('./appearance-art/*.webp',{eager:true,query:'?url',import:'default'});
let requested=0;
let running:ViewTransition|undefined;

function themeOf(style:Style){
  return style.theme==='system'?(matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'):style.theme;
}

export function finishAppearanceTransition(){running?.skipTransition();}

export function applyAppearanceTransition(style:Style,apply:()=>void,animate:boolean){
  const generation=++requested;
  const root=document.documentElement;
  const theme=themeOf(style);
  const newArtwork=root.dataset.theme!==theme || root.dataset.interface!==style.interfaceStyle;
  const newPalette=newArtwork||root.dataset.palette!==style.palette;
  running?.skipTransition();
  if(!animate||style.uiMotion==='off'||matchMedia('(prefers-reduced-motion: reduce)').matches||
    !document.startViewTransition||document.querySelector("dialog:modal")||!newPalette){
    apply();
    return;
  }

  const prefix='./appearance-art/'+style.interfaceStyle+'-'+theme;
  const parts=['hero','entry','header','sidebar','overview','profile'];
  const decoded=newArtwork?parts.map(part=>{
    const url=artwork[prefix+'-'+part+'.webp']??artwork['./appearance-art/light-profile.webp'];
    const img=new Image();
    img.src=url;
    return img.decode();
  }):[];

  void Promise.race([
    Promise.allSettled(decoded),
    new Promise(resolve=>window.setTimeout(resolve,900))
  ]).then(()=>{
    if(generation!==requested)return;
    if(document.querySelector('dialog:modal')){
      apply();
      return;
    }
    const transition=document.startViewTransition(()=>{
      if(generation===requested)apply();
    });
    running=transition;
    void transition.finished.catch(()=>{}).finally(()=>{if(running===transition)running=undefined;});
  });
}
