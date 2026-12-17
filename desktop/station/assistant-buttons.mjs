// Only use original station navigation buttons. No selectors, coordinates or
// OS input supplied by the user or companion can be turned into a click.
const targets=new Set(['journal','tools','appearance','overview']);
export const contactMs=740;
const nextFrame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
const changed=()=>({message:'interrupted'});

function geometry(button){
  const box=button.getBoundingClientRect();
  const x=box.left+box.width/2,y=box.top+box.height/2;
  if(box.width<=0||box.height<=0||x<0||y<0||x>=innerWidth||y>=innerHeight||
    !button.contains(document.elementFromPoint(x,y)))return null;
  return {x,y,width:box.width,height:box.height,innerWidth,innerHeight,
    screenX:window.screenX,screenY:window.screenY,scale:devicePixelRatio};
}

export function mountButtonGuide(api,screens){
  const rail=document.querySelector('.station-nav');
  const chat=screens.find(button=>button.dataset.screen==='chat');
  const buttons=new Map(screens.filter(button=>targets.has(button.dataset.screen))
    .map(button=>[button.dataset.screen,{button,handler:button.onclick}]));
  let operation,marked,timeout;
  function clear(){
    clearTimeout(timeout);
    if(marked)delete marked.dataset.assistantCue;
    marked=null;
  }
  function cancel(){
    operation?.abort();
    operation=null;
    clear();
  }
  async function guide({screen,kind},generation,current){
    if(!buttons.has(screen)||!['point','press'].includes(kind))return changed();
    cancel();
    const {button,handler}=buttons.get(screen);
    const caption=button.textContent;
    const controller=operation=new AbortController();
    const {signal}=controller;
    const abort=()=>controller.abort();
    const cancelled=new Promise(resolve=>signal.addEventListener('abort',()=>resolve(false),{once:true}));
    const wait=promise=>Promise.race([promise,cancelled]);
    const hardLimit=setTimeout(abort,2200);
    const valid=()=>!signal.aborted&&current()&&document.body.dataset.product==='audit'&&
      !document.hidden&&document.hasFocus()&&chat.getAttribute('aria-current')==='page'&&
      !document.getElementById('screen-chat').hidden&&button.isConnected&&button.parentNode===rail&&
      button.type==='button'&&button.dataset.screen===screen&&button.onclick===handler&&button.textContent===caption&&
      button.getAttribute('aria-controls')==='screen-'+screen&&
      !button.matches(':disabled')&&!button.closest('[hidden],[inert],[aria-hidden=true],[aria-disabled=true]')&&
      button.checkVisibility({opacityProperty:true,visibilityProperty:true});
    const owner=()=>wait(api['assistant-current'](generation));
    let frame;
    try{
      if(!valid())return changed();
      for(const event of ['blur','pagehide','resize','visibilitychange','keydown','pointerdown','wheel','touchstart','focusin'])
        window.addEventListener(event,abort,{signal,capture:true});
      // Compact layouts put the navigation rail above the composer. Bring the
      // requested button into view once, before measuring and arming the cue.
      button.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
      await wait(nextFrame());
      if(!valid())return changed();
      const position=geometry(button),focus=document.activeElement;
      if(!position)return changed();
      const stable=()=>{
        if(!valid()||document.activeElement!==focus)return false;
        const now=geometry(button);
        return now&&Object.keys(position).every(field=>now[field]===position[field]);
      };
      window.addEventListener('scroll',abort,{capture:true,signal});
      const monitor=()=>{
        if(!stable())abort();
        else frame=requestAnimationFrame(monitor);
      };
      monitor();
      if(!stable()||await owner()!==true||!stable())return changed();
      const {x,y}=position;
      marked=button;
      button.dataset.assistantCue='aim';
      const start=performance.now();
      // The gesture is optional. Its response is never permission to navigate.
      void Promise.resolve().then(()=>api['avatar-command'](generation,kind,'neutral',{x,y})).catch(()=>{});
      await wait(new Promise(resolve=>setTimeout(resolve,contactMs)));
      if(!stable()||await owner()!==true||!stable()||performance.now()-start>contactMs+200)return changed();
      const detail=button.lastElementChild.textContent;
      // Disarm before our own click can run the navigation and focus handlers.
      abort();
      operation=null;
      if(kind==='press'){
        button.click();
        if(button.getAttribute('aria-current')!=='page')return changed();
      }
      marked=button;
      button.dataset.assistantCue=kind;
      timeout=setTimeout(clear,kind==='point'?1200:620);
      return {message:kind==='point'?'pointed':'opened',detail};
    }catch{return changed()}
    finally{
      clearTimeout(hardLimit);
      cancelAnimationFrame(frame);
      if(operation===controller)cancel();
    }
  }
  return {guide,cancel};
}
