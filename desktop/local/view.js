import {mountInventory} from './inventory-view.mjs';
import {mountDesktopUpdate} from '../control/desktop-update-view.js';
import {renderReleaseHighlights} from '../control/release-highlights.js';
import {initEffects} from '../control/effects.js';
const $=id=>document.getElementById(id);
const grant=location.hash.slice(1);
history.replaceState(null,'',location.pathname);
let key=sessionStorage.getItem('local-session'),timer,stopUpdates;
function lock(message){
  clearInterval(timer);
  inventory.bind(null);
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
const inventory=mountInventory(api.inventory);
let dirty=false,busy=false,serial=null,requestNumber=0,collapseAfterConnect=false;
const select=$('provision').elements.site;
function resetAccess(){
  serial=null;
  $('provision').hidden=true;
  select.replaceChildren();
  $('access').open=true;
  inventory.bind(null);
}

async function refresh(){
  const n=++requestNumber;
  const state=await api.status();
  if(!key||n!==requestNumber)return;
  if(serial!==state.serial){
    if(serial&&!state.serial){
      $('message').textContent='Сеанс Global завершён. Войдите повторно.';
      if(!dirty)$('connect').elements.login.value='';
    }
    resetAccess();
    serial=state.serial;
  }
  if(collapseAfterConnect&&state.siteId)$('access').open=false;
  collapseAfterConnect=false;
  const target=select.value;
  inventory.bind(!dirty&&(!target||target===state.siteId)?serial:null,state.siteId);
  renderReleaseHighlights(state.releaseHighlights,api['release-highlights-dismiss']);
  const input=$('connect').elements.global;
  if(!dirty&&state.global)input.value=state.global;
  $('state').classList.toggle('online',state.online);
  $('state').textContent=state.online?'В сети':state.running?'Запускается':state.name?'Остановлен':'Ожидает настройки';
  $('name').textContent=state.name||'Local';
  $('address').textContent=state.address||'';
  $('start').disabled=busy||!state.name||state.running||state.online;
  $('stop').disabled=busy||!state.running;
  $('panel').disabled=busy||!state.online;
  select.disabled=$('provision').querySelector('button').disabled=busy||state.running||state.online;
  $('logs').textContent=state.logs.join('\n');
}
async function run(action){
  if(busy)return;
  busy=true;
  ++requestNumber;
  $('connect').querySelector('button').disabled=true;
  for(const field of $('connect').querySelectorAll('input'))field.readOnly=true;
  $('message').textContent='';
  try{await action()}catch(error){if(key)$('message').textContent=error.message}
  finally{
    busy=false;
    if(key){
      $('connect').querySelector('button').disabled=false;
      for(const field of $('connect').querySelectorAll('input'))field.readOnly=false;
      await poll();
    }
  }
}
$('connect').oninput=()=>{dirty=true;resetAccess()};
select.onchange=()=>{inventory.bind(null);void poll()};
$('account-security').onclick=()=>void run(()=>api['account-security']($('connect').elements.global.value));
$('connect').onsubmit=event=>{
  event.preventDefault();
  void run(async()=>{
    const form=$('connect');
    resetAccess();
    const values=Object.fromEntries(new FormData(form));
    form.elements.password.value='';
    const result=await api.connect(values);
    if(!key)return;
    const {sites}=result;
    serial=result.serial;
    dirty=false;
    collapseAfterConnect=true;
    select.replaceChildren(new Option('Выберите площадку',''),...sites.map(site=>new Option(site.name+' · '+site.publicUrl,site.id)));
    $('provision').hidden=!sites.length;
    if(!sites.length)$('message').textContent='Сначала создайте площадку в панели Global.';
  });
};
$('provision').onsubmit=event=>{
  event.preventDefault();
  void run(async()=>{
    inventory.bind(null);
    await api.provision({id:select.value,serial});
    if(key)$('access').open=false;
  });
};
for(const action of ['start','stop','panel'])$(action).onclick=()=>void run(api[action]);
$('logout').onclick=async()=>{
  inventory.bind(null);
  try{await request('logout')}catch{/* clear local data even if the service stopped */}
  lock('Вы вышли. Для нового входа запустите Local ещё раз.');
};
$('quit').onclick=async()=>{
  if(!busy&&confirm('Остановить площадку и завершить работу Local?')){
    try{await request('quit');lock('Работа Local завершена.')}catch(error){if(key)$('message').textContent=error.message}
  }
};
async function poll(){
  if(busy||!key)return;
  try{await refresh()}
  catch{if(key){resetAccess();$('state').classList.remove('online');$('state').textContent='Нет связи с Local'}}
}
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
  timer=setInterval(poll,1500);
}
open().catch(()=>{if($('local-workspace'))lock('Не удалось подключиться. Снова откройте Local на этой станции.')});
