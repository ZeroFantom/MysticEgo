import test from 'node:test';
import assert from 'node:assert/strict';
import {validateScenarioProposal} from './scenario-contract.mjs';

const proposal=()=>({schemaVersion:1,id:'account-profile-check',adapter:'browser',targetAlias:'lab-orchestra',
 uiRevision:'r335',mode:'synthetic-test',steps:[
  {action:'fill-fixture',target:{kind:'test-id',id:'profile-display-name'},fixtureRef:'fixture.display-name',timeoutMs:1000},
  {action:'assert-visible',target:{kind:'test-id',id:'profile-summary'},timeoutMs:1000}
 ]});
test('synthetic semantic proposal always requires review',()=>{
 assert.deepEqual(validateScenarioProposal(proposal()),{valid:true,requiresReview:true,stepCount:2,timeoutBudgetMs:2000});
});
test('blocks arbitrary selectors, raw input, credentials and execution',()=>{
 for(const patch of [
  {action:'shell'}, {action:'native-key'}, {text:'raw secret'},
  {fixtureRef:'real-password'}, {target:{kind:'css',id:'body'}},
  {target:{kind:'test-id',id:'password'}}, {target:{kind:'test-id',id:'payment-card'}}, {target:{kind:'test-id',id:'darkidentity-card'}}, {target:{kind:'test-id',id:'a/b'}},
  {timeoutMs:10001}, {url:'https://remote.invalid'}
 ]){
  const p=proposal();Object.assign(p.steps[0],patch);
  assert.equal(validateScenarioProposal(p).valid,false);
 }
});
test('adapter binding, budget and unknown fields',()=>{
 const p=proposal();p.adapter='windows-uia';
 assert.equal(validateScenarioProposal(p).valid,false);
 p.steps.forEach(s=>s.target.kind='automation-id');
 assert.equal(validateScenarioProposal(p).valid,true);
 const big=proposal();big.steps=Array.from({length:13},()=>({...big.steps[0],timeoutMs:10000}));
 assert.equal(validateScenarioProposal(big).reason,'budget-exceeded');
 assert.equal(validateScenarioProposal({...proposal(),approved:true}).valid,false);
});
