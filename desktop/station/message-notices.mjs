const guid=value=>typeof value==='string'&&value!=='00000000-0000-0000-0000-000000000000'&&
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);

function incoming(row,owner){
  return row?.kind==='message'&&typeof row.read==='boolean'&&guid(row.id)&&guid(row.messageId)&&
    guid(row.recipient)&&row.recipient.toLowerCase()===owner&&guid(row.senderId)&&row.senderId.toLowerCase()!==owner&&
    typeof row.at==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(row.at)&&Number.isFinite(Date.parse(row.at));
}

// The first successful account snapshot establishes a baseline. No message
// text, account label or token belongs in OS notifications or diagnostics.
export function createMessageNotices({session,background,verify,Notification,open,log,request=fetch}){
  let current;
  const report=stage=>log('AuditDesktop · сообщения · '+stage);
  function close(state){
    const previous=state.notice;
    state.notice=null;
    try{previous?.close()}catch{}
  }
  function reset(){
    const old=current;
    current=null;
    if(old){old.pending?.abort();close(old)}
  }
  // Temporary Auth outage: hide and invalidate in-flight work, but retain
  // the deduplication window so the next verified poll can catch up.
  function pause(){
    const old=current;
    if(!old)return;
    reset();
    current={...old,pending:null};
  }
  function active(state){
    if(current!==state)return false;
    const auth=session();
    return auth?.generation===state.generation&&auth.central===state.origin&&auth.id===state.id&&auth.expiration>Date.now();
  }
  async function confirmed(state){
    if(!active(state))return false;
    try{if(await verify(session())===true&&active(state))return true}
    catch{if(current===state)pause();return false}
    if(current===state)reset();
    return false;
  }
  function display(state){
    if(!active(state)||!background())return;
    if(!Notification.isSupported()){report('ОС не поддерживает показ');return}
    close(state);
    const notice=new Notification({title:'AuditDesktop · Сообщения',body:'Новое сообщение от контакта'});
    state.notice=notice;
    notice.once('show',()=>{
      if(state.notice!==notice)return;
      if(!active(state)||!background()){close(state);return}
      report('показ подтверждён Electron');
    });
    notice.once('failed',()=>{
      if(state.notice===notice){state.notice=null;report('ошибка показа в ОС')}
    });
    notice.once('close',()=>{if(state.notice===notice)state.notice=null});
    notice.once('click',async()=>{
      if(state.notice!==notice||!await confirmed(state)||!active(state))return;
      report('нажатие');
      open();
    });
    report('показ запрошен');
    try{notice.show()}catch{close(state);report('ошибка показа в ОС')}
  }
  async function poll(){
    const auth=session();
    if(!guid(auth?.id)||!Number.isSafeInteger(auth.generation)||!(auth.expiration>Date.now())||!auth.token||
       typeof auth.central!=='string'||!URL.canParse(auth.central)||!auth.central.startsWith('https://')||new URL(auth.central).origin!==auth.central){
      reset();return;
    }
    if(!current||!active(current)){
      reset();
      current={generation:auth.generation,id:auth.id,origin:auth.central,seen:new Set(),ready:false};
    }
    const state=current;
    if(state.pending)return;
    const pending=state.pending=new AbortController();
    try{
      const response=await request(state.origin+'/api/v1/collective/notifications',{
        method:'GET',redirect:'error',cache:'no-store',credentials:'omit',
        headers:{Authorization:'Bearer '+auth.token},
        signal:AbortSignal.any([pending.signal,AbortSignal.timeout(6000)])
      });
      if(!active(state))return;
      if(response.status===401||response.status===403){reset();return}
      if(!response.ok)throw Error();
      const rows=await response.json();
      if(!active(state))return;
      if(!Array.isArray(rows)||rows.length>100)throw Error();
      const seen=new Set(state.seen);
      let unread=false;
      for(const row of rows){
        if(!incoming(row,state.id.toLowerCase()))continue;
        const id=row.id.toLowerCase(),message=row.messageId.toLowerCase();
        if(!seen.has(id)&&!seen.has(message)&&!row.read)unread=true;
        seen.add(id);
        seen.add(message);
      }
      // Orchestra returns the most recent 100 records. Keep multiple pages
      // to cover repeated snapshots and temporarily missing records.
      while(seen.size>512)seen.delete(seen.values().next().value);
      const shouldShow=state.ready&&unread&&background();
      if(shouldShow&&!await confirmed(state))return;
      state.seen=seen;
      if(!state.ready){state.ready=true;report('начальный снимок получен');return}
      if(shouldShow)display(state);
    }catch{if(active(state))report('проверка недоступна')}
    finally{state.pending=null}
  }
  return {poll,reset,pause};
}
