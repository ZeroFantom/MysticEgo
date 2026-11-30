// Offline lifecycle model only: no credentials, network, timers or provider operations.
const validId=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(v);
const requireThat=(ok,message)=>{if(!ok)throw Error(message)};
export function newRun(run,account,roles){
 requireThat(validId(run)&&validId(account)&&Array.isArray(roles)&&roles.length>0&&roles.length<=24&&roles.every(validId)&&new Set(roles).size===roles.length,'Invalid simulation identity');
 return {mode:'simulation-only',run,account,phase:'planned',roles:[...roles],lastAt:null,deadline:null,cleanupAt:null,resources:[],events:[]};
}
export function advance(previous,event){
 requireThat(previous.mode==='simulation-only'&&Number.isSafeInteger(event.at)&&event.at>=0&&event.at<Number.MAX_SAFE_INTEGER-900000&&(previous.lastAt===null||event.at>=previous.lastAt),'Invalid simulation clock');
 const s=structuredClone(previous),at=event.at;s.lastAt=at;
 const open=s.phase==='planned'||s.phase==='running';
 if(s.deadline!==null&&at>=s.cleanupAt&&s.phase==='running')s.phase='cleanup';
 if(s.deadline!==null&&at>=s.deadline&&s.phase==='cleanup')s.phase='cleanup-pending';
 const cleanup=()=>['cleanup','cleanup-pending'].includes(s.phase);
 const match=(r,e)=>e.account===s.account&&e.run===s.run&&e.role===r.role&&validId(e.id);
 const resource=()=>s.resources.find(r=>r.role===event.role);
 switch(event.type){
  case 'intent':
   requireThat(open&&(s.phase==='planned'||s.phase==='running')&&s.roles.includes(event.role)&&!resource()&&!s.resources.some(r=>r.state==='intent'||r.state==='unknown'),'Creation blocked');
   if(s.deadline===null){s.deadline=at+900000;s.cleanupAt=at+720000;}
   s.phase='running';s.resources.push({role:event.role,id:null,state:'intent',observedAt:null});break;
  case 'created':{
   const r=resource();requireThat(r&&['intent','unknown'].includes(r.state)&&match(r,event)&&!s.resources.some(x=>x.id===event.id),'Invalid create receipt');
   r.id=event.id;r.state='created';break;
  }
  case 'unknown':{
   const r=resource();requireThat(r&&r.state==='intent','Unknown outcome without intent');r.state='unknown';if(!cleanup())s.phase='cleanup';break;
  }
  case 'stop':if(s.phase!=='cleaned'){s.phase=at>=s.deadline&&s.deadline!==null?'cleanup-pending':'cleanup';}break;
  case 'tick':break;
  case 'inventory':{
   requireThat(cleanup()&&event.account===s.account&&event.complete===true&&Array.isArray(event.rows)&&event.rows.every(x=>validId(x.id)&&x.account===s.account)&&new Set(event.rows.map(x=>x.id)).size===event.rows.length,'Unverified inventory');
   for(const r of s.resources){
    const candidates=event.rows.filter(x=>match(r,x));
    requireThat(candidates.length<=1,'Ambiguous resource');
    if(r.id!==null){const found=event.rows.find(x=>x.id===r.id);requireThat(!found||match(r,found),'Resource ownership mismatch');requireThat(!candidates.length||candidates[0].id===r.id,'Unexpected duplicate');
     r.state=found?'present':'absent';r.observedAt=found?at:null;
    }else if(candidates.length){r.id=candidates[0].id;r.state='present';r.observedAt=at;}
   }
   if(s.resources.every(r=>r.state==='absent'))s.phase='cleaned';break;
  }
  case 'delete-intent':{
   const r=s.resources.find(r=>r.id===event.id);requireThat(cleanup()&&r?.state==='present'&&r.observedAt!==null&&at-r.observedAt<=30000,'Deletion blocked without fresh exact ownership');r.state='delete-intent';r.observedAt=null;break;
  }
  default:throw Error('Unsupported simulation event');
 }
 s.events.push({type:event.type,at,...(event.role?{role:event.role}:{}),...(event.type==='delete-intent'?{id:event.id}:{})});
 return s;
}
