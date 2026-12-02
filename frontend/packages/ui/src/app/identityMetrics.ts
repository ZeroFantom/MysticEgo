export const errorCodes=['source-unavailable','stale-observation','reconcile-conflict','invalid-observation','source-timeout','reconcile-failure','obsolete-attempt','lease-expired'] as const;
export const durationBands=['under-1s','1-5s','over-5s','unknown'] as const;
export const healthStates=['observed','iteration-failed','stale','unknown','not-configured'] as const;
type Health=typeof healthStates[number];
type Band='none'|'1-9'|'10-99'|'100+';
export type MetricsHour={hourUtc:string;completed:number;retrying:number;dead:number};
export type MetricsSnapshot={mode:'diagnostic-pilot';hours:MetricsHour[];errors:{code:string;count:number}[];durations:{band:string;count:number}[];
 quarantined:Band;workerHealth:Health;freshReplicas:Band;staleReplicas:Band};
const shape=(x:unknown,n:number):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===n;
const band=(x:unknown):x is Band=>typeof x==='string'&&['none','1-9','10-99','100+'].includes(x);
const count=(x:unknown):x is number=>typeof x==='number'&&Number.isInteger(x)&&x>=0&&x<=1000000000;
export function parseIdentityMetrics(x:unknown):MetricsSnapshot|null{
 if(!shape(x,8)||x.mode!=='diagnostic-pilot'||!band(x.quarantined)||!band(x.freshReplicas)||!band(x.staleReplicas)||
  typeof x.workerHealth!=='string'||!healthStates.includes(x.workerHealth as Health)||
  ['observed','iteration-failed'].includes(x.workerHealth)!==(x.freshReplicas!=='none')||
  (x.freshReplicas==='none'&&x.staleReplicas!=='none')!==(x.workerHealth==='stale')||
  !Array.isArray(x.hours)||x.hours.length!==24||!Array.isArray(x.errors)||x.errors.length!==8||
  !Array.isArray(x.durations)||x.durations.length!==4)return null;
 const hours:MetricsHour[]=[];let prior:number|undefined;
 for(const h of x.hours){
  if(!shape(h,4)||typeof h.hourUtc!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:00:00Z$/.test(h.hourUtc)||
   !count(h.completed)||!count(h.retrying)||!count(h.dead))return null;
  const time=Date.parse(h.hourUtc);
  if(!Number.isFinite(time)||new Date(time).toISOString().replace('.000Z','Z')!==h.hourUtc||
   (prior!==undefined&&time-prior!==3600000))return null;
  prior=time;hours.push({hourUtc:h.hourUtc,completed:h.completed,retrying:h.retrying,dead:h.dead});
 }
 const errors:{code:string;count:number}[]=[],durations:{band:string;count:number}[]=[];
 for(let i=0;i<errorCodes.length;i++){
  const e=x.errors[i];if(!shape(e,2)||e.code!==errorCodes[i]||!count(e.count))return null;
  errors.push({code:errorCodes[i],count:e.count});
 }
 for(let i=0;i<durationBands.length;i++){
  const d=x.durations[i];if(!shape(d,2)||d.band!==durationBands[i]||!count(d.count))return null;
  durations.push({band:durationBands[i],count:d.count});
 }
 const failures=hours.reduce((n,h)=>n+h.retrying+h.dead,0);
 if(errors.reduce((n,e)=>n+e.count,0)!==failures||
  durations.reduce((n,d)=>n+d.count,0)!==failures+hours.reduce((n,h)=>n+h.completed,0))return null;
 return {mode:'diagnostic-pilot',hours,errors,durations,quarantined:x.quarantined,workerHealth:x.workerHealth as Health,
  freshReplicas:x.freshReplicas,staleReplicas:x.staleReplicas};
}
export async function readIdentityMetrics(fetcher:typeof fetch,token:string,signal:AbortSignal){
 if(!token||signal.aborted)return null;
 try{
  const response=await fetcher('/api/v1/orchestra/identity-operations/metrics',{method:'GET',cache:'no-store',credentials:'omit',
   redirect:'error',signal,headers:{Authorization:'Bearer '+token,'X-Mystic-Browser':'1'}});
  if(!response.ok||signal.aborted)return null;
  const result=parseIdentityMetrics(await response.json());
  return signal.aborted?null:result;
 }catch{return null}
}
