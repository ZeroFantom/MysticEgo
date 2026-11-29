import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runMatrix} from './lab-matrix.mjs';
import {parseLabReport,costReadiness,MAX_REPORT_BYTES} from './lab-report.mjs';
const report=runMatrix();
const parse=value=>parseLabReport(JSON.stringify(value));
test('real matrix output imports with explicit unresolved case and unverified service checks',()=>{
 const r=parse(report);assert.equal(r.passed,22);assert.equal(r.failed,0);assert.equal(r.scenarios.length,22);
 assert.equal(r.scenarios.filter(x=>x.phase==='cleanup-pending').length,1);
 assert(r.scenarios.every(x=>x.serviceChecks.every(c=>c.status==='not-run')));
 assert.equal(r.trust,'unverified-import');assert.equal(r.realProviderCalls,0);
});
test('rejects altered totals, duplicated or omitted scenarios and mismatched roles',()=>{
 for(const alter of [r=>r.passed--,r=>r.scenarios.pop(),r=>r.scenarios[1]=r.scenarios[0],r=>r.scenarios[0].roles[0].role='unknown',r=>r.scenarios[0].remainingOwned=1]){
  const r=structuredClone(report);alter(r);assert.throws(()=>parse(r));
 }
});
test('rejects reported real execution, service success and malformed or oversized JSON',()=>{
 for(const alter of [r=>r.realProviderCalls=1,r=>r.scenarios[0].realProviderCalls=1,r=>r.scenarios[0].serviceChecks[0].status='passed',r=>r.scenarios[0].physicalChecks[0].status='passed']){
  const r=structuredClone(report);alter(r);assert.throws(()=>parse(r));
 }
 assert.throws(()=>parseLabReport('{'));assert.throws(()=>parseLabReport(' '.repeat(MAX_REPORT_BYTES+1)));
});
test('cost readiness never turns an incomplete or even numeric preview into approval',()=>{
 const unknown=costReadiness({cost:{vpsOneHour:10,estimate:true,total:null,ipv4:null,network:null,loadBalancer:null,traffic:null,other:null}});
 assert.equal(unknown.allowed,false);assert(unknown.missing.includes('ipv4'));assert(unknown.missing.includes('total'));assert(unknown.estimated);
 const numeric=costReadiness({cost:{vpsOneHour:10,estimate:false,total:10,ipv4:0,network:0,loadBalancer:0,traffic:0,other:0}});
 assert.equal(numeric.allowed,false);assert.equal(numeric.missing.length,0);
 assert.equal(costReadiness({cost:{total:-1,ipv4:'0'}}).missing.includes('total'),true);
});
