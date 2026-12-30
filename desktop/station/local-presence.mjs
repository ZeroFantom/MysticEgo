import {lookup} from 'node:dns/promises';
import {get} from 'node:http';
import {isIPv4,BlockList} from 'node:net';
import {createSocket} from 'node:dgram';
import {networkInterfaces} from 'node:os';

// Discovery is a hint only. Never use a discovered Local as an Auth host.
// Sites may publish this alias via their existing local resolver or mDNS.
const alias='mysticego-local.local';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function privateIPv4(value){
  if(!isIPv4(value))return false;
  const [a,b]=value.split('.').map(Number);
  return a===10||a===192&&b===168||a===172&&b>=16&&b<=31;
}

// Pin the numeric destination. Neither redirects nor proxy settings can
// forward this request. Do not retain a name, address or ID from the LAN.
export function publicClub(host,signal,port=5200){
  return new Promise(resolve=>{
    const req=get({host,port,path:'/api/v1/public/club',agent:false,signal,maxHeaderSize:8192},response=>{
      if(response.statusCode!==200||!/^application\/json(?:\s*;|$)/i.test(response.headers['content-type']||'')){
        response.destroy();resolve(null);return;
      }
      const chunks=[];
      let size=0;
      response.on('data',chunk=>{
        size+=chunk.length;
        if(size>8192){response.destroy();resolve(null)}
        else chunks.push(chunk);
      });
      response.on('error',()=>resolve(null));
      response.on('end',()=>{
        try{resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))}
        catch{resolve(null)}
      });
    });
    req.on('error',()=>resolve(null));
  });
}

// The Local service emits this exact marker with TTL 1. No UDP reply,
// auth, account selection or access decision ever depends on a beacon.
const marker=Buffer.from('MYSTICEGO_LOCAL_V1');
export function listenForLocal(signal,{interfaces=networkInterfaces,create=createSocket}={}){
  return new Promise((resolve,reject)=>{
    const entries=Object.values(interfaces()).flat().filter(iface=>
      iface&&!iface.internal&&privateIPv4(iface.address)&&iface.cidr);
    if(!entries.length||signal.aborted){reject(Error('No LAN'));return}
    const socket=create({type:'udp4',reuseAddr:true});
    const networks=new BlockList();
    let closed=false;
    const finish=found=>{
      if(closed)return;
      closed=true;
      signal.removeEventListener('abort',cancel);
      try{socket.close()}catch{}
      if(found)resolve(true);
      else reject(Error('Local beacon unavailable'));
    };
    const cancel=()=>finish(false);
    signal.addEventListener('abort',cancel,{once:true});
    socket.on('error',cancel);
    socket.on('message',(data,peer)=>{
      if(data.equals(marker)&&privateIPv4(peer.address)&&networks.check(peer.address))finish(true);
    });
    try{
      socket.bind(45210,'0.0.0.0',()=>{
        if(closed)return;
        let joined=false;
        for(const iface of entries){
          try{
            socket.addMembership('239.255.52.10',iface.address);
            networks.addSubnet(iface.address,Number(iface.cidr.split('/')[1]));
            joined=true;
          }catch{} // A disconnected or virtual interface must not mask another one.
        }
        if(!joined)cancel();
      });
    }catch{cancel()}
  });
}

export async function detectLocal({resolve=lookup,request=publicClub,listen=listenForLocal,timeout=4400}={}){
  const controller=new AbortController();
  const probe=async host=>{
    const data=await request(host,controller.signal);
    if(![data?.localId,data?.globalId].every(value=>typeof value==='string'&&uuid.test(value)&&value!=='00000000-0000-0000-0000-000000000000'))throw Error('Not a managed Local');
    return true;
  };
  let timer;
  try{
    const network=async()=>{
      const answer=await resolve(alias,{family:4});
      if(controller.signal.aborted||!privateIPv4(answer?.address))throw Error('Not a LAN address');
      return probe(answer.address);
    };
    return await Promise.race([
      Promise.any([probe('127.0.0.1'),network(),listen(controller.signal)]),
      new Promise(done=>{timer=setTimeout(()=>done(false),timeout)})
    ]);
  }catch{return false}
  finally{clearTimeout(timer);controller.abort()}
}

// A snapshot must never wait for DNS. Share a bounded refresh across renders.
export function localPresence(detect=detectLocal,now=Date.now){
  let pending=false,next=0,available=false;
  return ()=>{
    if(!pending&&now()>=next){
      pending=true;
      detect().then(value=>{available=value===true},()=>{available=false})
        .finally(()=>{next=now()+30000;pending=false});
    }
    return available;
  };
}
