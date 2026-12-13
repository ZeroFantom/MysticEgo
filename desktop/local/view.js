import {mountFrame} from '../control/window-frame.js';
import {mountDesktopUpdate} from '../control/desktop-update-view.js';
import {renderReleaseHighlights} from '../control/release-highlights.js';
import {initEffects} from '../control/effects.js';
const $=id=>document.getElementById(id);
const api=window.local;
mountDesktopUpdate($('desktop-update-root'),window.desktopUpdates);
initEffects($('design'));
let dirty=false,busy=false;
async function refresh(){
  const state=await api.status();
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
  try{await action()}catch(error){$('message').textContent=error.message}
  finally{busy=false;$('connect').querySelector('button').disabled=false;await refresh()}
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
void refresh();setInterval(()=>refresh().catch(()=>{}),1500);

mountFrame();
