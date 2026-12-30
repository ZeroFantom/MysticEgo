import {useEffect,useState,type FormEvent} from 'react';
import {browserAuthRequest,useBrowserSession} from '../app/browserSession';
import type {Session} from '../app/context';

type Presence={mode:string;site:string;localId:string;globalId:string};

function Status({token,logout}:{token:string;logout:()=>void}){
 const [site,setSite]=useState('');
 const [message,setMessage]=useState('Проверяем регистрацию телефона и доступ к Local…');
 useEffect(()=>{
   const controller=new AbortController();
   let generation=0;
   let timer:ReturnType<typeof setTimeout>;
   const update=async()=>{
     const id=++generation;
     clearTimeout(timer);
     setSite('');
     if(document.hidden||!navigator.onLine){setMessage('Рабочая сессия приостановлена.');return}
     setMessage('Проверяем регистрацию телефона и доступ к Local…');
     try{
       const response=await fetch('/api/v1/mobile-workplace/status',{headers:{Authorization:'Bearer '+token},
         credentials:'same-origin',cache:'no-store',redirect:'error',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(5000)])});
       if(!response.ok)throw Error();
       const data:Presence=await response.json();
       const expectedLocal=new URLSearchParams(location.search).get('local');
       if(data.mode!=='agent-presence'||!expectedLocal||data.localId!==expectedLocal||!data.globalId||typeof data.site!=='string'||!data.site)throw Error();
       if(!controller.signal.aborted && id===generation){setSite(data.site);setMessage('Телефон зарегистрирован. Связь с Local подтверждена.')}
     }catch{if(!controller.signal.aborted && id===generation)setMessage('Связь с Local, регистрация телефона или доступ аккаунта не подтверждены.')}
     if(!controller.signal.aborted && id===generation)timer=setTimeout(()=>void update(),10000);
   };
   const refresh=()=>void update();
   refresh();
   window.addEventListener('online',refresh);window.addEventListener('offline',refresh);
   document.addEventListener('visibilitychange',refresh);
   return ()=>{controller.abort();generation++;clearTimeout(timer);window.removeEventListener('online',refresh);
     window.removeEventListener('offline',refresh);document.removeEventListener('visibilitychange',refresh)};
 },[token]);
 return <main className="panel"><h1>{site?'Agent · '+site:'Рабочее пространство'}</h1>
   <p role="status">{message}</p><button className="btn secondary" onClick={logout}>Выйти из рабочего аккаунта</button></main>
}

function WorkSignIn({onLogin}:{onLogin:(s:Session)=>void}){
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 async function login(event:FormEvent<HTMLFormElement>){
   event.preventDefault();
   if(busy)return;
   setError('');
   setBusy(true);
   const form=event.currentTarget;
   const credentials=new FormData(form);
   try{
     const response=await browserAuthRequest('login',{login:credentials.get('login'),password:credentials.get('password')});
     if(!response.ok)throw Error();
     const result=await response.json();
     if(typeof result.accessToken!=='string'||!result.accessToken||typeof result.user?.login!=='string')throw Error();
     form.reset();
     onLogin({url:location.origin,authUrl:location.origin,token:result.accessToken,username:result.user.login,browserSession:true});
   }catch{setError('Вход не выполнен. Проверьте рабочий аккаунт и доступность сервиса входа.');}
   finally{setBusy(false);}
 }
 return <main className="panel"><h1>Вход в рабочий аккаунт</h1>
   <form className="stack" onSubmit={login}>
     <label>Логин<input name="login" autoComplete="off" required/></label>
     <label>Пароль<input name="password" type="password" autoComplete="off" required/></label>
     {error&&<p role="alert">{error}</p>}
     <button className="btn primary" disabled={busy}>Войти</button>
   </form></main>;
}

export function MobileWorkplace(){
 const {session,setSession,logout,restoring}=useBrowserSession('mysticego.workplace.v1',{url:location.origin,authUrl:location.origin,token:''});
 if(restoring)return <p role="status">Восстанавливаем рабочую сессию…</p>;
 if(!session.token)return <WorkSignIn onLogin={setSession}/>;
 return <Status key={session.token} token={session.token} logout={logout}/>;
}
