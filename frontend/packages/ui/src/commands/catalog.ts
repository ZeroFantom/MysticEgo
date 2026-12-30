import type {Capability,RecordDocument} from '@mysticego/sdk';
import {requiresApproval} from '../app/commandWorkspace.ts';

const defaults = [
  {id:'computer',name:'Сведения о ПК',commandId:'system.info',rawArgs:''},
  {id:'health',name:'Проверка ресурсов',commandId:'system.details',rawArgs:''},
  {id:'integrations',name:'Проверка интеграций',commandId:'integrations.status',rawArgs:''},
  {id:'network',name:'Сетевые адаптеры',commandId:'network.interfaces',rawArgs:''},
  {id:'lighting',name:'Состояние подсветки',commandId:'rgb.status',rawArgs:''}
];

// Playback uses the separate scenario editor with its own limits and approval.
// Only the canonical RGB write ID opens the device picker and its per-scan approval.
const quickCommand = (id:string) => typeof id==='string' && id.length>0 && id===id.trim()
  && !/^automation\./i.test(id) && (id.toLowerCase()!=='rgb.set' || id==='rgb.set');

export function commandPresets(rows:readonly RecordDocument[]){
  const saved = rows.flatMap(({id,name,data})=>{
    if(!data || typeof data!=='object' || !('commandId' in data))return [];
    const {commandId}=data;
    const rawArgs='rawArgs' in data ? data.rawArgs ?? '' : '';
    if(typeof commandId!=='string' || !quickCommand(commandId) || commandId==='rgb.set' || typeof rawArgs!=='string')return [];
    return [{id,name,commandId,rawArgs}];
  });
  return [...defaults,...saved];
}

export function targetSession(scope:string, targetId:string, connectionId?:string){
  return JSON.stringify([scope,targetId,connectionId]);
}

type Capabilities = {session:string;items:Capability[]};

/** The catalog describes commands. Only this station's current report can enable one. */
export function commandCatalog(base:readonly Capability[], report:Capabilities|null, session:string){
  const byId = new Map<string,Capability>();
  const availableIds = new Set<string>();
  for(const item of base){
    if(quickCommand(item.id))byId.set(item.id,item);
  }
  for(const item of report?.session===session ? report.items : []){
    if(!quickCommand(item.id))continue;
    const source=byId.get(item.id);
    const parameters=item.parameters?.length ? item.parameters : source?.parameters ?? [];
    const keepApproval=source && requiresApproval(source) && !requiresApproval(item);
    const tags=keepApproval ? [...(item.tags??[]),'approval-required'] : item.tags;
    byId.set(item.id,{...item,parameters,tags});
    availableIds.add(item.id);
  }
  return {commands:Array.from(byId.values()),availableIds};
}
