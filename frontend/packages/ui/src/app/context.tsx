import {createContext,useContext,useEffect,useRef,useState} from 'react';
import {ApiError,NodeApi,type NodeMode} from '@mysticego/sdk';
import {pollDelay} from './pollPolicy';

export type Session={url:string;token:string;authUrl:string;refreshToken?:string;browserSession?:boolean;username?:string};
export type AccountProfile={id:string;displayName:string;bio:string;statusText?:string;avatarUrl:string;backgroundUrl:string;coverUrl:string;accent:string;discoverable:boolean};
export type Personality={version:string;resultVersion?:string;completed:boolean;completedAt?:string;questions?:{id:string;axis:string;text:string}[];axes:{id:string;label:string;question:string;value:number|null}[]};
export type GameAttribute={id:string;label:string;group:'mind'|'social'|'body';value:number|null;locked:boolean;base:number|null;allocated:number;grade?:string;hint:string};
export type PersonalAccount={
  profile:AccountProfile;
  world?:import('../components/WorldJourney').WorldRead|null;
  game:{id:string;nickname:string;rank:string;level:number;state:string;created:string;expiresAt?:string;immortal:boolean;ageHours:number};
  stats:GameAttribute[];
  personality:Personality;
  progress?:{experience:number;inLevel:number;toNext:number;percent:number;concealed:number;availablePoints:number;spentPoints:number;earnedPoints:number;
    resources:{id:string;title:string;current:number|null;maximum:number|null;formula:string;locked:boolean}[];
    traits:{id:string;title:string;value?:number;unit:string;formula:string;locked:boolean}[]};
};
export const CTX=createContext<{
  api:NodeApi;mode:NodeMode;session:Session;setSession:(x:Session)=>void;
  personal:PersonalAccount|null;profileError:string;reloadProfile:()=>void;portal:boolean;preferenceScope:string;
}|null>(null);
export function useApp(){
  const value=useContext(CTX);
  if(!value)throw new Error('Не удалось получить контекст приложения');
  return value;
}
export function useRemote<T>(load:()=>Promise<T>,deps:unknown[]=[],interval=0,keepWhileRefreshing=false,pollWhileHidden=false){
  const [value,setValue]=useState<T|null>(null);
  const [error,setError]=useState('');
  const [loading,setLoading]=useState(true);
  const [tick,setTick]=useState(0);
  const [lastSuccess,setLastSuccess]=useState<number|null>(null);
  const activeDeps=useRef<unknown[]>([]);
  const query=useRef(load);
  query.current=load;
  useEffect(()=>{
    let alive=true;
    let running=false;
    const sameQuery=deps.length===activeDeps.current.length&&deps.every((value,index)=>Object.is(value,activeDeps.current[index]));
    activeDeps.current=deps;
    if(!keepWhileRefreshing||!sameQuery){setValue(null);setLastSuccess(null);}
    setLoading(true);
    setError('');
    let failures=0,timer:number|undefined;
    function schedule(){
      if(alive&&interval>0)timer=window.setTimeout(()=>{
        if(pollWhileHidden||document.visibilityState==='visible')void update();else schedule();
      },pollDelay(interval,failures));
    }
    async function update(){
      if(running||!alive)return;
      running=true;
      try{
        const result=await query.current();
        if(alive){failures=0;setValue(result);setLastSuccess(Date.now());setError('')}
      }catch(error){if(alive){
        const status=error instanceof ApiError?error.status:undefined;
        failures++;
        if(status===401||status===403){setValue(null);setLastSuccess(null)}
        setError(error instanceof Error?error.message:String(error));
      }}
      finally{running=false;if(alive){setLoading(false);schedule()}}
    }
    void update();
    return()=>{alive=false;window.clearTimeout(timer)};
  },[tick,interval,pollWhileHidden,...deps]);
  return {value,error,loading,lastSuccess,stale:!!error&&lastSuccess!==null,reload:()=>setTick(v=>v+1)};
}
