import test from 'node:test';
import assert from 'node:assert/strict';
import {pollDelay} from '../src/app/pollPolicy.ts';
test('normal cadence, exponential backoff and cap',()=>{
 assert.deepEqual([0,1,2,3,4,10].map(n=>pollDelay(5000,n)),[5000,10000,20000,40000,60000,60000]);
 assert.equal(pollDelay(4000,2),16000);
 assert.equal(pollDelay(120000,4),120000);
});
