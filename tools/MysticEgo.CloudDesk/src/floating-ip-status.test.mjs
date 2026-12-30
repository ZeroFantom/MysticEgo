import {test} from 'node:test';
import assert from 'node:assert/strict';
import {floatingIpStatus} from './floating-ip-status.mjs';

const profile=(total,unbound)=>({data:{floatingIps:{total,unbound}},error:'',at:10});
test('floating IP charge reminder remains visible even with no servers',()=>{
  const state=floatingIpStatus(profile(3,1),20);
  assert.equal(state.warning,true);
  assert.match(state.message,/всего 3.*без привязки 1/);
  assert.match(state.message,/списания/i);
});
test('confirmed zero is distinct from an unknown count and from all bound',()=>{
  const none=floatingIpStatus(profile(0,0),20), bound=floatingIpStatus(profile(2,0),20);
  assert.equal(none.warning,false);assert.equal(bound.warning,false);
  assert.match(none.message,/всего 0.*без привязки 0/);
  assert.match(bound.message,/всего 2.*без привязки 0/);
});
test('unavailable, stale, inconsistent and untrusted data never show a false zero or private details',()=>{
  for(const poll of [{},profile(null,null),profile(2,undefined),profile(1,2),profile(3,-1),profile(3,'0'),
    {...profile(0,0),error:'fixture-error'}, {...profile(0,0),at:1}]){
    const state=floatingIpStatus(poll,poll.at===1?50000:20);
    assert.equal(state.warning,true);assert.match(state.message,/не удалось/i);
    assert.doesNotMatch(state.message,/без привязки 0|fixture-error/);
  }
});
