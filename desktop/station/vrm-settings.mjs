import {randomUUID} from 'node:crypto';
import {open} from 'node:fs/promises';
import {isAbsolute,extname} from 'node:path';

const scale=value=>Number.isInteger(value)&&value>=75&&value<=135&&value%5===0;
const filePath=file=>typeof file==='string'&&isAbsolute(file)&&extname(file).toLowerCase()==='.vrm';
const failed={ok:false,status:'unavailable'};

// A path may only originate in the station's system picker. Neither renderer
// can submit a path. The path stays on the private owner/child pipe.
export function createVrmSettings({active,target,pick,epoch}){
  let pending=false;
  return async(generation,action,percent)=>{
    if(pending||!Number.isSafeInteger(generation)||!active(generation)||
       !['choose','reset','scale'].includes(action)||(action==='scale'?!scale(percent):percent!==undefined))return failed;
    const child=target(),revision=epoch();
    const current=()=>child?.connected&&!child.killed&&child===target()&&active(generation)&&revision===epoch();
    if(!current())return failed;
    pending=true;
    try{
      const payload={type:'audit-vrm-setting',ticket:randomUUID(),action};
      if(action==='choose'){
        const file=await pick();
        if(!current())return failed;
        if(!file)return {ok:false,status:'cancelled'};
        if(!filePath(file))return {ok:false,status:'invalid'};
        payload.file=file;
      }
      if(action==='scale')payload.percent=percent;
      return await new Promise(resolve=>{
        const finish=value=>{
          clearTimeout(timer);
          child.off('message',reply);
          child.off('disconnect',lost);
          resolve(value);
        };
        const lost=()=>finish(failed);
        function reply(message){
          if(message?.type!=='audit-vrm-reply'||message.ticket!==payload.ticket)return;
          if(!current()||!['applied','invalid'].includes(message.status))return lost();
          finish({ok:message.status==='applied',status:message.status});
        }
        const timer=setTimeout(lost,10000);
        child.on('message',reply);
        child.once('disconnect',lost);
        try{child.send(payload,error=>{if(error)lost()})}catch{lost()}
      });
    }catch{return failed}
    finally{pending=false}
  };
}

// Read at most the initial file length even if another program appends to it.
// The renderer validates the immutable bytes with LocalVrmSelection before use.
export async function vrmFrame(message){
  const {ticket,action,file,percent}=message;
  if(message.type!=='audit-vrm-setting'||typeof ticket!=='string'||!/^[a-f0-9-]{36}$/.test(ticket))return null;
  const keys=Object.keys(message).length;
  if(action==='reset'&&keys===3)return {ticket,action};
  if(action==='scale'&&keys===4&&scale(percent))return {ticket,action,percent};
  if(action!=='choose'||keys!==4||!filePath(file))return null;
  const source=await open(file,'r');
  try{
    const stat=await source.stat();
    if(!stat.isFile()||stat.size<20||stat.size>24*1024*1024)return null;
    const data=new Uint8Array(stat.size);
    let offset=0;
    while(offset<data.length){
      const {bytesRead}=await source.read(data,offset,data.length-offset,offset);
      if(!bytesRead)return null;
      offset+=bytesRead;
    }
    return {ticket,action,data:data.buffer};
  }finally{await source.close()}
}
