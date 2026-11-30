export const identityLabels={
 'not-started':'Проверка не начата',
 'pending':'Ожидает проверки',
 'needs-review':'Требуется рассмотрение',
 'recorded-verified':'Подтверждение записано',
 'rejected':'Проверка отклонена',
 'expired':'Срок проверки истёк',
 'revoked':'Подтверждение отозвано',
} as const;
export type IdentityState=keyof typeof identityLabels;
export type IdentityView={kind:'hidden'|'loading'|'unavailable'}|{kind:'status';state:IdentityState};

export function localIdentitySupported(authUrl:string,origin:string,secure:boolean,token:string):boolean{
 if(!secure||!token)return false;
 try{
  const url=new URL(origin);
  return url.protocol==='https:'&&['localhost','127.0.0.1'].includes(url.hostname)&&
   url.origin===origin&&authUrl.replace(/\/$/,'')===origin;
 }catch{return false}
}
export function parseIdentityStatus(data:unknown):IdentityState|null{
 if(!data||typeof data!=='object'||Array.isArray(data))return null;
 const value=data as Record<string,unknown>;
 if(Object.keys(value).length!==2||value.verificationAvailable!==false||typeof value.state!=='string'||
  !Object.prototype.hasOwnProperty.call(identityLabels,value.state))return null;
 return value.state as IdentityState;
}
export async function readIdentityStatus(fetcher:typeof fetch,token:string,signal:AbortSignal,
 onLoading:()=>void):Promise<IdentityView>{
 const options={cache:'no-store',credentials:'omit',redirect:'error',signal} as const;
 let discovered=false;
 try{
  if(signal.aborted||!token)return {kind:'hidden'};
  const capability=await fetcher('/api/auth/browser/status',options);
  if(!capability.ok||(await capability.json())?.kycStatusPilot!==true||signal.aborted)return {kind:'hidden'};
  discovered=true;onLoading();
  const response=await fetcher('/api/auth/browser/kyc/status',{...options,
   headers:{Authorization:'Bearer '+token,'X-Mystic-Browser':'1'}});
  if(!response.ok)throw Error('Status unavailable');
  const state=parseIdentityStatus(await response.json());
  return signal.aborted?{kind:'hidden'}:state?{kind:'status',state}:{kind:'unavailable'};
 }catch{return {kind:discovered&&!signal.aborted?'unavailable':'hidden'}}
}
