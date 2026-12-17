const repair='Переустановите AuditDesktop из официального пакета.';
const files='Файлы найдены';
const rows=[
  ['runtime','Среда .NET и узел Audit',{found:files},repair],
  ['avatar','Модуль аватара',{found:files},repair],
  ['model','Встроенная модель VRM',{found:'Заголовок файла в порядке'},'Проверьте пакет или выберите свою модель.'],
  ['graphics','Рабочий стол',{plasma:'Plasma X11',windows:'Windows'},'Не удалось определить сеанс.',{
    geometry:'Проверьте Python 3 и файлы аватара для Plasma X11.',
    wayland:'Wayland. Для прогулок нужен сеанс Plasma X11.',
    x11:'X11. Для прогулок нужен локальный сеанс Plasma X11.'
  }],
  ['playback','Реакция на музыку',{mpris:'Обнаружен плеер MPRIS',onDemand:'Windows проверит доступ при включении.'},
    'Проверьте системную службу воспроизведения.',{noPlayer:'Откройте плеер с поддержкой MPRIS.'}],
  ['voice','Голос eSpeak NG',{found:'Программа найдена'},'Установите eSpeak NG или выберите другой голос.'],
  ['hearing','Речь в текст',{ready:'Whisper отвечает'},'Запустите локальный Whisper на порту 1237.']
];

// Results are local to the device and independent of the selected account.
export function mountEnvironment(api,t){
  const panel=document.getElementById('audit-environment');
  const status=document.getElementById('environment-state');
  const list=document.getElementById('environment-results');
  const retry=document.getElementById('environment-retry');
  let result,checking=false;
  function render(){
    if(panel.hidden)return;
    retry.disabled=checking;
    if(checking){status.textContent=t('Проверяем компоненты…');return}
    list.replaceChildren();
    if(!result){status.textContent=t('Проверка не завершена');return}
    let limited=false;
    for(const [key,title,ok,fallback,hints={}] of rows){
      const code=result[key];
      const found=Object.hasOwn(ok,code);
      if(!found)limited=true;
      const row=document.createElement('div');
      row.dataset.state=found?'found':'limited';
      const label=document.createElement('dt'),detail=document.createElement('dd');
      label.textContent=t(title);
      detail.textContent=t(found?ok[code]:Object.hasOwn(hints,code)?hints[code]:fallback);
      row.append(label,detail);
      list.append(row);
    }
    status.textContent=t(limited?'Некоторые функции требуют настройки':'Компоненты обнаружены');
  }
  async function check(){
    if(checking||panel.hidden)return;
    checking=true;
    render();
    try{result=await api['audit-environment']()}
    catch{result=null}
    finally{checking=false;render()}
  }
  retry.onclick=check;
  return {render,bind(audit){
    if(audit===!panel.hidden)return;
    panel.hidden=!audit;
    if(audit)void check();
  }};
}
