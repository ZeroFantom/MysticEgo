import test from 'node:test';
import assert from 'node:assert/strict';
import { ConsentLease } from './consent-lease.mjs';
import { UiAutomationService } from './service.mjs';

test('lease expires at boundary and revocation cannot extend it', () => {
  let now = 100;
  const lease = new ConsentLease(1000, () => now);
  assert.equal(lease.status().authorized, true);
  now = 1100;
  assert.equal(lease.active, false);
  assert.throws(() => lease.assertActive(), /expired/);
  const other = new ConsentLease(1000, () => now);
  other.revoke();
  assert.equal(other.status().revoked, true);
  assert.throws(() => other.assertActive(), /revoked/);
  assert.throws(() => new ConsentLease(30 * 60 * 1000 + 1));
});
test('queued work is rejected when lease expires while another action runs', async () => {
  let now = 100;
  let release;
  const page = {
    goto: async () => {}, url: () => 'https://example.test/', title: async () => 'Test',
    setDefaultTimeout: () => {}, isClosed: () => false,
    getByRole: () => ({ click: () => new Promise(resolve => { release = resolve; }) })
  };
  const browser = { newContext: async () => ({ route: async () => {}, newPage: async () => page }), close: async () => {} };
  const svc = new UiAutomationService({origins:['https://example.test'],apps:{}},{chromium:{launch:async()=>browser}});
  svc.lease = new ConsentLease(1000, () => now);
  const {sessionId} = await svc.run('ui_open',{kind:'web',target:'https://example.test/'});
  const inFlight = svc.run('ui_click',{sessionId,role:'button',name:'Test'});
  await new Promise(resolve => setImmediate(resolve));
  const queued = svc.run('ui_targets',{});
  assert.equal((await svc.run('ui_session_status',{})).pending,2);
  now = 1100;
  const rejection = assert.rejects(queued,/expired|stopped/);
  const activeRejection = assert.rejects(inFlight,/expired|stopped/);
  release();
  await activeRejection;
  await rejection;
  await svc.stop();
  assert.equal((await svc.run('ui_session_status',{})).consent.revoked,true);
});

test('revocation closes owned browser before waiting for a blocked action and denies late success', async () => {
  let started, release;
  const entered=new Promise(resolve=>{started=resolve;});
  let closes=0;
  const page={goto:async()=>{},url:()=> 'https://example.test/',title:async()=> 'Test',
    setDefaultTimeout:()=>{},isClosed:()=>false,getByRole:()=>({click:()=>new Promise(resolve=>{release=resolve;started();})})};
  const browser={newContext:async()=>({route:async()=>{},newPage:async()=>page}),
    close:async()=>{closes++;release?.();}};
  const svc=new UiAutomationService({origins:['https://example.test'],apps:{}},{chromium:{launch:async()=>browser}});
  svc.lease=new ConsentLease(10000);
  const {sessionId}=await svc.run('ui_open',{kind:'web',target:'https://example.test/'});
  const running=svc.run('ui_click',{sessionId,role:'button',name:'Test'});
  const rejected=assert.rejects(running,/expired|stopped/);
  await entered;
  svc.lease.revoke();
  await rejected;
  await svc.stop();
  assert.equal(closes,1);
  assert.throws(()=>{svc.lease=new ConsentLease(100);},/cannot be replaced/);
  await assert.rejects(svc.run('ui_targets',{}),/stopped/);
});

test('transport abort stops active executor; queued cancelled request never starts', async () => {
  let release,started;
  const entered=new Promise(resolve=>{started=resolve;});
  let clicks=0,closes=0;
  const page={goto:async()=>{},url:()=> 'https://example.test/',title:async()=> 'Test',
    setDefaultTimeout:()=>{},isClosed:()=>false,getByRole:()=>({click:()=>new Promise(resolve=>{clicks++;release=resolve;started();})})};
  const browser={newContext:async()=>({route:async()=>{},newPage:async()=>page}),close:async()=>{closes++;release?.();}};
  const svc=new UiAutomationService({origins:['https://example.test'],apps:{}},{chromium:{launch:async()=>browser}});
  const {sessionId}=await svc.run('ui_open',{kind:'web',target:'https://example.test/'});
  const a=new AbortController(),b=new AbortController();
  const running=svc.run('ui_click',{sessionId,role:'button',name:'Test'},a.signal);
  const r=assert.rejects(running,/stopped|cancelled/);
  await entered;
  const queued=svc.run('ui_click',{sessionId,role:'button',name:'Test'},b.signal);
  const q=assert.rejects(queued,/stopped|cancelled/);
  b.abort();
  assert.equal(closes,0);
  a.abort();
  await Promise.all([r,q]);await svc.stop();
  assert.equal(clicks,1);assert.equal(closes,1);
});

test('late browser launch after stop is closed and cannot establish a session', async () => {
  let launch,started;
  const entered=new Promise(resolve=>{started=resolve;});
  let closes=0,contexts=0;
  const browser={close:async()=>{closes++;},newContext:async()=>{contexts++;throw Error('must not open context');}};
  const svc=new UiAutomationService({origins:['https://example.test'],apps:{}},
    {chromium:{launch:()=>new Promise(resolve=>{launch=resolve;started();})}});
  const pending=svc.run('ui_open',{kind:'web',target:'https://example.test/'});
  const rejected=assert.rejects(pending,/stopped|cancelled/);
  await entered;
  const stopped=svc.stop();launch(browser);
  await rejected;await stopped;
  assert.equal(closes,1);assert.equal(contexts,0);
  assert.equal((await svc.run('ui_session_status',{})).active,false);
});
