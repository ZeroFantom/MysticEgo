/** Read only embedded VRM metadata; never load external URLs or authorize an operation. */
type Dict=Record<string,unknown>;
const object=(value:unknown):Dict|undefined=>value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Dict:undefined;
const str=(value:unknown,max=500)=>typeof value==='string'&&value.trim()?value.slice(0,max):undefined;
const enumValue=(value:unknown,allowed:readonly string[],fallback?:string)=>value===undefined?fallback:typeof value==='string'&&allowed.includes(value)?value:undefined;
const bool=(value:unknown,fallback=false)=>value===undefined?fallback:typeof value==='boolean'?value:undefined;
export type AvatarLicenseInfo={format:'VRM 1.0'|'VRM 0.x'|'unknown';name?:string;authors:string[];licenseUrl?:string;otherLicenseUrl?:string;
 avatarPermission?:string;commercialUsage?:string;modification?:string;redistribution?:boolean;credit?:string;
 violentUsage?:boolean;sexualUsage?:boolean;politicalUsage?:boolean;hateUsage?:boolean;legacyLicense?:string;warnings:string[]};
export function projectAvatarLicense(json:unknown):AvatarLicenseInfo{
 const ext=object(object(json)?.extensions);
 const v1=object(ext?.VRMC_vrm),v0=object(ext?.VRM);
 const unknown:AvatarLicenseInfo={format:'unknown',authors:[],warnings:['VRM metadata not recognized; usage rights unknown.']};
 if(v1&&v0)return {...unknown,warnings:['Conflicting VRM versions; usage rights unknown.']};
 if(v1){
  const meta=object(v1.meta);if(!meta||v1.specVersion!=='1.0')return unknown;
  const authors=Array.isArray(meta.authors)?meta.authors.slice(0,30).flatMap(x=>str(x,200)??[]):[];
  const result:AvatarLicenseInfo={format:'VRM 1.0',name:str(meta.name,200),authors,licenseUrl:str(meta.licenseUrl),otherLicenseUrl:str(meta.otherLicenseUrl),
   avatarPermission:enumValue(meta.avatarPermission,['onlyAuthor','onlySeparatelyLicensedPerson','everyone'],'onlyAuthor'),
   commercialUsage:enumValue(meta.commercialUsage,['personalNonProfit','personalProfit','corporation'],'personalNonProfit'),
   modification:enumValue(meta.modification,['prohibited','allowModification','allowModificationRedistribution'],'prohibited'),
   redistribution:bool(meta.allowRedistribution),credit:enumValue(meta.creditNotation,['required','unnecessary'],'required'),
   violentUsage:bool(meta.allowExcessivelyViolentUsage),sexualUsage:bool(meta.allowExcessivelySexualUsage),
   politicalUsage:bool(meta.allowPoliticalOrReligiousUsage),hateUsage:bool(meta.allowAntisocialOrHateUsage),warnings:[]};
  if(result.licenseUrl!=='https://vrm.dev/licenses/1.0/'||!result.name||!authors.length)result.warnings.push('Required VRM 1.0 metadata missing or unexpected; verify the original terms.');
  if(result.otherLicenseUrl)result.warnings.push('Additional license terms require separate review.');
  if([result.avatarPermission,result.commercialUsage,result.modification,result.redistribution,result.credit,result.violentUsage,result.sexualUsage,result.politicalUsage,result.hateUsage].some(x=>x===undefined))result.warnings.push('Malformed or unsupported permission value; do not infer permission.');
  return result;
 }
 if(v0){
  const meta=object(v0.meta);if(!meta)return unknown;
  const author=str(meta.author,200);
  return {format:'VRM 0.x',name:str(meta.title,200),authors:author?[author]:[],
   avatarPermission:enumValue(meta.allowedUserName,['OnlyAuthor','ExplicitlyLicensedPerson','Everyone']),
   commercialUsage:enumValue(meta.commercialUssageName,['Disallow','Allow']),
   legacyLicense:enumValue(meta.licenseName,['Redistribution_Prohibited','CC0','CC_BY','CC_BY_NC','CC_BY_SA','CC_BY_NC_SA','CC_BY_ND','CC_BY_NC_ND','Other']),
   licenseUrl:str(meta.otherLicenseUrl),otherLicenseUrl:str(meta.otherPermissionUrl),
   warnings:['Legacy license and usage fields require review together; modification and redistribution are not inferred.']};
 }
 return unknown;
}
export async function readAvatarGlbJson(file:Blob):Promise<unknown>{
 if(file.size<20||file.size>0xffffffff)throw Error('Invalid GLB header size.');
 const header=new DataView(await file.slice(0,20).arrayBuffer());
 const length=header.getUint32(12,true);
 if(header.getUint32(0,true)!==0x46546c67||header.getUint32(4,true)!==2||header.getUint32(8,true)!==file.size||
   header.getUint32(16,true)!==0x4e4f534a||length===0||length%4!==0||length>8*1024*1024||20+length>file.size)
  throw Error('Invalid or unsupported GLB JSON chunk.');
 const data=await file.slice(20,20+length).arrayBuffer();
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data));
}

export async function inspectAvatarLicense(file:Blob):Promise<AvatarLicenseInfo>{
 return projectAvatarLicense(await readAvatarGlbJson(file));
}
