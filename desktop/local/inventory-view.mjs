const filters=[
  ['all','Все станции'],['current','В норме'],['issue','Есть проблема'],
  ['stale','Отчёт устарел'],['missing','Нет отчёта'],['disabled','Отключены']
];
const labels=new Map(filters);
const platforms={windows:'Windows',linux:'Linux',macos:'macOS',other:'Другая ОС'};
const order=new Intl.Collator('ru',{numeric:true,sensitivity:'base'});
const time=new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'medium'});
const normalized=value=>value.trim().toLocaleLowerCase('ru-RU');

// Keep an exact result bound to its ID across updates. Losing PC1 must never select PC10.
export function stationMatches(rows,text,filter,pinnedId){
  const query=normalized(text);
  const exact=query?rows.filter(row=>normalized(row.name)===query):[];
  const id=pinnedId||(exact.length===1?exact[0].id:null);
  const matches=id?rows.filter(row=>row.id===id):
    exact.length?exact:rows.filter(row=>normalized(row.name).includes(query));
  return {id,visible:matches.filter(row=>filter==='all'||row.reportState===filter)};
}

function element(tag,text){
  const item=document.createElement(tag);
  item.textContent=text;
  return item;
}
function stationRow({name,reportState,lastReportAt,inventory}){
  const item=document.createElement('li');
  const details=inventory?
    [platforms[inventory.platform],inventory.architecture==='other'?'':inventory.architecture,
      'Логических процессоров — '+inventory.logicalProcessors].filter(Boolean).join(' · '):
    'Нет актуальных данных об оборудовании';
  const identity=document.createElement('div');
  identity.append(element('strong',name));
  if(inventory?.serviceVersion)identity.append(element('span','Agent '+inventory.serviceVersion));
  identity.append(element('small',details));
  const badge=element('span',reportState==='disabled'?'Отключена':labels.get(reportState));
  badge.dataset.report=reportState;
  const last=document.createElement('small');
  if(lastReportAt){
    const date=element('time',time.format(new Date(lastReportAt)));
    date.dateTime=lastReportAt;
    last.append('Последний отчёт',date);
  }
  item.append(identity,badge,last);
  return item;
}

export function mountInventory(request){
  const find=id=>document.getElementById('inventory-'+id);
  const list=find('list'),reload=find('refresh'),status=find('status'),search=find('search'),tools=find('tools');
  let scope=null,rows=[],filter='all',pinned=null,timer,pending;
  const buttons=filters.map(([key,title])=>{
    const button=document.createElement('button');
    button.type='button';
    button.className='secondary';
    button.dataset.filter=key;
    button.append(element('strong','0'),element('span',title));
    button.onclick=()=>{filter=key;render()};
    find('filters').append(button);
    return button;
  });
  function render(){
    tools.hidden=rows.length===0;
    const {id,visible}=stationMatches(rows,search.value,filter,pinned);
    pinned=id;
    for(const button of buttons){
      const key=button.dataset.filter;
      button.firstChild.textContent=key==='all'?rows.length:rows.filter(row=>row.reportState===key).length;
      button.setAttribute('aria-pressed',String(key===filter));
    }
    find('count').textContent=visible.length?'Показано '+visible.length+' из '+rows.length:'Нет подходящих станций';
    list.replaceChildren(...visible.map(stationRow));
  }
  search.oninput=()=>{pinned=null;render()};
  function clear(){
    clearTimeout(timer);timer=null;
    pending=null;
    rows=[];filter='all';search.value='';pinned=null;
    render();
    reload.textContent='Получить снимок';
  }
  async function load(){
    if(!scope||pending||document.hidden)return;
    const current=scope;
    clearTimeout(timer);
    pending=true;
    reload.disabled=true;
    if(!rows.length)status.textContent='Получаем отчёты…';
    try{
      const response=await request(current);
      if(current!==scope)return;
      rows=response.sort((a,b)=>order.compare(a.name,b.name));
      render();
      status.textContent=rows.length?'Снимок в '+new Date().toLocaleTimeString('ru-RU')+' · Обновление каждые 15 секунд':
        'На площадке пока нет зарегистрированных станций.';
      reload.textContent='Обновить';
      timer=setTimeout(load,15_000);
    }catch(error){
      if(current!==scope)return;
      clear();
      status.textContent=error.message;
    }finally{
      if(current===scope){pending=null;reload.disabled=false}
    }
  }
  reload.onclick=load;
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden&&scope&&timer)void load();
  });
  function bind(serial,siteId){
    const available=Boolean(serial&&siteId);
    if(available&&scope?.serial===serial&&scope.siteId===siteId)return;
    if(!available&&!scope)return;
    scope=available?{serial,siteId}:null;
    clear();
    reload.disabled=!scope;
    status.textContent=scope?'Получите отчёты Agent для текущей площадки.':'Войдите в Global текущей площадки.';
  }
  return {bind};
}
