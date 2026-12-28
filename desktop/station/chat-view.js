import {mountHearing} from './hearing-view.js';
// The account generation is never reused, even if the same person signs back in.
export function mountChat(api,t,decisions){
  const el=id=>document.getElementById('chat-'+id);
  const history=el('history'),input=el('input'),confirm=el('confirm');
  let owner=null,active=false,busy=false,messages=[],timer;
  const hearing=mountHearing(api,t,()=>owner,text=>request('chat-send',false,text));
  function controls(){
    el('send').disabled=busy||!input.value.trim()||!confirm.hidden;
    el('clear').disabled=busy||!messages.length;
    el('refresh').disabled=el('delete').disabled=busy;
  }
  function render(next){
    const pinned=history.scrollHeight-history.scrollTop-history.clientHeight<32;
    if(next.length===messages.length&&next.every((m,i)=>m.id===messages[i].id&&m.text===messages[i].text&&m.role===messages[i].role&&m.at===messages[i].at))return;
    messages=next;
    decisions.detach();
    history.replaceChildren(...messages.map(message=>{
      const item=document.createElement('article');
      item.className='chat-'+message.role;
      const label=document.createElement('small');
      label.textContent=(message.role==='user'?t('Вы'):t('Ассистент'))+' · '+
        new Date(message.at).toLocaleTimeString(document.documentElement.lang,{hour:'2-digit',minute:'2-digit'});
      const body=document.createElement('div');
      body.textContent=message.text;
      item.append(label,body);
      decisions.attach(item,message);
      return item;
    }));
    if(pinned)history.scrollTop=history.scrollHeight;
  }
  async function request(method,background=false,spoken){
    if(owner===null||busy||(!active&&!spoken)||(spoken&&!confirm.hidden))return;
    const generation=owner,text=spoken??input.value;
    const sending=method==='chat-send';
    busy=true;
    controls();
    if(!background)el('status').textContent=sending?t('Ассистент отвечает…'):'';
    try{
      const data=await (sending?api[method](text,generation):api[method](generation));
      if(generation!==owner)return;
      if(method==='chat-clear')decisions.cleared();
      render(sending?[...messages,...data]:data);
      if(sending){
        if(!spoken&&input.value===text)input.value='';
        window.dispatchEvent(new CustomEvent('audit-reply',{detail:{text:data[1].text,generation}}));
        history.scrollTop=history.scrollHeight;
      }
      if(!background)el('status').textContent='';
    }catch(error){
      if(generation===owner)el('status').textContent=error.message;
    }finally{
      if(generation===owner){busy=false;controls()}
    }
  }
  el('form').onsubmit=event=>{
    event.preventDefault();
    if(!el('send').disabled)void request('chat-send');
  };
  input.oninput=controls;
  input.onkeydown=event=>{
    if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing){
      event.preventDefault();
      el('form').requestSubmit();
    }
  };
  el('refresh').onclick=()=>request('chat-history');
  el('clear').onclick=()=>{confirm.hidden=false;controls();el('cancel').focus()};
  el('cancel').onclick=()=>{confirm.hidden=true;controls();el('clear').focus()};
  el('delete').onclick=()=>{confirm.hidden=true;void request('chat-clear')};
  function visible(value){
    active=value;
    clearInterval(timer);
    confirm.hidden=true;
    controls();
    if(!active)return;
    void request('chat-history');
    timer=setInterval(()=>{
      if(!document.hidden&&confirm.hidden)void request('chat-history',true);
    },10000);
  }
  return {visible,bind(generation){
    if(generation===owner)return;
    hearing.reset();
    owner=generation;
    busy=false;
    messages=[];
    decisions.detach();
    history.replaceChildren();
    input.value=el('status').textContent='';
    visible(active&&owner!==null);
  }};
}
