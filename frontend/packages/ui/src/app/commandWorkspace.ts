// Pure presentation and validation helpers; server permission checks remain authoritative.
export const categoryLabels:Record<string,string>={system:'Система',process:'Процессы',app:'Приложения',network:'Сеть',audio:'Звук',rgb:'Подсветка',integrations:'Интеграции',mobile:'Мобильное управление',other:'Другие команды'};
export const commandLabels:Record<string,string>={
 'system.info':'Сведения о ПК','system.details':'Диагностика системы','system.health':'Состояние системы','system.inventory':'Инвентаризация оборудования','system.drives':'Накопители','system.power':'Управление питанием',
 'process.list':'Список процессов','process.details':'Диагностика процессов','process.terminate':'Завершить процесс','app.launch':'Запустить приложение','network.interfaces':'Сетевые адаптеры','audio.devices':'Аудиоустройства','rgb.status':'Состояние подсветки','rgb.set':'Настроить подсветку','integrations.status':'Проверка интеграций','mobile.launch.propose':'Предложить запуск приложения','mobile.launch.status':'Статус предложения запуска'
};
type CatalogItem={id:string;displayName:string;description:string;category:string;tags?:string[]};
export const commandLabel=(c:CatalogItem)=>Object.hasOwn(commandLabels,c.id)?commandLabels[c.id]:(c.displayName||c.id);
export const commandCategory=(c:CatalogItem)=>{const prefix=c.id.split('.')[0];return Object.hasOwn(categoryLabels,prefix)?prefix:'other'};
export function commandGroups<T extends CatalogItem>(items:T[],query:string,translate:(s:string)=>string){
 const groups=new Map<string,T[]>(),needle=query.trim().toLocaleLowerCase();
 for(const c of items){
  if(c.id.startsWith('automation.'))continue;
  const category=commandCategory(c);
  if(needle&&![c.id,c.displayName,c.description,c.category,commandLabel(c),translate(commandLabel(c)),translate(categoryLabels[category])].join(' ').toLocaleLowerCase().includes(needle))continue;
  const bucket=groups.get(category)??[];bucket.push(c);groups.set(category,bucket);
 }
 return Object.keys(categoryLabels).flatMap(category=>groups.has(category)?[{category,commands:groups.get(category)!}]:[]);
}
export function requiresApproval(c:CatalogItem){return ['process.terminate','app.launch','system.power','automation.play','rgb.set'].includes(c.id)||c.tags?.includes('approval-required')===true;}
export function operationKey(target:string,command:string,args:unknown){return JSON.stringify([target,command,args]);}
export type Click={x:number;y:number;atMs:number;button:'left'|'right'};
export type Scenario={targetProcess:string;coordinateSpace?:'client'|'screen';clicks:Click[]};
export function scenarioFrom(raw:string):Scenario{
 const data=JSON.parse(raw);
 if(!data||typeof data!=='object'||typeof data.targetProcess!=='string'||!/^[a-z0-9_.-]{2,80}$/i.test(data.targetProcess)||!Array.isArray(data.clicks)||data.clicks.length<1||data.clicks.length>200)throw Error('Укажите targetProcess и от 1 до 200 кликов.');
 if(data.coordinateSpace!==undefined&&!['client','screen'].includes(data.coordinateSpace))throw Error('Неизвестная система координат.');
 let last=0;
 const clicks:Click[]=data.clicks.map((entry:Record<string,unknown>)=>{
  if(!entry||typeof entry!=='object')throw Error('Проверьте порядок, время, координаты и кнопки кликов.');
  const x=entry.x??entry.X,y=entry.y??entry.Y,atMs=entry.atMs??entry.AtMs,button=entry.button??entry.Button;
  if(typeof x!=='number'||typeof y!=='number'||typeof atMs!=='number'||!Number.isSafeInteger(x)||!Number.isSafeInteger(y)||!Number.isSafeInteger(atMs)||atMs<last||atMs>110000||(button!=='left'&&button!=='right'))throw Error('Проверьте порядок, время, координаты и кнопки кликов.');
  last=atMs;return {x,y,atMs,button};
 });
 return {targetProcess:data.targetProcess,clicks,coordinateSpace:data.coordinateSpace==='client'?'client':'screen'};
}
export function canPlayScenario(scenario:Scenario|null,targets:string[],online:string[],delay:number){
 return !!scenario&&targets.length>=1&&targets.length<=10&&new Set(targets).size===targets.length&&targets.every(id=>online.includes(id))&&Number.isInteger(delay)&&delay>=0&&delay<=15&&(scenario.clicks.at(-1)?.atMs??0)+delay*1000<=110000;
}

type RgbZone={zone:number;name:string;available:boolean;canRestore:boolean;reason?:string|null};
type RgbDevice={device:string;name:string;mode:string;zones:RgbZone[]};
export type RgbStatus={available:boolean;installed:boolean;reason?:string|null;devices:RgbDevice[]};

// Older agents only report the OpenRGB process. Never infer a writable zone from that response.
export function readRgbStatus(data:unknown):RgbStatus|null{
 const status=data as RgbStatus|null;
 if(!status||typeof status.available!=='boolean'||typeof status.installed!=='boolean'||
    (status.reason!=null&&typeof status.reason!=='string')||!Array.isArray(status.devices))return null;
 const writable=new Map<string,boolean>();
 for(const d of status.devices){
  if(!d||typeof d.device!=='string'||!d.device.trim()||typeof d.name!=='string'||
     typeof d.mode!=='string'||!Array.isArray(d.zones))return null;

  const zones=new Set<number>();
  for(const z of d.zones){
   if(!z||!Number.isSafeInteger(z.zone)||z.zone<0||zones.has(z.zone)||typeof z.name!=='string'||
      typeof z.available!=='boolean'||typeof z.canRestore!=='boolean'||(z.reason!=null&&typeof z.reason!=='string'))return null;
   zones.add(z.zone);
  }
  // The SDK can list indistinguishable controllers. Only accept duplicates explicitly blocked by the agent.
  const enabled=d.zones.some(z=>z.available);
  if(writable.has(d.device)&&(enabled||writable.get(d.device)))return null;
  writable.set(d.device,enabled);
 }
 return status;
}

export function rgbSetArguments(status:RgbStatus|null,{device,zone,color}:Record<string,string>){
 if(!status?.installed||!status.available)return null;
 const selected=status.devices.find(d=>d.device===device)?.zones.find(z=>String(z.zone)===zone);
 if(!selected?.available||!color)return null;
 if(color==='restore'?!selected.canRestore:!/^#[0-9a-f]{6}$/i.test(color))return null;
 return {namedArgs:{device,zone,color:color==='restore'?color:color.toUpperCase()}};
}
