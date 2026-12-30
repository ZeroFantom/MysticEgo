import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {randomUUID} from 'node:crypto';
import {setImmediate as tick} from 'node:timers/promises';
import {createMessageNotices} from './message-notices.mjs';

const owner=randomUUID(), peer=randomUUID(), other=randomUUID();
const privateText='PRIVATE-TEXT', token='PRIVATE-TOKEN';
const origin='https://orchestra.example.test:8443';
function message(overrides={}){
  return {id:randomUUID(),recipient:owner,kind:'message',read:false,at:'2026-12-17T12:52:00.001Z',
    senderId:peer,messageId:randomUUID(),text:privateText,...overrides};
}
function fixture(){
  const state={
    session:{id:owner,generation:3,central:origin,token,expiration:Date.now()+60000},
    background:true,locked:false,supported:true,valid:true,opened:0,requests:[],notices:[],logs:[]
  };
  class Notification extends EventEmitter{
    static isSupported(){return state.supported}
    constructor(options){super();this.options=options}
    show(){state.notices.push(this)}
    close(){this.closed=true;this.emit('close')}
  }
  state.client=createMessageNotices({
    session:()=>state.locked?null:state.session,
    background:()=>state.background,
    verify:async session=>{assert.equal(session.token,token);return state.valid},
    Notification,open:()=>state.opened++,log:line=>state.logs.push(line),
    request:async(url,options)=>{
      state.requests.push({url,...options});
      return state.response??Response.json(state.rows);
    }
  });
  state.poll=(...rows)=>{state.rows=rows;return state.client.poll()};
  return state;
}

test('loads a silent baseline and deduplicates both notification and message IDs in a minimized Audit',async()=>{
  const s=fixture(),old=message(),fresh=message();
  await s.poll(old);
  assert.equal(s.notices.length,0);
  assert.equal(s.requests[0].url,origin+'/api/v1/collective/notifications');
  assert.equal(s.requests[0].headers.Authorization,'Bearer '+token);
  assert.equal(s.requests[0].redirect,'error');
  assert.equal(s.requests[0].cache,'no-store');
  assert.equal(s.requests[0].credentials,'omit');
  assert.equal(s.requests[0].method,'GET');
  await s.poll(fresh,old);
  await s.poll(fresh,message({id:fresh.id}),message({messageId:fresh.messageId}));
  await s.poll();
  await s.poll(fresh);
  assert.equal(s.notices.length,1);
  const notice=s.notices[0];
  assert.match(notice.options.title,/AuditDesktop/);
  assert.match(s.logs.at(-1),/запрошен/);
  notice.emit('show');
  assert.match(s.logs.at(-1),/подтверждён/);
  notice.emit('click');
  await tick();
  assert.equal(s.opened,1);
  assert.match(s.logs.at(-1),/нажатие/);
  const local=JSON.stringify([notice.options,s.logs]);
  for(const secret of [privateText,token,owner,peer,origin,old.id,fresh.id,fresh.messageId])assert(!local.includes(secret));
});

test('rejects legacy, malformed, self, other-account, read and foreground events',async()=>{
  const s=fixture();
  await s.poll();
  const read=message({read:true}),visible=message();
  await s.poll(null,read,...[{recipient:other},{senderId:owner},{kind:'friend.request'},{at:'invalid'},
    {senderId:undefined},{senderId:'not-an-account'},{read:0},{messageId:null},{messageId:'bad'},{id:''},
    {messageId:'00000000-0000-0000-0000-000000000000'}].map(message));
  s.background=false;
  await s.poll(visible);
  s.background=true;
  await s.poll(visible,{...read,read:false});
  assert.equal(s.notices.length,0);
  await s.poll(message({senderId:other}));
  assert.equal(s.notices.length,1);
});

test('suppresses insecure origins, expired sessions, lock and stale requests including after account switch',async()=>{
  const s=fixture();
  const login=s.session;
  for(const session of [null,{...login,central:'http://orchestra.example.test'},{...login,central:'https://user@example.test'},
    {...login,central:origin+'/other'},{...login,expiration:1},{...login,id:''}]){
    s.session=session;
    await s.poll();
  }
  s.session=login;
  s.locked=true;
  await s.poll();
  assert.equal(s.requests.length,0);
  s.locked=false;
  await s.poll();
  const pending=Promise.withResolvers();
  s.response=pending.promise;
  const late=s.poll();
  await s.poll();
  assert.equal(s.requests.length,2);
  s.client.reset();
  assert(s.requests.at(-1).signal.aborted);
  s.session={...login,id:other,generation:4};
  s.response=null;
  await s.poll(message({recipient:other}));
  pending.resolve(Response.json([message()]));
  await late;
  assert.equal(s.notices.length,0);
  await s.poll(message({recipient:other}));
  assert.equal(s.notices.length,1);
});

test('revocation while showing or clicking, screen lock and logout all invalidate pending notices',async()=>{
  const s=fixture();
  await s.poll();
  s.valid=false;
  await s.poll(message());
  assert.equal(s.notices.length,0);
  s.valid=true;
  await s.poll();
  await s.poll(message());
  const notice=s.notices.at(-1);
  const pending=Promise.withResolvers();
  s.valid=pending.promise;
  notice.emit('click');
  s.client.reset();
  pending.resolve(true);
  await tick();
  assert(notice.closed);
  assert.equal(s.opened,0);
  s.valid=true;
  await s.poll();
  await s.poll(message());
  s.locked=true;
  s.notices.at(-1).emit('click');
  await tick();
  assert.equal(s.opened,0);
});

test('authentication errors close notices, unavailable services never reveal their error or server text',async()=>{
  const s=fixture();
  await s.poll();
  await s.poll(message());
  s.response=new Response(privateText,{status:401});
  await s.poll();
  assert(s.notices.at(-1).closed);
  s.response=Response.json({error:privateText});
  await s.poll();
  s.response=null;
  await s.poll();
  s.supported=false;
  await s.poll(message());
  assert.equal(s.notices.length,1);
  s.supported=true;
  await s.poll(message());
  s.notices.at(-1).emit('failed',{},privateText);
  assert.match(s.logs.at(-1),/ошибка/);
  assert(!s.logs.join(' ').includes(privateText));
});

test('after temporary outages, only previously unseen messages trigger a single grouped notice',async()=>{
  const s=fixture();
  const old=message(),fresh=message(),otherContact=message({senderId:other});
  await s.poll(old);
  s.client.pause();
  s.response=new Response(privateText,{status:503});
  await s.poll();
  s.response=null;
  s.valid=Promise.reject(Error(privateText));
  await s.poll(fresh,otherContact,old);
  assert.equal(s.notices.length,0);
  s.valid=true;
  await s.poll(otherContact,fresh,old);
  await s.poll(fresh,old,otherContact);
  assert.equal(s.notices.length,1);
  assert(!s.logs.join(' ').includes(privateText));
});

test('restore, lock and an account change during the last session check suppress the late notification',async()=>{
  for(const transition of ['restore','lock','account']){
    const s=fixture();
    await s.poll();
    const pending=Promise.withResolvers();
    s.valid=pending.promise;
    const delivery=s.poll(message());
    await tick();
    if(transition==='restore')s.background=false;
    if(transition==='lock')s.locked=true;
    if(transition==='account')s.session={...s.session,generation:4,id:other};
    pending.resolve(true);
    await delivery;
    assert.equal(s.notices.length,0);
  }
});
