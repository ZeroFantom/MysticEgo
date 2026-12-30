// Test the same main-process client used by AuditDesktop. Only the test
// transport maps the synthetic HTTPS origin to the local package on loopback.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {createPersonalChat} from '../../desktop/station/personal-chat.mjs';
import {json} from '../../desktop/control/center.mjs';

const {token,messages,clear}=JSON.parse(readFileSync(0,'utf8'));
const central='https://preview.invalid';
const gestures=[];
const chat=createPersonalChat({
  prepareReply:()=>avatar=>gestures.push(avatar),
  isAgent:false,generation:()=>1,authorized:async()=>({token,central}),
  json:(target,options)=>{
    const url=new URL(target);
    assert.equal(url.origin,central);
    return json('http://127.0.0.1:5500'+url.pathname,options);
  }
});
if(clear){
  assert.deepEqual((await chat.history(1)).map(m=>m.text),messages);
  assert.deepEqual(gestures,[]);
  assert.deepEqual(await chat.clear(1),[]);
  assert.deepEqual(await chat.history(1),[]);
}else{
  assert.deepEqual(await chat.history(1),[]);
  const pair=await chat.send(messages[0],1);
  assert.deepEqual(pair.map(m=>m.text),messages.slice(0,2));
  assert.deepEqual(await chat.history(1),pair);
  assert.deepEqual(gestures,[{motion:'wave',mood:'happy'}]);
}
