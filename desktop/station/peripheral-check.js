// Only the focused pad handles input, for the duration of an explicit local test.
// Each indicator is a single bit. No input history, text, device IDs or IPC.
export function mountPeripheralCheck(t){
  const card=document.getElementById('peripherals');
  const pad=document.getElementById('peripheral-pad');
  const start=document.getElementById('peripheral-start');
  const stop=document.getElementById('peripheral-stop');
  const status=document.getElementById('peripheral-status');
  const marks=new Map([...pad.querySelectorAll('[data-input]')].map(el=>[el.dataset.input,el]));
  let session;
  function reset(){
    session?.abort();
    session=null;
    for(const el of marks.values())el.removeAttribute('data-received');
    status.textContent='';
    pad.hidden=stop.hidden=true;
    start.hidden=false;
  }
  function finish(){
    reset();
    start.focus();
  }
  function receive(id){
    const mark=marks.get(id);
    if(!mark || mark.hasAttribute('data-received'))return;
    mark.setAttribute('data-received','');
    const count=pad.querySelectorAll('[data-received]').length;
    const label=mark.getAttribute('aria-label') || mark.textContent;
    status.textContent=t('Распознано')+' '+count+' / '+marks.size+' · '+label;
  }
  function focused(){
    if(document.hidden || !document.hasFocus() || document.activeElement!==pad)return false;
    const box=pad.getBoundingClientRect();
    return pad.contains(document.elementFromPoint(box.left+box.width/2,box.top+box.height/2));
  }
  function begin(event){
    if(!event.isTrusted || card.closest('[hidden]') || session)return;
    session=new AbortController();
    const {signal}=session;
    start.hidden=true;
    pad.hidden=stop.hidden=false;
    status.textContent=t('Распознано')+' 0 / '+marks.size;
    pad.addEventListener('keydown',e=>{
      if(!e.isTrusted || e.isComposing || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || !focused())return;
      if(e.code==='Escape')return finish();
      if(!e.code.startsWith('Arrow'))return;
      e.preventDefault();
      if(!e.repeat)receive(e.code);
    },{signal});
    pad.addEventListener('pointerdown',e=>{
      if(!e.isTrusted || e.pointerType!=='mouse' || e.button<0 || e.button>2)return;
      pad.focus({preventScroll:true});
      if(focused()){
        e.preventDefault();
        receive('mouse-'+e.button);
      }
    },{signal});
    pad.addEventListener('wheel',e=>{
      if(!e.isTrusted || !focused() || !e.deltaY || e.ctrlKey || e.metaKey)return;
      const id=e.deltaY<0?'wheel-up':'wheel-down';
      // Let repeated turns scroll out of the test, even in a small window.
      if(marks.get(id).hasAttribute('data-received'))return;
      e.preventDefault();
      receive(id);
    },{passive:false,signal});
    pad.addEventListener('contextmenu',e=>e.preventDefault(),{signal});
    pad.addEventListener('auxclick',e=>e.preventDefault(),{signal});
    window.addEventListener('blur',reset,{signal});
    document.addEventListener('visibilitychange',reset,{signal});
    pad.scrollIntoView({block:'nearest'});
    pad.focus({preventScroll:true});
  }
  start.onclick=begin;
  stop.onclick=finish;
  return {reset};
}
