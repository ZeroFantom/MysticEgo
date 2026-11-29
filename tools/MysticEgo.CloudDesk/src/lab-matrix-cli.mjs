import {runMatrix} from './lab-matrix.mjs';
if(process.argv.length!==3||process.argv[2]!=='--simulation'){
 console.error('Usage: node lab-matrix-cli.mjs --simulation');process.exitCode=2;
}else try{
 const report=runMatrix();console.log(JSON.stringify(report,null,2));if(report.failed)process.exitCode=1;
}catch{console.error('Simulation matrix failed; no provider operation performed.');process.exitCode=1;}
