export type OperationsBand='none'|'1-9'|'10-99'|'100+';
export type OperationsSnapshot={mode:'diagnostic-pilot';webhookBacklog:OperationsBand;staleWebhookBacklog:OperationsBand;
 unreconciledEvidence:OperationsBand;providerHealth:'not-configured';workerHealth:'not-configured'};
const bands=['none','1-9','10-99','100+'];
export function parseOperationsSnapshot(value:unknown):OperationsSnapshot|null{
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const x=value as Record<string,unknown>;
 if(Object.keys(x).length!==6||x.mode!=='diagnostic-pilot'||x.providerHealth!=='not-configured'||x.workerHealth!=='not-configured'||
  ![x.webhookBacklog,x.staleWebhookBacklog,x.unreconciledEvidence].every(v=>typeof v==='string'&&bands.includes(v)))return null;
 return {mode:'diagnostic-pilot',webhookBacklog:x.webhookBacklog as OperationsBand,staleWebhookBacklog:x.staleWebhookBacklog as OperationsBand,
  unreconciledEvidence:x.unreconciledEvidence as OperationsBand,providerHealth:'not-configured',workerHealth:'not-configured'};
}
export async function readOperations(fetcher:typeof fetch,token:string,signal:AbortSignal){
 if(!token||signal.aborted)return null;
 try{
  const response=await fetcher('/api/v1/orchestra/identity-operations/status',{method:'GET',cache:'no-store',credentials:'omit',
   redirect:'error',signal,headers:{Authorization:'Bearer '+token,'X-Mystic-Browser':'1'}});
  if(!response.ok||signal.aborted)return null;
  const snapshot=parseOperationsSnapshot(await response.json());
  return signal.aborted?null:snapshot;
 }catch{return null}
}
