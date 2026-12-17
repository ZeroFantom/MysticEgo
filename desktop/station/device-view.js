// Device discovery is local and read-only. The main process rechecks the owner,
// device identity and capability before presenting each native confirmation.
const packages={ratbagd:'ratbagd',piper:'Piper',ghub:'Logitech G HUB',msicenter:'MSI Center',openrgb:'OpenRGB'};
const reasons={
 ready:'Драйвер видит зоны подсветки.',
 unsupported:'Для этой модели и системы пока нет подходящей интеграции.',
 ambiguous:'Найдено несколько совпадений. Отключите одинаковые устройства и повторите проверку.',
 solaar:'Solaar запущен. Проверьте режим LED Control для G502. Чтобы использовать ratbagd, закройте Solaar и обновите список.',
 conflict:'Запущено несколько программ для подсветки. Оставьте одну и обновите список.',
 unavailable:'Служба устройства недоступна. Проверьте подключение и повторите проверку.',
 missing:'Для управления устройством нужна дополнительная программа.',
 undetected:'Программа не видит устройство. Подключите его снова.',
 disconnected:'Устройство отключено. Подключите его снова.',
 installed:'Программа установлена. Управление подсветкой пока недоступно.',
 permissions:'Нет доступа к устройству. Проверьте разрешения в системе.'
};
const outcomes={
 cancelled:'Действие отменено.',
 changed:'Устройство изменилось. Проверьте выбор перед повтором.',
 blocked:'Действие заблокировано. Проверьте доступ и совместимость.',
 failed:'Не удалось выполнить действие. Повторите проверку.',
 busy:'Другое действие ещё выполняется.'
};
const successes={
 install:'Установка завершена.',apply:'Драйвер подтвердил цвет. Проверьте подсветку на устройстве. Если пульсация осталась, цвет может задавать прошивка.',restore:'Драйвер подтвердил исходный режим. Проверьте подсветку на устройстве.',
 activate:'Служба ratbagd подключена.',revoke:'Разрешение отозвано.'
};
const modes={on:'Постоянный свет',off:'Подсветка выключена',cycle:'Смена цветов',breathing:'Пульсация'};
const hex=/^#[0-9A-Fa-f]{6}$/;
const defaultColor='#7D64FF';
const text=(el,value)=>{if(el.textContent!==value)el.textContent=value};
function options(select,items,value){
 if(select.options.length!==items.length||items.some(([id,name],i)=>select.options[i].value!==id||select.options[i].text!==name)){
  select.replaceChildren(...items.map(([id,name])=>new Option(name,id)));
 }
 if(select.value!==value)select.value=value;
}

