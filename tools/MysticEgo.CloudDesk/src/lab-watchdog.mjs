// Explicit simulation only; an OS supervisor may run this independently of Electron.
import {initializeCheckpoint,watchdogSweep} from './lab-journal.mjs';
const [flag,mode,dir,anchor,...extra]=process.argv.slice(2);
if(flag!=='--simulation'||!['--init','--once','--watch'].includes(mode)||!dir||!anchor||extra.length){
 console.error('Usage: node lab-watchdog.mjs --simulation --init|--once|--watch <journal> <checkpoint>');process.exitCode=2;
}else{
 let timer,last='';
 function stop(){clearTimeout(timer);}
 process.once('SIGTERM',stop);process.once('SIGINT',stop);
 function tick(){
  try{
   const j=mode==='--init'?initializeCheckpoint(dir,anchor):watchdogSweep(dir,anchor);
   const report=JSON.stringify({mode:'simulation-only',revision:j.revision,anchoredRevision:j.anchoredRevision,phase:j.state.phase,deadline:j.state.deadline,unresolved:j.state.resources.filter(r=>r.state!=='absent').length});
   if(report!==last){console.log(report);last=report}
   if(mode==='--watch')timer=setTimeout(tick,5000);
  }catch{console.error('Watchdog halted: verify journal and checkpoint manually. No provider operation performed.');process.exitCode=1;}
 }
 tick();
}
