export type IceSettings={iceTransportPolicy:'all'|'relay';iceServers:RTCIceServer[];expiresAt?:string|null};

export function validTransport(ice:IceSettings){
 if(!ice||!Array.isArray(ice.iceServers))return false;
 if(ice.iceTransportPolicy==='all')return ice.iceServers.length===0;
 if(ice.iceTransportPolicy!=='relay'||!ice.iceServers.length||!(Date.parse(ice.expiresAt??'')>Date.now()))return false;
 return ice.iceServers.every(server=>server?.username&&server.credential&&Array.isArray(server.urls)&&
  server.urls.length>0&&server.urls.every(url=>typeof url==='string'&&/^turns?:/.test(url)));
}

export const phaseText={
 idle:'Звонок принят. Подключите устройство, когда будете готовы.',
 preparing:'Проверяем доступность звонка…',
 permission:'Разрешите доступ в системном окне в течение 30 секунд.',
 waiting:'Ждём, пока собеседник подключится…',
 connecting:'Устанавливаем соединение…',
 connected:'На связи',
 disconnected:'Связь прервалась. Ждём восстановления…'
};
export type Phase=keyof typeof phaseText;

export const timeouts:Partial<Record<Phase,number>>={
 preparing:15000,permission:30000,waiting:60000,connecting:30000,disconnected:15000
};

export function mediaError(reason:unknown){
 switch(reason instanceof DOMException?reason.name:''){
  case 'NotAllowedError':return 'Доступ запрещён. Проверьте разрешения микрофона и камеры в настройках устройства.';
  case 'NotFoundError':return 'Устройство не найдено. Проверьте подключение микрофона и камеры.';
  case 'NotReadableError':return 'Микрофон или камера заняты. Закройте другие приложения и перезвоните.';
  default:return 'Не удалось подключить микрофон или камеру. Проверьте разрешения устройства.';
 }
}

export class MissingRoute extends Error {
 constructor(relay:boolean){
  super(relay?'Сервер связи не отвечает. Попробуйте перезвонить позже.':'Прямое соединение недоступно. Для звонков в этой сети нужен сервер связи.');
 }
}

// Orchestra accepts one complete offer and answer per call, without trickle ICE.
export async function localDescription(pc:RTCPeerConnection,incoming:boolean,signal:AbortSignal){
 const description=incoming?await pc.createAnswer():await pc.createOffer();
 signal.throwIfAborted();
 await pc.setLocalDescription(description);
 signal.throwIfAborted();
 if(pc.iceGatheringState!=='complete'){
  await new Promise<void>((resolve,reject)=>{
   function done(){
    clearTimeout(timer);
    pc.removeEventListener('icegatheringstatechange',changed);
    signal.removeEventListener('abort',cancel);
   }
   function cancel(){done();reject(new Error('cancelled'))}
   function changed(){if(pc.iceGatheringState==='complete'){done();resolve()}}
   const timer=window.setTimeout(cancel,10000);
   signal.addEventListener('abort',cancel,{once:true});
   pc.addEventListener('icegatheringstatechange',changed);
   changed();
  });
 }
 signal.throwIfAborted();
 if(!pc.localDescription?.sdp)throw new Error('incomplete description');
 if(!/^a=candidate:/m.test(pc.localDescription.sdp))throw new MissingRoute(pc.getConfiguration().iceTransportPolicy==='relay');
 return {type:pc.localDescription.type,sdp:pc.localDescription.sdp};
}