export function mountDevices(api,t){
 const el=id=>document.getElementById('devices-'+id);
 const card=document.getElementById('device-tools'),list=el('list'),zone=el('zone'),auto=el('automatic');
 const color=el('hex'),picker=el('picker'),swatches=[...el('swatches').children];
 let owner=null,actor,serial=0,nextCheck=0,reading=false,writing=false,failed=false;
 const grantRows=new Map();
 let platform,devices=[],grants=[],key,zoneId,permission='',result='',edited=false,restricted=false;
 const canPermit=device=>platform==='linux'&&!!device?.revision&&Object.hasOwn(packages,device.install);
 const selected=()=>devices.find(device=>device.key===key);
 const zones=device=>device?.reason==='ready'&&Array.isArray(device.zones)?device.zones:[];
 const target=()=>zones(selected()).find(item=>String(item.zone)===zoneId);
 function zoneName(item){
  const n=/^Светодиод (\d+)$/.exec(item.name);
  return n?t('Светодиод')+' '+n[1]:item.name;
 }
 function resetDraft(clearResult=true){
  edited=false;
  if(clearResult)result='';
  auto.checked=false;
  color.value=picker.value=defaultColor;
 }
 function renderGrants(){
  el('access').hidden=grants.length===0;
  const ul=el('grants');
  // Keep each revoke control attached to its grant even if discovery order changes.
  const remaining=new Set(grantRows.keys());
  for(const grant of grants){
   remaining.delete(grant.key);
   let row=grantRows.get(grant.key);
   if(!row){
    row=document.createElement('li');
    const button=document.createElement('button');
    button.type='button';
    button.className='secondary';
    row.append(document.createElement('span'),button);
    grantRows.set(grant.key,row);
    ul.append(row);
   }
   const title=[grant.label,grant.provider].filter(Boolean).join(' · ');
   const button=row.lastElementChild;
   text(row.firstElementChild,title);
   text(button,t('Отозвать'));
   button.setAttribute('aria-label',t('Отозвать')+' · '+title);
   button.disabled=writing;
   button.onclick=()=>void act('revoke',grant.key);
  }
  for(const id of remaining){
   grantRows.get(id).remove();
   grantRows.delete(id);
  }
 }
 function renderColor(){
  const valid=hex.test(color.value);
  const normalized=color.value.toUpperCase();
  if(valid&&picker.value.toUpperCase()!==normalized)picker.value=normalized;
  color.setAttribute('aria-invalid',String(!valid));
  el('invalid').hidden=valid;
  for(const button of swatches)button.setAttribute('aria-pressed',String(button.dataset.color===normalized));
  el('apply').disabled=writing||failed||!target()||!valid;
 }
 function render(){
  const device=selected();
  const choices=devices.map(item=>[item.key,item.label]);
  if(!device&&choices.length)choices.unshift(['',t('Выберите устройство')]);
  options(list,choices,device?.key??'');
  list.disabled=writing;
  el('body').hidden=!devices.length;
  const description=failed?'Не удалось обновить список устройств.':restricted?reasons.permissions:
    devices.length?'':reading?'Поиск устройств…':'Поддерживаемые устройства пока не обнаружены.';
  text(el('info'),description?t(description):'');
  for(const [id,value] of [['revision',device?.revision],['provider',device?.provider],
   ['options',device?.alternatives?.join(' · ')]]){
   text(el(id),value||'');
   el(id).parentElement.hidden=!value;
  }
  const available=zones(device);
  const ready=available.length>0;
  el('reason').dataset.ready=String(ready);
  const reason=device?.reason==='ready'&&!ready?'installed':device?.reason;
  text(el('reason'),t(Object.hasOwn(reasons,reason)?reasons[reason]:reasons.disconnected));
  const install=device?.install;
  const allowed=Object.hasOwn(packages,install);
  const scope=canPermit(device)?JSON.stringify([device.key,device.revision,install]):'';
  if(permission!==scope){permission=scope;auto.checked=false}
  el('permit').hidden=!scope;
  el('activate').hidden=platform!=='linux'||device?.activate!==true;
  el('activate').disabled=writing||failed;
  el('install').hidden=!allowed;
  el('install').disabled=auto.disabled=writing||failed;
  text(el('install').lastElementChild,allowed?packages[install]:'');
  el('lighting').hidden=!ready;
  const current=target();
  const zoneChoices=available.map(item=>[String(item.zone),zoneName(item)]);
  if(ready&&!current)zoneChoices.unshift(['',t('Выберите зону')]);
  options(zone,zoneChoices,current?zoneId:'');
  text(el('mode'),Object.hasOwn(modes,current?.mode)?t(modes[current.mode]):'');
  if(!edited){
   const value=hex.test(current?.color)?current.color.toUpperCase():defaultColor;
   if(color.value!==value)color.value=value;
  }
  for(const control of [zone,picker,color,...swatches])control.disabled=writing||failed;
  el('restore').disabled=writing||failed||current?.canRestore!==true;
  renderColor();
  renderGrants();
  el('refresh').disabled=writing;
  el('refresh').setAttribute('aria-busy',String(reading));
  el('refresh').setAttribute('aria-disabled',String(writing||reading));
  text(el('result'),result?t(result):'');
 }
 async function refresh(force=false){
  if(owner===null||document.hidden||reading||writing||(!force&&performance.now()<nextCheck))return;
  const request=++serial;
  reading=true;
  nextCheck=performance.now()+12000;
  render();
  try{
   const data=await api['devices-list'](owner);
   if(request!==serial)return;
   if(!Array.isArray(data?.devices))throw Error();
   devices=data.devices;
   platform=data.platform;
   grants=Array.isArray(data.automatic)?data.automatic:[];
   restricted=data.reason==='permissions';
   failed=false;
   // A disconnect must never silently retarget a user's draft to another device.
   if(key===undefined&&devices.length)key=devices[0].key;
   if(!selected()&&key){key='';zoneId=undefined;resetDraft(false)}
   const available=zones(selected());
   if(zoneId===undefined&&available.length)zoneId=String(available[0].zone);
   if(zoneId!==undefined&&!target()){zoneId='';edited=false}
  }catch{if(request===serial)failed=true}
  finally{if(request===serial){reading=false;render()}}
 }
 async function act(kind,grantKey){
  if(owner===null||document.hidden||writing||failed&&kind!=='revoke')return;
  const device=selected(),item=target();
  let method,argument;
  if(kind==='revoke'){
   if(!grants.some(grant=>grant.key===grantKey))return;
   method='devices-revoke';
   argument=grantKey;
  }else if(kind==='activate'){
   if(platform!=='linux'||device?.activate!==true)return;
   method='devices-activate';
   argument=key;
  }else if(kind==='install'){
   if(!device||!Object.hasOwn(packages,device.install))return;
   method='devices-install';
   argument={key,packageId:device.install,automatic:canPermit(device)&&auto.checked};
  }else{
   if(!item||!Number.isSafeInteger(item.zone)||(kind==='restore'?item.canRestore!==true:!hex.test(color.value)))return;
   method='devices-apply';
   argument={key,zone:item.zone,color:kind==='restore'?'restore':color.value.toUpperCase()};
  }
  const request=++serial;
  reading=false;
  writing=true;
  result='Выполняется запрос…';
  render();
  try{
   const response=await api[method](owner,argument);
   if(request!==serial)return;
   result=response?.ok===true?successes[kind]:Object.hasOwn(outcomes,response?.reason)?outcomes[response.reason]:outcomes.failed;
   if(response?.ok&&(kind==='restore'||kind==='apply'))edited=false;
  }catch{if(request===serial)result=outcomes.failed}
  finally{
   if(request===serial){
    writing=false;
    auto.checked=false;
    nextCheck=0;
    render();
    void refresh(true);
   }
  }
 }
 function edit(value){
  edited=true;
  result='';
  if(value!==undefined)color.value=value.toUpperCase();
  text(el('result'),'');
  renderColor();
 }
 color.oninput=()=>edit();
 picker.oninput=()=>edit(picker.value);
 for(const button of swatches)button.onclick=()=>edit(button.dataset.color);
 list.onchange=()=>{
  key=list.value;
  zoneId=zones(selected()).length?String(zones(selected())[0].zone):undefined;
  resetDraft();render();
 };
 zone.onchange=()=>{zoneId=zone.value;resetDraft();render()};
 el('activate').onclick=()=>void act('activate');
 el('install').onclick=()=>void act('install');
 el('apply').onclick=()=>void act('apply');
 el('restore').onclick=()=>void act('restore');
 el('refresh').onclick=()=>void refresh(true);
 document.addEventListener('visibilitychange',()=>void refresh());
 return {render,bind(generation,account){
  const next=Number.isSafeInteger(generation)&&typeof api['devices-list']==='function'?generation:null;
  if(next!==owner||account!==actor){
   serial++;
   owner=next;
   actor=account;
   card.hidden=owner===null;
   nextCheck=0;
   failed=reading=writing=restricted=false;
   key=zoneId=undefined;
   devices=[];
   grants=[];
   resetDraft();
   render();
  }
  void refresh();
 }};
}
