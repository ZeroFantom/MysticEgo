// Shared compact updater UI, used by all four products. No network or filesystem access.
// A status request captures the revision at which it started. Visible actions
// advance it at both start and completion, so an older asynchronous observation
// cannot replace the actual action result. Coalesce one follow-up poll.
function orderedStatusPoll(api,render){
 let stopped=false,inFlight=false,queued=false,revision=0;
 async function refresh(){
  if(stopped)return;if(inFlight){queued=true;return;}
  inFlight=true;const observed=revision;
  try{const state=await api.status();if(!stopped&&observed===revision)render(state)}catch{}
  finally{inFlight=false;if(queued&&!stopped){queued=false;void refresh()}}
 }
 return {refresh,invalidate:()=>{revision++},stop:()=>{stopped=true;queued=false;revision++}};
}
export function mountDesktopUpdate(host,api){
 if(!host||!api)return ()=>{};
 let stopped=false,timer,working=false,current=null;
 const make=(tag,cls,text)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(text)el.textContent=text;return el};
 const card=make('section','desktop-update-card');card.hidden=true;card.setAttribute('aria-label','Обновление приложения');
 const row=make('div','desktop-update-row'),mark=make('span','desktop-update-mark','↻');mark.setAttribute('aria-hidden','true');
 const copy=make('div','desktop-update-copy'),title=make('strong'),detail=make('small');copy.append(title,detail);
 const button=make('button','desktop-update-action');button.type='button';
 const progress=make('progress','desktop-update-progress');progress.max=100;progress.hidden=true;progress.setAttribute('aria-label','Прогресс обновления приложения');
 const details=make('details','desktop-update-details'),summary=make('summary','','Что нового'),notes=make('pre');details.append(summary,notes);
 row.append(mark,copy,button);card.append(row,progress,details);host.append(card);
 function render(state){
  if(stopped||!state)return;
  current=state;const p=state.phase;
  card.hidden=p==='unsupported'||p==='idle'&&!state.tag;
  const percent=state.total?Math.max(0,Math.min(100,Math.floor(100*state.bytes/state.total))):0;
  title.textContent=({checking:'Проверка обновлений',downloading:'Скачивание обновления',ready:'Обновление готово',installing:'Установка обновления', 'restart-ready':'Обновление установлено',restarting:'Перезапуск приложения',error:'Не удалось обновить приложение'})[p]??'Обновление приложения';
  detail.textContent=p==='error'?state.error:p==='downloading'?(state.tag??'')+' · '+percent+'%':p==='restart-ready'&&state.error?state.error:p==='restart-ready'&&!state.canRestart?'Завершите текущую операцию, затем перезапустите приложение.':p==='ready'&&!state.canRestart?'Завершите текущую операцию перед обновлением.':(state.tag??'');
  progress.hidden=p!=='downloading'&&p!=='installing';if(p==='downloading')progress.value=percent;else progress.removeAttribute('value');
  button.hidden=!['ready','restart-ready','error'].includes(p);
  button.textContent=p==='ready'?'Установить и перезапустить':p==='restart-ready'?'Перезапустить и открыть':'Повторить';
  button.disabled=working||(p!=='error'&&!state.canRestart);
  const next=state.notes??'';details.hidden=!next;if(notes.textContent!==next){notes.textContent=next;details.open=false;}
  card.dataset.phase=p;
 }
 const poll=orderedStatusPoll(api,render);
 button.onclick=async()=>{
  if(stopped||working||!current||button.disabled||button.hidden)return;
  working=true;button.disabled=true;poll.invalidate();
  try{const state=await api.action(current.phase==='error'?'check':current.phase==='restart-ready'?'restart':'install');poll.invalidate();working=false;render(state)}
  catch(e){poll.invalidate();working=false;if(!stopped){render(current);detail.textContent=String(e.message??e)}}
  finally{working=false;await poll.refresh()}
 };
 void poll.refresh();timer=setInterval(poll.refresh,500);
 return ()=>{stopped=true;poll.stop();clearInterval(timer);card.remove()};
}

// The embedded web panel is a separate WebContentsView. Its launcher toolbar
// stays accessible without giving the remote page updater IPC privileges.
export function mountToolbarUpdate(button,api){
 if(!button||!api)return ()=>{};
 let stopped=false,working=false,current=null;
 function render(state){
  if(stopped||!state)return;current=state;
  const p=state.phase,percent=state.total?Math.floor(state.bytes*100/state.total):0;
  button.hidden=['idle','unsupported','checking'].includes(p);
  button.textContent=({downloading:'Обновление · '+percent+'%',ready:'Установить обновление','restart-ready':'Перезапустить',installing:'Установка…',restarting:'Перезапуск…',error:'Повторить обновление'})[p]??'Обновление';
  button.title=(state.tag??'')+(state.error?' · '+state.error:'')+(!state.canRestart?' · Дождитесь завершения операции':'');
  button.disabled=working||!['ready','restart-ready','error'].includes(p)||p!=='error'&&!state.canRestart;
 }
 const poll=orderedStatusPoll(api,render);
 button.onclick=async()=>{
  if(stopped||working||!current||button.disabled||button.hidden)return;
  working=true;button.disabled=true;poll.invalidate();
  try{const state=await api.action(current.phase==='error'?'check':current.phase==='restart-ready'?'restart':'install');poll.invalidate();working=false;render(state)}
  catch(e){poll.invalidate();working=false;if(!stopped){render(current);button.title=String(e.message??e)}}
  finally{working=false;await poll.refresh()}
 };
 void poll.refresh();const timer=setInterval(poll.refresh,500);return ()=>{stopped=true;poll.stop();clearInterval(timer)};
}
