// Deterministic offline matrix. No catalog, network, credentials, deployment, or real test execution.
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {presets} from './lab-presets.mjs';
import {createJournal,initializeCheckpoint} from './lab-journal.mjs';
import {SimulatedProvider,simulateStep} from './lab-executor.mjs';

const faults=['create-before','create-after','inventory-partial','delete-before','delete-after'];
export function runScenario(presetId,scenario='normal'){
 const preset=presets.find(p=>p.id===presetId);if(!preset)throw Error('Unknown preset');
 if(scenario!=='normal'&&!faults.includes(scenario))throw Error('Unknown scenario');
 const root=mkdtempSync(join(tmpdir(),'mystic-lab-matrix-'));
 try{
  const dir=join(root,'journal'),anchor=join(root,'anchor');
  mkdirSync(dir,{mode:0o700});mkdirSync(anchor,{mode:0o700});
  const account='simulation-account',run='simulation-'+presetId;
  const roles=preset.nodes.map(n=>n.id);
  const foreign={id:'foreign-1',account,run:'another-run',role:roles[0]};
  const provider=new SimulatedProvider([foreign]);
  createJournal(dir,run,account,roles);initializeCheckpoint(dir,anchor);
  let now=1000,j,faultPhase=null,faultRemaining=null;
  const step=(at,fault='none')=>{now=at;j=simulateStep({dir,anchor,provider,now,fault});return j};
  const createFault=scenario.startsWith('create-');
  for(let i=0;i<(createFault?1:roles.length);i++)step(1000+i*1000,createFault?scenario:'none');
  if(createFault){faultPhase=j.state.phase;faultRemaining=provider.inventory(account).rows.filter(x=>x.run===run).length;}
  else if(scenario!=='normal'){
   step(721000,scenario);faultPhase=j.state.phase;faultRemaining=provider.inventory(account).rows.filter(x=>x.run===run).length;
  }
  // A failure may stop creation immediately, but unknown outcomes remain unresolved.
  let at=createFault?2000:scenario==='normal'?721000:722000;
  for(let i=0;i<=roles.length+2&&j.state.phase!=='cleaned';i++,at+=1000)step(at);
  if(j.state.phase!=='cleaned')step(901000);
  const rows=provider.inventory(account).rows;
  const remainingOwned=rows.filter(x=>x.run===run).length;
  const foreignPreserved=rows.some(x=>x.id===foreign.id&&x.run===foreign.run&&x.account===foreign.account&&x.role===foreign.role);
  const state=j.state,unresolvedRoles=state.resources.filter(r=>r.state!=='absent').length;
  const expectedUnresolved=scenario==='create-before',expectedAttempts=createFault?1:roles.length;
  const faultObserved=scenario==='normal'||(scenario==='create-before'?faultPhase==='cleanup'&&faultRemaining===0:scenario==='create-after'?faultPhase==='cleanup'&&faultRemaining===1:scenario==='delete-after'?faultPhase==='cleanup'&&faultRemaining===roles.length-1:faultPhase==='cleanup'&&faultRemaining===roles.length);
  const absenceVerified=state.phase==='cleaned'&&remainingOwned===0&&unresolvedRoles===0;
  const expectedOutcomeMet=foreignPreserved&&state.resources.length===expectedAttempts&&j.anchoredRevision===j.revision&&state.deadline===901000&&faultObserved&&
   (expectedUnresolved?state.phase==='cleanup-pending'&&unresolvedRoles===1&&!absenceVerified:absenceVerified);
  return {mode:'simulation-only',presetId,scenario,expectedOutcomeMet,phase:state.phase,faultPhase,faultRemaining,plannedRoles:roles.length,
   attemptedRoles:state.resources.length,knownResourceIds:state.resources.filter(r=>r.id!==null).length,remainingOwned,unresolvedRoles,foreignPreserved,absenceVerified,
   elapsedVirtualMs:now-1000,deadlineMs:state.deadline-1000,revision:j.revision,anchoredRevision:j.anchoredRevision,
   roles:roles.map(role=>{const r=state.resources.find(x=>x.role===role);return {role,state:r?.state??'not-attempted',simulatedId:r?.id??null}}),
   serviceChecks:preset.checks.map(name=>({name,status:'not-run'})),physicalChecks:(preset.physicalChecks??[]).map(name=>({name,status:'not-run'})),
   gates:(preset.gates??[]).map(id=>({id,status:'not-verified'})),realProviderCalls:0};
 }finally{rmSync(root,{recursive:true,force:true})}
}
export function runMatrix(){
 const scenarios=[...presets.map(p=>runScenario(p.id)),...faults.map(f=>runScenario('smoke',f))];
 const passed=scenarios.filter(s=>s.expectedOutcomeMet).length;
 return {schema:1,mode:'simulation-only',normalPresets:presets.length,passed,failed:scenarios.length-passed,
  serviceChecksExecuted:0,realProviderCalls:0,scenarios};
}
