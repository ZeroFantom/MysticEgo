import {UserError} from './admin-web.mjs';

export const sitesPath='/api/v1/managed/organization/sites';
const guid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export const validId=value=>typeof value==='string'&&guid.test(value)&&value!=='00000000-0000-0000-0000-000000000000';
const invalid=()=>new UserError('Проверьте адрес Global и обновите Orchestra до версии с инвентаризацией площадок.');

export function origin(value,https=false){
  if(typeof value!=='string'||!URL.canParse(value))throw new UserError('Введите адрес узла.');
  const url=new URL(value);
  if(url.username||url.password||url.search||url.hash||url.pathname!=='/'||
    !(url.protocol==='https:'||!https&&url.protocol==='http:'))throw new UserError('Введите адрес узла без пути.');
  return url.origin;
}
export function validateProfile(entry,site,global){
  const credential=entry?.credentials?.[0];
  const links=entry?.endpoints;
  if(entry?.credentials?.length!==1||credential?.kind!=='local'||!validId(credential.identityId)||
    links?.mode!=='native'||!validId(links.globalId)||links.globalId!==links.parentId)
    throw new UserError('Получен неподходящий профиль Local.');
  const upstream=origin(links.globalUrl,true);
  const publicUrl=origin(links.publicUrl);
  if(site&&(credential.identityId!==site.id||links.globalId!==site.parentId||upstream!==global||publicUrl!==origin(site.publicUrl)))
    throw new UserError('Профиль не совпадает с выбранной площадкой Global.');
  return entry;
}

export async function fetchProfile(session,id,request){
  const site=session.sites.find(item=>item.id===id);
  if(!site||!validId(id))throw new UserError('Выберите площадку из списка Global.');
  const {base,headers,globalId}=session;
  const entry=await request(base+'/api/v1/managed/nodes/'+id+'/profile',{headers});
  return validateProfile(entry,{...site,parentId:globalId},base);
}

function checkRows(rows){
  if(!Array.isArray(rows))throw invalid();
  const ids=new Set();
  for(const row of rows){
    if(!validId(row?.id)||ids.has(row.id.toLowerCase())||typeof row.enabled!=='boolean'||
       typeof row.name!=='string'||!row.name.trim()||row.name.length>128)throw invalid();
    ids.add(row.id.toLowerCase());
  }
}

// The Global proxy authenticates its own identity and the account to Orchestra.
export function ownerSites(overview,globalId){
  if(!validId(globalId)||overview?.globalId!==globalId)throw invalid();
  if(overview.canManageSites===false)throw new UserError('Для управления площадкой войдите в Global как владелец организации.');
  if(overview.canManageSites!==true)throw invalid();
  checkRows(overview.sites);
  return overview.sites.filter(site=>site.enabled&&site.mode==='native').map(({id,name,publicUrl})=>{
    if(typeof publicUrl!=='string'||!publicUrl)throw invalid();
    return {id,name,publicUrl};
  });
}

// Keep credentials and Global session material in the background service.
export async function signIn(base,{login,password},request){
  const url=new URL(base);
  if(url.protocol!=='https:'||url.origin!==base)throw invalid();
  const auth=await request(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({login,password})});
  const expiresAt=Date.parse(auth?.expiresAt);
  if(typeof auth?.accessToken!=='string'||!auth.accessToken.trim()||!(Date.now()<expiresAt))
    throw new UserError('Войдите в Global повторно.');
  const headers={Authorization:'Bearer '+auth.accessToken};
  const [runtime,overview]=await Promise.all([request(base+'/api/v1/public/runtime'),request(base+sitesPath,{headers})]);
  const sites=ownerSites(overview,runtime?.nodeId);
  if(Date.now()>=expiresAt)throw new UserError('Войдите в Global повторно.');
  return {base,globalId:runtime.nodeId,headers,sites,expiresAt};
}

const reports=new Set(['current','issue','stale','missing','disabled']);
const platforms=new Set(['windows','linux','macos','other']);
const architectures=new Set(['x86','x64','arm','arm64','other']);

export function siteInventory(response,siteId){
  if(!validId(siteId)||response?.siteId!==siteId)throw invalid();
  checkRows(response.stations);
  return response.stations.map(({id,name,enabled,reportState,lastReportAt,inventory})=>{
    if(!reports.has(reportState)||enabled!==(reportState!=='disabled'))throw invalid();
    const seen=lastReportAt==null?null:Date.parse(lastReportAt);
    if(seen!==null&&(typeof lastReportAt!=='string'||!Number.isFinite(seen)))throw invalid();
    if(enabled&&(seen===null)!==(reportState==='missing'))throw invalid();
    const row={id,name,reportState,lastReportAt:seen===null?null:new Date(seen).toISOString()};
    if((reportState==='current'||reportState==='issue')&&platforms.has(inventory?.platform)&&
       architectures.has(inventory.architecture)&&Number.isInteger(inventory.logicalProcessors)&&
       inventory.logicalProcessors>=1&&inventory.logicalProcessors<=65536){
      const {platform,architecture,logicalProcessors}=inventory;
      row.inventory={platform,architecture,logicalProcessors};
      if(typeof inventory.serviceVersion==='string'&&/^\d{1,10}(?:\.\d{1,10}){1,3}$/.test(inventory.serviceVersion))
        row.inventory.serviceVersion=inventory.serviceVersion;
    }
    return row;
  });
}

// Resolve the route from the installed profile. The browser can only confirm that context.
export async function readInventory(expected,current,request){
  const {session,siteId}=current();
  if(!session||!validId(siteId)||expected?.serial!==session.serial||expected.siteId!==siteId)
    throw new UserError('Подключитесь к Global текущей площадки.');
  const response=await request(session.base+sitesPath+'/'+siteId+'/stations',{headers:session.headers});
  const context=current();
  if(context.session!==session||context.siteId!==siteId)
    throw new UserError('Подключитесь к Global текущей площадки.');
  return siteInventory(response,siteId);
}
