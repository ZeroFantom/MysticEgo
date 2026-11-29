import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runScenario,runMatrix} from './lab-matrix.mjs';

test('full topology actually creates and reconciles all 24 simulated roles',()=>{
 const r=runScenario('full','normal');
 assert.equal(r.mode,'simulation-only');assert.equal(r.expectedOutcomeMet,true);
 assert.equal(r.plannedRoles,24);assert.equal(r.attemptedRoles,24);assert.equal(r.knownResourceIds,24);
 assert.equal(r.remainingOwned,0);assert.equal(r.foreignPreserved,true);assert.equal(r.phase,'cleaned');
 assert.equal(r.elapsedVirtualMs,744000);assert.equal(r.deadlineMs,900000);
 assert(r.serviceChecks.length>0&&r.serviceChecks.every(x=>x.status==='not-run'));
 assert(r.physicalChecks.length>0&&r.physicalChecks.every(x=>x.status==='not-run'));
 assert.equal(r.realProviderCalls,0);
});
test('lost create before and after commit distinguish unresolved from recovered',()=>{
 const before=runScenario('smoke','create-before');
 assert.equal(before.expectedOutcomeMet,true);assert.equal(before.phase,'cleanup-pending');
 assert.equal(before.attemptedRoles,1);assert.equal(before.unresolvedRoles,1);
 assert.equal(before.remainingOwned,0);assert.equal(before.absenceVerified,false);
 const after=runScenario('smoke','create-after');
 assert.equal(after.expectedOutcomeMet,true);assert.equal(after.phase,'cleaned');
 assert.equal(after.attemptedRoles,1);assert.equal(after.remainingOwned,0);assert.equal(after.absenceVerified,true);
});
test('incomplete inventory and ambiguous deletion do not cause premature completion',()=>{
 for(const name of ['inventory-partial','delete-before','delete-after']){
  const r=runScenario('smoke',name);
  assert.equal(r.expectedOutcomeMet,true,name);assert.equal(r.faultPhase,'cleanup',name);
  assert.equal(r.phase,'cleaned',name);assert.equal(r.foreignPreserved,true,name);
 }
});
test('matrix covers all preset IDs once plus five fault cases and never reports service readiness',()=>{
 const r=runMatrix();
 assert.equal(r.scenarios.length,22);assert.equal(r.normalPresets,17);
 assert.equal(r.scenarios.filter(x=>x.scenario==='normal'&&x.phase==='cleaned').length,17);
 assert.equal(r.scenarios.filter(x=>x.phase==='cleanup-pending').length,1);
 assert.equal(r.passed,22);assert.equal(r.failed,0);
 assert.equal(r.serviceChecksExecuted,0);assert.equal(r.realProviderCalls,0);
});
test('unrecognized scenarios and preset IDs are rejected',()=>{
 assert.throws(()=>runScenario('unknown','normal'),/preset/i);
 assert.throws(()=>runScenario('smoke','unknown'),/scenario/i);
});
