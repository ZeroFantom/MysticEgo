// A live Audit WebView may forward a message key to its own Android host.
// Authorization stays on Orchestra. The OS never needs the text or sender.
type Bridge={postMessage:(key:string)=>void};
type Row={id?:unknown;recipient?:unknown;kind?:unknown;senderId?:unknown;messageId?:unknown;read?:unknown;at?:unknown};
const guid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
function valid(id:unknown):id is string{
  return typeof id==='string'&&guid.test(id)&&id!=='00000000-0000-0000-0000-000000000000';
}

export function androidNoticeHost(apiUrl:string){
  const host=(window as Window&{MysticEgoAuditNotices?:Bridge}).MysticEgoAuditNotices;
  if(window.top!==window||location.protocol!=='https:'||!location.pathname.startsWith('/audit-portal/')||
      typeof host?.postMessage!=='function')return;
  try{
    if(new URL(apiUrl,location.origin).origin===location.origin)return host;
  }catch{/* An invalid address cannot be an authenticated local portal. */}
}

export function messageNotices(owner:unknown,bridge:Bridge|undefined){
  if(!valid(owner)||!bridge)return;
  const recipient=owner.toLowerCase(),seen=new Set<string>();
  let initialized=false,watermark=0;
  function post(key:string){
    try{bridge!.postMessage(key)}catch{/* The activity may have been destroyed. */}
  }
  function reset(){
    seen.clear();
    initialized=false;
    watermark=0;
    post('reset');
  }
  function snapshot(rows:unknown,hidden:boolean){
    if(!Array.isArray(rows)||rows.length>100)return;
    let newest=watermark,notice:string|undefined;
    for(const entry of rows){
      if(!entry||typeof entry!=='object')continue;
      const row=entry as Row;
      if(row.kind!=='message'||typeof row.read!=='boolean'||!valid(row.id)||!valid(row.recipient)||
          row.recipient.toLowerCase()!==recipient||!valid(row.senderId)||row.senderId.toLowerCase()===recipient||
          !valid(row.messageId)||typeof row.at!=='string')continue;
      const time=Date.parse(row.at),id=row.messageId.toLowerCase();
      if(!Number.isFinite(time)||time<watermark||seen.has(id))continue;
      seen.add(id);
      newest=Math.max(newest,time);
      // A batch becomes one neutral alert. Never replay a baseline or visible message.
      if(initialized&&hidden&&!row.read)notice??=id;
    }
    watermark=newest;
    initialized=true;
    while(seen.size>256)seen.delete(seen.values().next().value!);
    if(notice)post('message:'+notice);
  }
  return {snapshot,reset};
}
