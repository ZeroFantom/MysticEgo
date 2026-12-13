const labels={
  ru:['Свернуть','Развернуть','Восстановить','Закрыть'],
  en:['Minimize','Maximize','Restore','Close'],
  'zh-CN':['最小化','最大化','还原','关闭'],
  ko:['최소화','최대화','이전 크기로','닫기']
};
const icons=['M3 9h12','M3 3h12v12H3z','M6 6V3h9v9h-3 M3 6h9v9H3z','M4 4l10 10M14 4 4 14'];

export function mountFrame(){
  const bridge=window.desktopFrame;
  const host=document.querySelector('.window-actions');
  const controls=['minimize','toggle','close'].map(action=>{
    const button=document.createElement('button');
    button.type='button';
    button.dataset.windowAction=action;
    const ns='http://www.w3.org/2000/svg';
    const svg=document.createElementNS(ns,'svg');
    svg.setAttribute('viewBox','0 0 18 18');
    svg.setAttribute('aria-hidden','true');
    svg.append(document.createElementNS(ns,'path'));
    button.append(svg);
    button.addEventListener('click',()=>bridge?.command(action));
    host.append(button);
    return button;
  });
  let maximized=false;
  function paint(){
    const language=labels[document.documentElement.lang]||labels.en;
    [0,maximized?2:1,3].forEach((index,i)=>{
      const button=controls[i];
      button.querySelector('path').setAttribute('d',icons[index]);
      button.title=language[index];
      button.setAttribute('aria-label',button.title);
    });
  }
  function update(state){
    maximized=state.maximized;
    paint();
    const embedded=document.getElementById('embedded');
    if(embedded){
      embedded.hidden=!state.panel;
      document.getElementById('workspace').hidden=!!state.panel;
      document.getElementById('panel-title').textContent=state.panel;
    }
  }
  paint();
  new MutationObserver(paint).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
  if(bridge){
    bridge.onState(update);
    void bridge.command('state').then(update);
  }
}
