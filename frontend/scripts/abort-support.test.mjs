import {test} from 'node:test';
import assert from 'node:assert/strict';
import {getEventListeners} from 'node:events';
import {readFile} from 'node:fs/promises';

test('normal browsers keep their own cancellation APIs', async()=>{
  const {any,timeout}=AbortSignal;
  await import('../abortSupport.ts?native');
  assert.equal(AbortSignal.any,any);
  assert.equal(AbortSignal.timeout,timeout);
});

test('older WebViews can combine, cancel and time out without leaking handlers',async t=>{
  const original=Object.getOwnPropertyDescriptors(AbortSignal);
  t.after(()=>{for(const key of ['any','timeout'])Object.defineProperty(AbortSignal,key,original[key])});
  delete AbortSignal.any;
  await import('../abortSupport.ts?missing-any');
  assert.equal(AbortSignal.timeout,original.timeout.value);
  const a=new AbortController(),b=new AbortController();
  const joined=AbortSignal.any([a.signal,b.signal,a.signal]);
  assert.equal(getEventListeners(a.signal,'abort').length,1);
  a.signal.dispatchEvent(new Event('abort'));
  assert.equal(joined.aborted,false);
  b.abort('owner changed');
  assert.equal(joined.reason,'owner changed');
  assert.equal(getEventListeners(a.signal,'abort').length,0);
  assert.equal(getEventListeners(b.signal,'abort').length,0);
  a.abort('too late');
  assert.equal(joined.reason,'owner changed');
  assert.equal(AbortSignal.any([a.signal,b.signal]).reason,'too late');
  assert.equal(AbortSignal.any([]).aborted,false);
  assert.throws(()=>AbortSignal.any([a.signal,{}]),TypeError);
  const installed=AbortSignal.any;
  delete AbortSignal.timeout;
  await import('../abortSupport.ts?missing-timeout');
  assert.equal(AbortSignal.any,installed);
  assert.throws(()=>AbortSignal.timeout(-1),RangeError);
  const manual=new AbortController();
  const deadline=AbortSignal.any([manual.signal,AbortSignal.timeout(0)]);
  assert.equal(deadline.aborted,false);
  await new Promise(resolve=>deadline.addEventListener('abort',resolve,{once:true}));
  assert.equal(deadline.reason.name,'TimeoutError');
  assert.equal(getEventListeners(manual.signal,'abort').length,0);
});

test('shared build, independent panels and Telegram start with the compatibility module',async()=>{
  for(const entry of ['main.tsx','telegram-mini/main.tsx',...['orchestra','global','local','agent','audit'].map(x=>'apps/'+x+'/src/main.tsx')]){
    const url=new URL('../'+entry,import.meta.url);
    const src=await readFile(url,'utf8');
    const first=/^import ['"]([^'"]+)['"]/.exec(src);
    assert.ok(first,entry);
    assert.equal(new URL(first[1]+'.ts',url).href,new URL('../abortSupport.ts',import.meta.url).href,entry);
  }
});
