// Shared proposal format, not a recorder, executor, or grant.
// Only synthetic fixture references and stable semantic identifiers; never capture raw input text.
const adapters=new Set(['browser','electron','windows-uia','linux-accessibility']);
const actions=new Set(['click','fill-fixture','assert-visible','assert-hidden','wait-visible']);
const keys=(value,expected)=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&
 Object.keys(value).length===expected.length&&expected.every(k=>Object.hasOwn(value,k));
const identifier=value=>typeof value==='string'&&/^[a-zA-Z][a-zA-Z0-9_.-]{0,79}$/.test(value);
const fixture=value=>typeof value==='string'&&/^fixture\.[a-z][a-z0-9_.-]{0,63}$/.test(value);
const testId=value=>typeof value==='string'&&/^[a-zA-Z][a-zA-Z0-9_.-]{0,79}$/.test(value)&&
 !/(password|secret|token|otp|pin|credential|card|clipboard)/i.test(value);
function target(value,adapter){
 if(!keys(value,['kind','id'])||!testId(value.id))return false;
 return ['browser','electron'].includes(adapter)?value.kind==='test-id':value.kind==='automation-id';
}
export function validateScenarioProposal(value){
 const fail=reason=>({valid:false,reason});
 if(!keys(value,['schemaVersion','id','adapter','targetAlias','uiRevision','mode','steps'])||
  value.schemaVersion!==1||value.mode!=='synthetic-test'||!identifier(value.id)||
  !adapters.has(value.adapter)||!identifier(value.targetAlias)||!identifier(value.uiRevision)||
  !Array.isArray(value.steps)||value.steps.length<1||value.steps.length>100)return fail('invalid-scenario');
 let budget=0;
 for(const step of value.steps){
  if(!step||!actions.has(step.action))return fail('invalid-action');
  const fields=['action','target','timeoutMs'];
  if(step.action==='fill-fixture')fields.push('fixtureRef');
  if(!keys(step,fields)||!target(step.target,value.adapter)||!Number.isInteger(step.timeoutMs)||
   step.timeoutMs<100||step.timeoutMs>10000)return fail('invalid-step');
  if(step.action==='fill-fixture'&&!fixture(step.fixtureRef))return fail('invalid-fixture');
  budget+=step.timeoutMs;
  if(budget>120000)return fail('budget-exceeded');
 }
 return {valid:true,requiresReview:true,stepCount:value.steps.length,timeoutBudgetMs:budget};
}
