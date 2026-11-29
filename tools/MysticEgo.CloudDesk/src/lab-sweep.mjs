import {sweepJournal} from './lab-journal.mjs';
if(process.argv.length!==4||process.argv[2]!=='--simulation'){console.error('Usage: node lab-sweep.mjs --simulation <private-existing-journal-directory>');process.exitCode=2;}
else try{const j=sweepJournal(process.argv[3]);console.log(JSON.stringify({mode:'simulation-only',revision:j.revision,phase:j.state.phase,deadline:j.state.deadline,unresolved:j.state.resources.filter(r=>r.state!=='absent').length}));}
catch{console.error('Simulation journal sweep failed; inspect the existing journal. No provider operation performed.');process.exitCode=1;}
