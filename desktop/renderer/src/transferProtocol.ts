// ME1 is a pose description, never an action, identity, URL or model file.
export const poses={idle:'В покое',wave:'Приветствие',nod:'Кивок',sit:'Сидя',walk:'Ходьба',dance:'Танец'};
export const moods={neutral:'спокойствие',happy:'радость',sad:'грусть',angry:'злость',surprised:'удивление'};
export type PhonePose={
  time:number;motion:keyof typeof poses;mood:keyof typeof moods;phaseMs:number;bpm:number;
  playing:boolean;x:number;y:number;scale:number;model:string;
};
export type Position={x:number;y:number};
export type TransferSession=Position & {session:number;expires:number};
export type TransferBridge={
  transferSnapshot:()=>Promise<TransferSession|null>;
  transferApply:(session:number,time:number,x:number,y:number,move:boolean)=>Promise<boolean>;
};

const invalid='Код не подходит. Вставьте исходную строку ME1 без пробелов и переносов.';
function numberField(value:string,min:number,max:number){
  if(!/^(?:0|[1-9][0-9]*)$/.test(value))throw Error(invalid);
  const number=Number(value);
  if(!Number.isSafeInteger(number)||number<min||number>max)throw Error(invalid);
  return number;
}

export function parsePose(code:string,now=Date.now()):PhonePose{
  if(typeof code!=='string'||code.length>128||!code.startsWith('ME1;')||/[^0-9a-z;]/.test(code.slice(4)))throw Error(invalid);
  const fields=code.split(';');
  if(fields.length!==11)throw Error(invalid);
  const [,stamp,motion,mood,phase,bpm,playing,x,y,scale,model]=fields;
  if(stamp.length!==13||!Object.hasOwn(poses,motion)||!Object.hasOwn(moods,mood)||
      !/^(?:scout|builtin|[0-9a-f]{16})$/.test(model))throw Error(invalid);
  const time=numberField(stamp,1e12,1e13-1);
  if(time<now-120000||time>now+5000)throw Error('Код устарел или часы устройств расходятся. Создайте новый код.');
  return {time,motion:motion as PhonePose['motion'],mood:mood as PhonePose['mood'],
    phaseMs:numberField(phase,0,3600000),bpm:numberField(bpm,60,200),playing:numberField(playing,0,1)===1,
    x:numberField(x,0,1000),y:numberField(y,0,1000),scale:numberField(scale,650,1700),model};
}

export function encodePose(pose:PhonePose){
  const code=['ME1',pose.time,pose.motion,pose.mood,pose.phaseMs,pose.bpm,+pose.playing,pose.x,pose.y,pose.scale,pose.model].join(';');
  parsePose(code,pose.time);
  return code;
}

// The wire clock is real time. Built-in choreography uses half-second counts
// and switches to half-time above 140 BPM. Imported clips follow their own clock.
function danceRate(bpm:number){return bpm/(bpm>140?240:120)}
export function poseSeconds(pose:PhonePose,now=Date.now(),clip=false){
  const dance=pose.motion==='dance';
  const elapsed=dance&&pose.playing?Math.max(0,now-pose.time):0;
  const seconds=((pose.phaseMs+elapsed)%3600000)/1000;
  return dance&&!clip?seconds*danceRate(pose.bpm):seconds;
}
export function wirePhase(motion:string,seconds:number,bpm:number,clip=false){
  const wall=motion==='dance'&&!clip?seconds/danceRate(bpm):seconds;
  return Math.round(wall*1000)%3600000;
}
export async function modelId(model:Blob){
  const hash=await crypto.subtle.digest('SHA-256',await model.arrayBuffer());
  return Array.from(new Uint8Array(hash,0,8),n=>n.toString(16).padStart(2,'0')).join('');
}
