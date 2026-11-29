export type Snapshot={motion:'idle'|'wave'|'nod'|'walk'|'sit'|'dance';mood:'neutral'|'happy'|'sad'|'angry'|'surprised';phaseSeconds:number};
export type IncomingSnapshot=Snapshot&{requestId?:string};
export type Destination='chat'|'ar'|'spatial';
export function validSnapshot(value:unknown):value is Snapshot{
 if(!value||typeof value!=='object')return false;
 const s=value as Snapshot;
 return ['idle','wave','nod','walk','sit','dance'].includes(s.motion)&&['neutral','happy','sad','angry','surprised'].includes(s.mood)&&Number.isFinite(s.phaseSeconds)&&s.phaseSeconds>=0&&s.phaseSeconds<=3600;
}
export function createAvatarInbox(now=Date.now){
 let pending:{scope:string;destination:Destination;snapshot:IncomingSnapshot;expires:number}|undefined;
 const listeners=new Set<()=>void>();
 return {
  subscribe(listener:()=>void){listeners.add(listener);return()=>{listeners.delete(listener)}},
  stage(scope:string,destination:Destination,value:unknown,requestId?:string){
   if(!scope||!['chat','ar','spatial'].includes(destination)||!validSnapshot(value))return false;
   if(requestId!==undefined&&(destination!=='chat'||typeof requestId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)))return false;
   pending={scope,destination,snapshot:{motion:value.motion,mood:value.mood,phaseSeconds:value.phaseSeconds,...(requestId?{requestId}:{})},expires:now()+15000};
   for(const listener of [...listeners])listener();return true;
  },
  take(scope:string,destination:Destination){
   if(!pending)return;
   if(pending.expires<=now()||pending.scope!==scope){pending=undefined;return}
   if(pending.destination!==destination)return;
   const value=pending.snapshot;pending=undefined;return value;
  },
  clear(scope:string){if(pending?.scope===scope)pending=undefined}
 };
}
