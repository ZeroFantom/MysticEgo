import {mountDesktopUpdate} from '../control/desktop-update-view.js';
import {renderReleaseHighlights} from '../control/release-highlights.js';
import {initEffects} from '../control/effects.js';
const $=id=>document.getElementById(id);
const grant=location.hash.slice(1);
history.replaceState(null,'',location.pathname);
let key=sessionStorage.getItem('local-session'),timer,stopUpdates;
function lock(message){
  clearInterval(timer);
  stopUpdates?.();
  sessionStorage.removeItem('local-session');
  key=null;
  $('local-workspace')?.remove();
  $('notice').hidden=false;
  $('notice').textContent=message;
}
async function request(action,input=null){
  const response=await fetch('/api/'+action,{method:'POST',credentials:'omit',redirect:'error',
    headers:{'Content-Type':'application/json','X-Mystic-Local':action==='session'?grant:key},
    body:JSON.stringify(input)});
  if(response.status===403){
    lock('Сеанс завершён. Откройте Local через ярлык на станции администратора.');
    throw Error('Нет доступа.');
  }
  const value=await response.json();
  if(!response.ok)throw Error(value?.message||'Проверьте введённые данные.');
  return value;
}
const api=Object.fromEntries(['connect','provision','inventory','start','stop','panel','status',
  'account-security','release-highlights-dismiss'].map(name=>[name,value=>request(name,value)]));
let dirty=false,busy=false;
async function refresh(){
  const state=await api.status();
  if(!key)return;
  renderReleaseHighlights(state.releaseHighlights,api['release-highlights-dismiss']);
  const input=$('connect').elements.global;
  if(!dirty&&state.global)input.value=state.global;
  $('state').textContent=state.online?'В сети':state.running?'Запускается':state.name?'Остановлен':'Ожидает настройки';
  $('name').textContent=state.name||'Local';
  $('address').textContent=state.address||'';
  $('start').disabled=busy||!state.name||state.running||state.online;
  $('stop').disabled=busy||!state.running;
  $('panel').disabled=busy||!state.online;
  $('provision').querySelector('button').disabled=busy||state.running||state.online;
  $('logs').textContent=state.logs.join('\n');
}
async function run(action){
  if(busy)return;
  busy=true;$('inventory-list').replaceChildren();$('inventory-status').textContent='';$('connect').querySelector('button').disabled=true;
  $('message').textContent='';
  try{await action()}catch(error){if(key)$('message').textContent=error.message}
  finally{busy=false;if(key){$('connect').querySelector('button').disabled=false;await refresh().catch(()=>{})}}
}
$('connect').elements.global.oninput=()=>{dirty=true};
$('account-security').onclick=()=>void run(()=>api['account-security']($('connect').elements.global.value));
$('connect').onsubmit=event=>{
  event.preventDefault();
  void run(async()=>{
    const form=$('connect');
    $('provision').hidden=true;
    const values=Object.fromEntries(new FormData(form));
    form.elements.password.value='';
    const sites=await api.connect(values);
    $('provision').elements.site.replaceChildren(new Option('Выберите площадку',''),...sites.map(site=>new Option(site.name+' · '+site.publicUrl,site.id)));
    $('provision').hidden=!sites.length;
    if(!sites.length)$('message').textContent='Сначала создайте площадку в панели Global.';
  });
};
$('provision').onsubmit=event=>{event.preventDefault();void run(()=>api.provision($('provision').elements.site.value))};
for(const action of ['start','stop','panel'])$(action).onclick=()=>void run(api[action]);
$('inventory-refresh').onclick=()=>void run(async()=>{
  const rows=await api.inventory();
  $('inventory-status').textContent=rows.length?'Снимок получен в '+new Date().toLocaleTimeString('ru-RU'):'В этой площадке нет зарегистрированных станций.';
  for(const row of rows){
    const item=document.createElement('li');
    const summary=!row.enabled?'Станция отключена':!row.seen?'Нет свежего отчёта':!row.platform?'Инвентаризация недоступна':
      row.platform+' · '+row.architecture+' · доступно логических процессоров: '+row.logicalProcessors;
    item.textContent=row.name+' — '+summary;
    $('inventory-list').append(item);
  }
});
$('logout').onclick=async()=>{
  try{await request('logout')}finally{lock('Вы вышли. Для нового входа запустите Local ещё раз.')}
};
$('quit').onclick=async()=>{
  if(!busy&&confirm('Остановить площадку и завершить работу Local?')){
    try{await request('quit');lock('Работа Local завершена.')}catch(error){if(key)$('message').textContent=error.message}
  }
};
async function open(){
  if(grant){
    key=await request('session');
    sessionStorage.setItem('local-session',key);
  }
  await refresh();
  $('notice').hidden=true;
  $('local-workspace').hidden=false;
  initEffects($('design'));
  stopUpdates=mountDesktopUpdate($('desktop-update-root'),{status:()=>request('update-status'),action:value=>request('update-action',value)});
  timer=setInterval(()=>refresh().catch(()=>{if(key)$('state').textContent='Нет связи с Local'}),1500);
}
open().catch(()=>{if($('local-workspace'))lock('Не удалось подключиться. Снова откройте Local на этой станции.')});
