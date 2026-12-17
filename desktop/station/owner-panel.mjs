import os from 'node:os';
import {statfs} from 'node:fs/promises';
import {setTimeout as wait} from 'node:timers/promises';

function label(value,limit){
  if(typeof value!=='string'||value.length>limit)return null;
  return value.replace(/[\p{Cc}\p{Cf}]/gu,' ').trim()||null;
}

function instant(value){
  // Auth stores UTC. Some databases serialize those values without a suffix.
  const iso=/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,7})?(Z|[+-]\d\d:\d\d)?$/;
  const match=typeof value==='string'&&iso.exec(value);
  if(!match)return null;
  const milliseconds=Date.parse(match[1]?value:value+'Z');
  return Number.isFinite(milliseconds)?new Date(milliseconds).toISOString():null;
}

// The login/refresh DTO contains roles, IDs and an untrusted avatar URL too.
// Retain only display fields in memory. Do not fetch a URL or serialize the DTO.
export function captureOwnerProfile(user){
  if(!user?.id||user.isActive===false)return null;
  const nickname=label(user.nickname,100)??label(user.login,100);
  if(!nickname)return null;
  return Object.freeze({nickname,statusText:label(user.statusText,200),
    createdAt:instant(user.createdAt),lastLoginAt:instant(user.lastLoginAt)});
}

function cpuSample(system){
  try{
    return system.cpus().map(({times})=>[times.user,times.nice,times.sys,times.irq,times.idle]);
  }catch{return []}
}

function load(before,after){
  if(!before.length||before.length!==after.length)return null;
  let total=0,idle=0;
  for(let i=0;i<before.length;i++){
    for(let j=0;j<before[i].length;j++){
      const delta=after[i][j]-before[i][j];
      if(!Number.isFinite(delta)||delta<0)return null;
      total+=delta;
      if(j===4)idle+=delta;
    }
  }
  return total?Math.round(100*(total-idle)/total):null;
}

function usage(total,free){
  if(!Number.isSafeInteger(total)||!Number.isSafeInteger(free)||total<=0||free<0||free>total)
    return [null,null];
  return [total-free,total];
}

async function volume(home,disk){
  let timer;
  try{
    // A disconnected home volume must not block opening the panel.
    const values=await Promise.race([disk(home,{bigint:true}),
      new Promise(resolve=>{timer=setTimeout(resolve,1200)})]);
    if(values?.bsize>0)return usage(Number(values.blocks*values.bsize),Number(values.bfree*values.bsize));
  }catch{}finally{clearTimeout(timer)}
  return [null,null];
}

export function createOwnerPanel({isAgent,active,authorized,request,home,system=os,disk=statfs,pause=wait}){
  const unavailable=()=>Error('Данные доступны только владельцу AuditDesktop.');
  function check(generation){
    if(isAgent!==false||!Number.isSafeInteger(generation)||!active(generation))throw unavailable();
  }
  async function profile(generation){
    check(generation);
    try{
      const session=await authorized();
      check(generation);
      if(!session.ownerProfile||!session.central.startsWith('https://'))throw unavailable();
      const response=await request(session,'sessions/current');
      if(!response.ok||(await response.json()).active!==true)throw unavailable();
      check(generation);
      const {nickname,statusText,createdAt,lastLoginAt}=session.ownerProfile;
      return {nickname,statusText,createdAt,lastLoginAt};
    }catch{throw unavailable()}
  }

  // This path only samples local counters. No remote session requests,
  // caller-provided paths, hardware identifiers or process enumeration.
  async function measure(generation){
    const first=cpuSample(system);
    const storage=volume(home,disk);
    await pause(300);
    check(generation);
    const cpuPercent=load(first,cpuSample(system));
    let ramUsed=null,ramTotal=null;
    try{[ramUsed,ramTotal]=usage(system.totalmem(),system.freemem())}catch{}
    const [diskUsed,diskTotal]=await storage;
    check(generation);
    return {cpuPercent,ramUsed,ramTotal,diskUsed,diskTotal};
  }
  let pending;
  async function stats(generation){
    check(generation);
    if(pending?.generation!==generation){
      const task=measure(generation).finally(()=>{if(pending?.task===task)pending=null});
      pending={generation,task};
    }
    return pending.task;
  }
  return {profile,stats};
}
