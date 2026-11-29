// Pure, read-only planning. No provider mutations or test-result fabrication.
// CPU-only minimums are planning floors, not verified performance sizing.
const node=(id,role,cpu,ram,disk,group='core',options={})=>({id,role,cpu,ram,disk,group,...options});
const orchestra=node('orchestra','Orchestra',4,8192,40960);
const auth=node('auth','Auth',2,4096,30720);
const db=(id,role)=>node(id,role,2,4096,40960,'database');
const authDb=db('db-auth','PostgreSQL · Auth');
const orchestraDb=db('db-orchestra','PostgreSQL · Orchestra');
const global=node('global','Global',2,4096,30720);
const globalDb=db('db-global','PostgreSQL · Global');
const audit=node('audit','Audit',2,4096,30720);
const auditDb=db('db-audit','PostgreSQL · Audit');
const local=node('local','Local · клуб',2,4096,30720,'club',{embeddedStorage:true});
const agent=i=>node('agent-'+i,'Agent '+i+' · Linux',2,2048,20480,'club',{embeddedStorage:true});
const prometheus=node('prometheus','Prometheus',2,4096,40960,'monitoring');
const grafana=node('grafana','Grafana',2,2048,20480,'monitoring');
const capacity=node('capacity','Capacity API',2,2048,20480,'monitoring');
const lm=(id,role)=>node(id,role,8,16384,81920,'ai',{runtime:'cpu-only-small-model'});
const world=lm('lm-world','LM Studio · World AI');
const panel=lm('lm-panel','LM Studio · Panel AI');
const stt=node('stt','Voice · STT / Whisper',4,8192,40960,'ai');
const tts=node('tts','Voice · TTS',4,8192,40960,'ai',{support:'candidate-not-integrated'});
const standby=node('orchestra-2','Orchestra · второй экземпляр',4,8192,40960,'ha');
const lb=node('balancer','Тестовый балансировщик / TLS',2,2048,20480,'ha');
const shared=[orchestra,auth,authDb,orchestraDb];
const sharedEdges=[['orchestra','auth'],['auth','db-auth'],['orchestra','db-orchestra']];
const club=[global,globalDb,local,agent(1),agent(2)];
const clubEdges=[['orchestra','global'],['global','auth'],['global','db-global'],['global','local'],['local','auth'],['local','orchestra'],['local','agent-1'],['local','agent-2']];
const personal=[audit,auditDb];
const personalEdges=[['orchestra','audit'],['audit','auth'],['audit','db-audit']];
const ai=[world,panel,stt,tts];
const aiEdges=ai.map(n=>['orchestra',n.id]);
const monitoring=[prometheus,grafana,capacity];
const monitorEdges=nodes=>[['grafana','prometheus'],['capacity','orchestra'],...nodes.filter(n=>!['database','club','ha'].includes(n.group)&&n.id!=='prometheus'&&n.id!=='grafana').map(n=>['prometheus',n.id])];
const ha=[standby,lb];
const haEdges=[['balancer','orchestra'],['balancer','orchestra-2'],['orchestra-2','auth'],['orchestra-2','db-orchestra']];
const baseChecks=['Версии и SHA артефактов на каждом VPS','DNS / TCP / TLS и разрешённые маршруты','Идентичность узлов и отказ без разрешения','Ресурсные метрики и p50/p95 времени ответов'];
const dbChecks=['Отдельный PostgreSQL на каждую серверную роль; изолированные credentials','Создание / чтение / изменение синтетических записей, перезапуск и сохранность','Проверка отказа БД и запрета межбазового доступа'];
const monitoringChecks=['Prometheus: scrape targets, отсутствие данных отдельно от нуля','Grafana: datasource, запросы, панели, метрики при отказе узла','Capacity: свежесть, пропуски, рекомендации без автоматического заказа'];
const aiChecks=['LM Studio: /v1/models, раздельные world и panel-data запросы, очередь, тайм-ауты','STT: синтетический WAV, транскрипция через Orchestra','TTS: отдельный кандидатный сервер; интеграция отсутствует, не считать успешной','Не считать скорость CPU эквивалентом GPU'];
const haChecks=['Read-only сравнение ответов двух Orchestra','Проверка локальных реестров, очередей, файлов и singleton workers до допуска второй записи','Отказ primary и fenced promotion только после подтверждения shared state','Распределение запросов и отсутствие дубликатов только после HA gate'];
const clubChecks=['Local: ручной профиль и профиль через Global — два отдельных прогона','Local выдаёт club-assignment.json; Agent без готового профиля обращается к localUrl','Регистрация двух разных машин через /api/v1/public/club/enroll; приглашение не принимается вне клубной сети','Разрешённые команды и результаты Local → Agent; отключение Local и восстановление','Отдельный тест обхода Local из Global, только если разрешён политикой доступа','Linux Agent не заменяет Windows Desktop/Tray/SDK тест'];
const auditChecks=['Изолированный пользователь: регистрация, вход, refresh, подключение Audit','Личный профиль, синтетические данные, авторизация и отказ доступа чужому пользователю','Разрешённые MCP и события; logout и отзыв доступа'];
const identity=(id,role,scope)=>({id,role,scope,source:'synthetic-per-run',credentials:'generate-at-execution-never-export'});
const owner=identity('lab-owner','Владелец тестового контура','lab');
const clubUsers=[identity('club-admin','Администратор клуба','club'),identity('club-player','Игрок','club')];
const auditUsers=[identity('audit-user-a','Пользователь Audit','personal-a'),identity('audit-user-b','Пользователь Audit','personal-b')];
const clubNetwork={id:'club',kind:'private-vpc',zonePolicy:'same-availability-zone',members:['local','agent-1','agent-2'],publicIngress:false,discovery:'configured-local-url',boundary:'Local routes to Global/Orchestra/Auth; Agent reaches only explicitly allowed endpoints; no public Agent ingress',l2:'not-proven-by-vpc'};
const make=(id,title,description,nodes,edges,checks,extra={})=>({id,title,description,nodes,edges,checks:[...baseChecks,...checks],users:[owner],...extra});
export const presets=Object.freeze([
 make('full','Полный распределённый контур','Отдельные VPS для серверных ролей, БД, мониторинга, AI, двух Orchestra и эмуляции клуба.',[...shared,...club,...personal,...ai,...monitoring,...ha],[...sharedEdges,...clubEdges,...personalEdges,...aiEdges,...monitorEdges([...shared,...club,...personal,...ai,...monitoring]),...haEdges],[...dbChecks,...monitoringChecks,...aiChecks,...haChecks,...clubChecks,...auditChecks],{users:[owner,...clubUsers,...auditUsers],networks:[clubNetwork],gates:['ha-shared-state','tts-integration','private-vpc','fresh-full-cost','independent-cleanup']}),
 make('data','Базы данных','Auth, Orchestra, Global и Audit: каждой серверной роли свой PostgreSQL VPS.',[...shared,global,globalDb,...personal],[...sharedEdges,['orchestra','global'],['global','auth'],['global','db-global'],...personalEdges],dbChecks,{users:[owner,...auditUsers]}),
 make('monitoring','Раздельный мониторинг','Prometheus, Grafana и Capacity отдельно от измеряемых узлов.',[...shared,...monitoring],[...sharedEdges,...monitorEdges([...shared,...monitoring])],monitoringChecks),
 make('ai','AI и голос','Два отдельных LM Studio, STT и отдельный кандидат TTS.',[...shared,...ai],[...sharedEdges,...aiEdges],aiChecks,{gates:['tts-integration','model-readiness']}),
 make('ha','Две Orchestra / балансировка','Проверка готовности к кластеру, затем распределение нагрузки при выполнении HA gate.',[...shared,...ha,prometheus],[...sharedEdges,...haEdges,['prometheus','orchestra'],['prometheus','orchestra-2'] ],haChecks,{gates:['ha-shared-state']}),
 make('chain','Orchestra → Global → Local → Agent','Клубная сеть с двумя агентами; штатные конфигурации и приглашения Local.',[...shared,...club],[...sharedEdges,...clubEdges],clubChecks,{users:[owner,...clubUsers],networks:[clubNetwork],gates:['private-vpc']}),
 make('audit','Orchestra → Audit','Персональные профили двух изолированных тестовых пользователей.',[...shared,...personal],[...sharedEdges,...personalEdges],auditChecks,{users:[owner,...auditUsers]}),
 make('network','Межрегиональная связь','Два региона, проверка сетевых задержек и восстановления.',[orchestra,global],[['orchestra','global']],['RTT / потери / повторное соединение','Контролируемый обрыв тестового канала'],{distinctLocations:true}),
 make('smoke','Быстрое развёртывание','Минимальный контур установки и регистрации.',[orchestra,global],[['orchestra','global']],['Установка из проверенного релиза','Повторный запуск без дубликатов']),
 make('recovery','Сбой и восстановление','Контролируемый сбой отдельно развёрнутого Global и его БД.',[...shared,global,globalDb],[...sharedEdges,['orchestra','global'],['global','auth'],['global','db-global']],['Контролируемый отказ Global / PostgreSQL','Восстановление без потери конфигурации','Корреляция журналов']),
 make('events','События и операции','Синтетические события клуба и персонального Audit.',[...shared,...club,...personal],[...sharedEdges,...clubEdges,...personalEdges],[...clubChecks,...auditChecks,'Дубликаты, идемпотентность, аудит и тайм-ауты'],{users:[owner,...clubUsers,...auditUsers],networks:[clubNetwork],gates:['private-vpc']})
]);
const positive=v=>(typeof v==='number'||typeof v==='string'&&v.trim()!=='')&&Number.isFinite(Number(v))&&Number(v)>0;
const hourly=p=>positive(p.hourly)?Number(p.hourly):positive(p.price)?Number(p.price)/730:null;
const ceilKopecks=n=>Math.ceil(n*100-1e-9)/100;
const location=p=>String(p.location||p.zone||'');
const valid=p=>positive(p.id)&&!!location(p)&&!!p.zone&&['confirmed','catalog'].includes(p.availability)&&hourly(p)!==null&&positive(p.cpu)&&positive(p.ram)&&positive(p.disk);
const sort=(a,b)=>hourly(a)-hourly(b)||Number(a.cpu)-Number(b.cpu)||Number(a.ram)-Number(b.ram)||String(a.zone).localeCompare(String(b.zone))||Number(a.id)-Number(b.id);
export function planLab(id,catalog){
 const preset=presets.find(p=>p.id===id);if(!preset)throw Error('Неизвестный пресет.');
 const requiresVpc=!!preset.networks?.length;
 const all=(catalog?.plans??[]).filter(p=>valid(p)&&(!preset.distinctLocations||String(p.location??'').trim().length>0)&&(!requiresVpc||String(p.availabilityZone??'').trim()!==''&&p.availabilityZone===p.zone)).sort(sort);
 const system=(catalog?.systems??[]).find(s=>positive(s.id)&&/ubuntu/i.test(String(s.name))&&/\b24\.04\b/.test(`${s.name} ${s.version??''}`));
 if(!system)throw Error('Нет Ubuntu 24.04 в актуальном каталоге.');
 const eligible=preset.nodes.map(n=>all.filter(p=>Number(p.cpu)>=n.cpu&&Number(p.ram)>=n.ram&&Number(p.disk)>=n.disk));
 if(eligible.some(a=>!a.length))throw Error('Нет подходящего тарифа для одной или нескольких ролей.');
 let selected;
 if(preset.distinctLocations){
  // Cheapest valid pair across actual provider locations, not merely zones.
  const bestByLocation=new Map();for(const p of eligible[1])if(!bestByLocation.has(location(p)))bestByLocation.set(location(p),p);
  const alternatives=[...bestByLocation.values()].sort(sort);
  let best=Infinity;for(const a of eligible[0]){const b=alternatives.find(x=>location(x)!==location(a));if(b&&hourly(a)+hourly(b)<best){best=hourly(a)+hourly(b);selected=[a,b];}}
 }else{
  // Use one actual availability zone for VPC compatibility, not merely a region.
  let best=Infinity;for(const zone of new Set(all.map(p=>p.zone))){const picks=eligible.map(a=>a.find(p=>p.zone===zone));if(picks.some(p=>!p))continue;const rate=picks.reduce((s,p)=>s+hourly(p),0);if(rate<best){best=rate;selected=picks;}}
 }
 if(!selected)throw Error('Нет совместимого набора локаций.');
 const nodes=preset.nodes.map((n,i)=>{const p=selected[i];return {...n,presetId:Number(p.id),zone:p.zone,location:location(p),osId:Number(system.id),actualCpu:Number(p.cpu),actualRam:Number(p.ram),actualDisk:Number(p.disk),hourly:hourly(p),estimatedRate:!positive(p.hourly),availability:p.availability};});
 const rate=nodes.reduce((s,n)=>s+n.hourly,0);
 return {schema:2,mode:'preview-only',provider:'Timeweb Cloud',currency:'RUB',presetId:id,title:preset.title,createdAt:new Date().toISOString(),ttlMinutes:15,cleanupReserveMinutes:3,nodes,edges:preset.edges,networks:[...(!preset.distinctLocations?[{id:'core',kind:'private-vpc',zonePolicy:'same-availability-zone',members:nodes.filter(n=>n.group!=='club').map(n=>n.id),publicIngress:false,boundary:'private dependencies only; management access must be separately approved',providerEligibility:'not-verified'}]:[]),...(preset.networks??[])],users:preset.users,gates:[...new Set([...(preset.gates??[]),...(!preset.distinctLocations?['private-vpc']:[]),'fresh-full-cost','independent-cleanup'])].map(id=>({id,status:'not-verified'})),checks:preset.checks.map(name=>({name,status:'not-run'})),cost:{vps15min:ceilKopecks(rate/4),vpsOneHour:ceilKopecks(rate),vpsHourly:rate,estimate:nodes.some(n=>n.estimatedRate),ipv4:null,network:null,loadBalancer:null,traffic:null,other:null,total:null},execution:{allowed:false,reason:'Не проверены полная цена, независимый TTL, исполнители ролей, сетевые и кластерные gates, удаление ресурсов.'},stages:[{minute:0,action:'Подтверждение полной цены, журнал намерений и активация независимого TTL до первого заказа'},{minute:0,action:'Создание временных VPC и узлов; учёт ID, проверка принадлежности, приватных маршрутов и запрета публичного входа'},{minute:5,action:'Проверки готовности и связности; неготовые узлы помечаются как not-run'},{minute:8,action:'События и разрешённые операции; потоковый сбор диагностики'},{minute:12,action:'Завершение тестов, выгрузка и редактирование секретов в отчёте'},{minute:15,action:'Удаление VPS и созданных IP, сверка с провайдером; при ошибке cleanup-pending'}]};
}
