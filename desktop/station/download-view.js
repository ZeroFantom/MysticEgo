import {reviewNames} from './download-check.mjs';

// Keep file selection and advisory matches inside the active local screen.
export function mountDownloadCheck(t){
  const el=name=>document.getElementById('downloads-'+name);
  const input=el('input'),status=el('status'),list=el('list'),card=el('card');
  let scope=null,club=null,selection=null;
  function reset(){
    selection=null;
    input.value=status.textContent='';
    list.replaceChildren();
    el('clear').hidden=true;
  }
  el('clear').onclick=reset;
  el('pick').onclick=()=>{
    if(!scope||card.closest('[hidden]'))return;
    reset();
    selection=scope;
    input.click();
  };
  input.onchange=()=>{
    const selected=selection;
    selection=null;
    try{
      if(!selected||scope!==selected||card.closest('[hidden]')||!input.files.length)return;
      el('clear').hidden=false;
      if(input.files.length>200){
        status.textContent=t('Выберите не более 200 файлов за раз.');
        return;
      }
      const {checked,skipped,matches}=reviewNames(Array.from(input.files,f=>f.name),club);
      status.textContent=[t('Проверено имён')+' '+checked,t('Пропущено')+' '+skipped,t('Совпадения')+' '+matches.length].join(' · ');
      for(const match of matches){
        const item=document.createElement('li');
        const file=document.createElement('bdi');
        file.textContent=match.filename;
        item.append(file,' · '+match.games.map(g=>g==='cs2'?'CS2':'Dota 2').join(' / '));
        list.append(item);
      }
    }finally{input.value=''}
  };
  return {reset,bind(state){
    const current=state.isAgent&&state.actor&&state.node?.kind==='agent'&&state.node.id&&state.clubAvailable&&state.online
      ? JSON.stringify([state.accountGeneration,state.node.id]) : null;
    if(scope!==current)reset();
    scope=current;
    card.hidden=!scope;
    club=scope?state.downloadNames:null;
    el('count').textContent=t('Названий из комплекта Local')+' '+((club?.cs2.length??0)+(club?.dota2.length??0));
  }};
}
