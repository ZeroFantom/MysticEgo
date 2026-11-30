// Offline-only integration simulator. No network, tokens, subprocesses or real provider API.
import {appendJournal,watchdogSweep} from './lab-journal.mjs';
const id=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(v);
const faults=['none','create-before','create-after','inventory-partial','delete-before','delete-after'];
const own=(a,b)=>a.account===b.account&&a.run===b.run&&a.role===b.role;
class SimulatedTimeout extends Error{}
export class SimulatedProvider{
 #rows=new Map();#counter=0;
 constructor(seed=[]){
  for(const row of seed){if(!['id','account','run','role'].every(k=>id(row[k]))||this.#rows.has(row.id))throw Error('Invalid simulated seed');this.#rows.set(row.id,{id:row.id,account:row.account,run:row.run,role:row.role});}
 }
 create(owner,fault='none'){
  if(!['account','run','role'].every(k=>id(owner[k])))throw Error('Invalid simulation identity');
  if([...this.#rows.values()].some(row=>own(row,owner)))throw Error('Duplicate simulated role');
  if(fault==='create-before')throw new SimulatedTimeout();
  let key;do{key='sim-'+(++this.#counter)}while(this.#rows.has(key));
  const row={id:key,account:owner.account,run:owner.run,role:owner.role};this.#rows.set(key,row);
  if(fault==='create-after')throw new SimulatedTimeout();return {...row};
 }
 inventory(account,fault='none'){
  const rows=[...this.#rows.values()].filter(row=>row.account===account).map(row=>({...row}));
  return {account,complete:fault!=='inventory-partial',rows:fault==='inventory-partial'?rows.slice(0,1):rows};
 }
 remove(expected,fault='none'){
  const found=this.#rows.get(expected.id);if(!found||!own(found,expected))throw Error('Simulated ownership mismatch');
  if(fault==='delete-before')throw new SimulatedTimeout();this.#rows.delete(expected.id);
  if(fault==='delete-after')throw new SimulatedTimeout();
 }
}
// Single synchronous step. Durable intent + witness precede every simulated mutation.
// The provider is intentionally in-memory; process-loss of its own state is not modeled.
export function simulateStep({dir,anchor,provider,now,fault='none'}){
 if(Object.getPrototypeOf(provider??{})!==SimulatedProvider.prototype||!faults.includes(fault))throw Error('Only the simulation adapter is supported');
 let j=watchdogSweep(dir,anchor,now);
 const commit=event=>{appendJournal(dir,j.revision,{...event,at:now});j=watchdogSweep(dir,anchor,now);return j};
 const s=j.state;if(s.phase==='cleaned')return j;
 if(['planned','running'].includes(s.phase)){
  const pending=s.resources.find(r=>r.state==='intent');
  if(pending)return commit({type:'unknown',role:pending.role});
  const role=s.roles.find(role=>!s.resources.some(r=>r.role===role));if(!role)return j;
  commit({type:'intent',role});
  let row;try{row=provider.create({account:s.account,run:s.run,role},fault)}catch(e){if(!(e instanceof SimulatedTimeout))throw e;return commit({type:'unknown',role})}
  return commit({type:'created',...row});
 }
 if(['cleanup','cleanup-pending'].includes(s.phase)){
  const inventory=provider.inventory(s.account,fault);if(!inventory.complete)return j;
  commit({type:'inventory',...inventory});
  const resource=j.state.resources.find(r=>r.state==='present');if(!resource)return j;
  commit({type:'delete-intent',id:resource.id});
  try{provider.remove({id:resource.id,account:s.account,run:s.run,role:resource.role},fault)}catch(e){if(!(e instanceof SimulatedTimeout))throw e}
  // Only the next independent inventory may confirm absence.
 }
 return j;
}
