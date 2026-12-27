import type {Parameter} from '@mysticego/sdk';

export type CommandArguments = {rawArgs:string;namedArgs:Record<string,string|number|boolean>};

export function isNumeric(param:Parameter){
  return /Int|Double|Decimal|Single/.test(param.clrType);
}

function presetFields(raw:string):Record<string,unknown>|null{
  try {
    const data:unknown=JSON.parse(raw);
    if(!data || typeof data!=='object' || Array.isArray(data))return null;
    return data as Record<string,unknown>;
  }catch{return null}
}

/** Resolve again when the station schema arrives, even if a preset was selected first. */
export function commandForm(fields:readonly Parameter[], edits:Record<string,string>, raw?:string){
  const multiple=fields.length>1;
  const preset=multiple && raw!==undefined ? presetFields(raw) : {};
  const inputs=fields.map(field=>{
    const name=field.name;
    const initial=multiple
      ? (preset && Object.hasOwn(preset,name) ? preset[name] : undefined)
      : raw;
    const fallback=initial ?? field.default ?? '';
    const value=Object.hasOwn(edits,name) ? edits[name]
      : typeof fallback==='object' ? JSON.stringify(fallback) : String(fallback);
    return {field,value};
  });
  if(!preset)return {inputs,args:null};

  const entries:[string,string|boolean|number][]=[];
  for(const {field,value} of inputs){
    if(value==='')continue;
    if(field.values?.length && !field.values.includes(value))return {inputs,args:null};
    if(field.clrType==='System.Boolean' && !['true','false'].includes(value))return {inputs,args:null};
    if(isNumeric(field)){
      const number=Number(value);
      if(!value.trim() || !Number.isFinite(number) || (/Int/.test(field.clrType) && !Number.isSafeInteger(number)))
        return {inputs,args:null};
      entries.push([field.name,number]);
    }else{
      entries.push([field.name,field.clrType==='System.Boolean' ? value==='true' : value]);
    }
  }
  const namedArgs=Object.fromEntries(entries);
  const rawArgs=multiple ? JSON.stringify(namedArgs) : inputs[0]?.value ?? raw ?? '';
  return {inputs,args:{rawArgs,namedArgs}};
}
