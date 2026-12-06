import {useEffect,useState} from 'react';
import {ApiError} from '@mysticego/sdk';
import {useApp} from '../app/context';
import {Badge} from '../components/primitives';

type Snapshot={id:string;state:'online'|'offline'|'unknown';seen:string|null;cursor:string};
const labels={online:'В сети',offline:'Нет связи',unknown:'Нет свежего отчёта'};

export function ManagedAgentPresence({id}:{id:string}){
  const {api}=useApp();
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
  const [message,setMessage]=useState('Подключение…');
  useEffect(()=>{
    const abort=new AbortController();
    let retry:ReturnType<typeof setTimeout>;
    let after='';
    async function read(){
      try {
        while(!abort.signal.aborted){
          const query=after?'?waitSeconds=15&after='+encodeURIComponent(after):'';
          const value=await api.request<Snapshot|undefined>('/managed/agents/'+id+'/status'+query,{signal:abort.signal,cache:'no-store'});
          if(abort.signal.aborted)return;
          if(value){after=value.cursor;setSnapshot(value);setMessage('')}
        }
      } catch(error){
        if(abort.signal.aborted)return;
        setSnapshot(null);
        if(error instanceof ApiError && [401,403,404].includes(error.status)){
          setMessage('Станция недоступна для этого аккаунта.');
          return;
        }
        after='';setMessage('Связь прервалась. Переподключение…');
        retry=setTimeout(()=>void read(),2500);
      }
    }
    void read();
    return ()=>{abort.abort();clearTimeout(retry)};
  },[api,id]);
  return <div role="status">{snapshot?<><Badge ok={snapshot.state==='online'} text={labels[snapshot.state]}/>
    {snapshot.seen&&<small> Последний отчёт · {new Date(snapshot.seen).toLocaleString('ru-RU')}</small>}</>:message}</div>;
}
