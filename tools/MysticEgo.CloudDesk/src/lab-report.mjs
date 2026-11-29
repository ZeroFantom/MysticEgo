// Browser-safe, display-only report import. Imported data is not authenticated evidence.
import {presets} from './lab-presets.mjs';
export const MAX_REPORT_BYTES=1024*1024;
const faults=['create-before','create-after','inventory-partial','delete-before','delete-after'];
const insist=(ok)=>{if(!ok)throw Error('Несовместимый или противоречивый отчёт симуляции.')};
const integer=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const equal=(a,b)=>Array.isArray(a)&&a.length===b.length&&a.every((x,i)=>x===b[i]);
const states=['not-attempted','intent','unknown','created','present','absent','delete-intent'];
function checks(rows,names,status,key){
 insist(Array.isArray(rows)&&rows.length===names.length&&rows.every((r,i)=>r&&r[key]===names[i]&&r.status===status));
 return names.map(name=>({[key]:name,status}));
}
export function parseLabReport(raw){
 insist(typeof raw==='string'&&raw.length<=MAX_REPORT_BYTES&&new TextEncoder().encode(raw).length<=MAX_REPORT_BYTES);
 const input=JSON.parse(raw);
 insist(input?.schema===1&&input.mode==='simulation-only'&&input.normalPresets===presets.length&&input.serviceChecksExecuted===0&&input.realProviderCalls===0&&Array.isArray(input.scenarios)&&input.scenarios.length===presets.length+faults.length);
 const expected=new Set([...presets.map(p=>p.id+':normal'),...faults.map(f=>'smoke:'+f)]);
 const scenarios=input.scenarios.map(s=>{
  insist(s&&expected.delete(s.presetId+':'+s.scenario)&&s.mode==='simulation-only'&&s.realProviderCalls===0);
  const p=presets.find(p=>p.id===s.presetId),roles=p.nodes.map(n=>n.id);
  insist(s.plannedRoles===roles.length&&Array.isArray(s.roles)&&equal(s.roles.map(r=>r?.role),roles));
  insist(s.roles.every(r=>states.includes(r.state)&&(r.simulatedId===null||typeof r.simulatedId==='string'&&/^sim-[1-9][0-9]{0,8}$/.test(r.simulatedId))));
  const attempted=s.roles.filter(r=>r.state!=='not-attempted'),known=s.roles.filter(r=>r.simulatedId!==null),unresolved=attempted.filter(r=>r.state!=='absent');
  insist(new Set(known.map(r=>r.simulatedId)).size===known.length&&s.roles.every(r=>r.state==='not-attempted'?r.simulatedId===null:r.state==='absent'?r.simulatedId!==null:true));
  insist(s.attemptedRoles===attempted.length&&s.knownResourceIds===known.length&&s.unresolvedRoles===unresolved.length&&integer(s.remainingOwned,0,roles.length)&&s.remainingOwned<=unresolved.length);
  insist(['cleaned','cleanup-pending','cleanup','running','planned'].includes(s.phase)&&typeof s.foreignPreserved==='boolean'&&typeof s.absenceVerified==='boolean'&&typeof s.expectedOutcomeMet==='boolean');
  insist(s.absenceVerified===(s.phase==='cleaned'&&s.remainingOwned===0&&unresolved.length===0));
  insist(s.deadlineMs===900000&&integer(s.elapsedVirtualMs,0,900000)&&integer(s.revision,0,512)&&integer(s.anchoredRevision,0,s.revision));
  const createFault=s.scenario.startsWith('create-'),expectAttempts=createFault?1:roles.length;
  const faultObserved=s.scenario==='normal'?s.faultPhase===null&&s.faultRemaining===null:
   s.faultPhase==='cleanup'&&s.faultRemaining===(s.scenario==='create-before'?0:s.scenario==='create-after'?1:s.scenario==='delete-after'?roles.length-1:roles.length);
  const calculated=s.foreignPreserved&&attempted.length===expectAttempts&&s.anchoredRevision===s.revision&&faultObserved&&(s.scenario==='create-before'?s.phase==='cleanup-pending'&&unresolved.length===1&&!s.absenceVerified:s.absenceVerified);
  insist(s.expectedOutcomeMet===calculated);
  return {presetId:p.id,title:p.title,scenario:s.scenario,expectedOutcomeMet:calculated,phase:s.phase,plannedRoles:roles.length,attemptedRoles:attempted.length,knownResourceIds:known.length,remainingOwned:s.remainingOwned,unresolvedRoles:unresolved.length,foreignPreserved:s.foreignPreserved,absenceVerified:s.absenceVerified,elapsedVirtualMs:s.elapsedVirtualMs,revision:s.revision,anchoredRevision:s.anchoredRevision,
   roles:s.roles.map(r=>({role:r.role,state:r.state,simulatedId:r.simulatedId})),
   serviceChecks:checks(s.serviceChecks,p.checks,'not-run','name'),physicalChecks:checks(s.physicalChecks,p.physicalChecks??[],'not-run','name'),gates:checks(s.gates,p.gates??[],'not-verified','id')};
 });
 insist(expected.size===0);const passed=scenarios.filter(s=>s.expectedOutcomeMet).length;
 insist(input.passed===passed&&input.failed===scenarios.length-passed);
 return {mode:'simulation-only',trust:'unverified-import',passed,failed:scenarios.length-passed,scenarios,serviceChecksExecuted:0,realProviderCalls:0};
}
export function costReadiness(plan){
 const c=plan?.cost??{},keys=['vpsOneHour','ipv4','network','loadBalancer','traffic','other','total'];
 const missing=keys.filter(k=>typeof c[k]!=='number'||!Number.isFinite(c[k])||c[k]<0||(k==='vpsOneHour'&&c[k]===0));
 return {missing,estimated:c.estimate!==false,allowed:false};
}
