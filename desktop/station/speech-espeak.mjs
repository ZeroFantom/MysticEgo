// Main process only. Neither paths nor flags are derived from the renderer.
import {execFile} from 'node:child_process';
import {accessSync,constants,lstatSync} from 'node:fs';
import {posix,win32} from 'node:path';

const voices=new Map([['ru','ru'],['en','en'],['zh','cmn'],['ko','ko']]);
const maxBytes=8*1024*1024;
const unavailable=()=>Error('Локальный голос недоступен.');

function findExecutable(platform,stat,access){
  const paths=platform==='linux'?['/usr/bin/espeak-ng','/usr/local/bin/espeak-ng']:
    platform==='win32'?['C:\\Program Files\\eSpeak NG\\espeak-ng.exe','C:\\Program Files (x86)\\eSpeak NG\\espeak-ng.exe']:[];
  const path=platform==='win32'?win32:posix;
  for(const file of paths){
    try{
      // Check the whole installation chain, rejecting symlinks/junctions
      // and, on Linux, non-root ownership or writable installation trees.
      let current=file;
      while(current!==path.dirname(current)){
        const entry=stat(current);
        if(entry.isSymbolicLink()||!(current===file?entry.isFile():entry.isDirectory()))throw unavailable();
        if(platform==='linux'&&(entry.uid!==0||(entry.mode&0o022)!==0))throw unavailable();
        current=path.dirname(current);
      }
      access(file,constants.X_OK);
      return {file,cwd:path.dirname(file)};
    }catch{}
  }
  return null;
}

function wave(bytes){
  // eSpeak NG --stdout uses placeholder sizes because it cannot seek on a pipe.
  // Only accept its canonical 44-byte PCM header and whole mono 16-bit samples.
  if(!Buffer.isBuffer(bytes)||bytes.length<=44||bytes.length>maxBytes||bytes.length%2||
     bytes.toString('latin1',0,4)!=='RIFF'||bytes.toString('latin1',8,16)!=='WAVEfmt '||
     bytes.readUInt32LE(16)!==16||bytes.readUInt16LE(20)!==1||bytes.readUInt16LE(22)!==1||
     bytes.readUInt32LE(24)<8000||bytes.readUInt32LE(24)>48000||
     bytes.readUInt32LE(28)!==bytes.readUInt32LE(24)*2||
     bytes.readUInt16LE(32)!==2||bytes.readUInt16LE(34)!==16||
     bytes.toString('latin1',36,40)!=='data')throw unavailable();
  bytes.writeUInt32LE(bytes.length-8,4);
  bytes.writeUInt32LE(bytes.length-44,40);
  return {mime:'audio/wav',bytes:Uint8Array.from(bytes)};
}

export function createEspeak({platform=process.platform,stat=lstatSync,access=accessSync,run=execFile}={}){
  const find=()=>findExecutable(platform,stat,access);
  function available(language='en'){return voices.has(language)&&!!find()}
  async function speak(text,language,signal){
    signal.throwIfAborted();
    const voice=voices.get(language),installation=find();
    if(!installation||!voice||typeof text!=='string'||text.length>4096)throw unavailable();
    // Plain UTF-8 only. Remove tags, phoneme delimiters and embedded control
    // characters. Never enable SSML or supply the reply on the command line.
    const input=text.replace(/<\/?[a-z][^<>]*>/gi,' ').replace(/[\x00-\x1f\x7f-\x9f<>\[\]]/g,' ').replace(/\s+/gu,' ').trim();
    if(!input)throw unavailable();
    const args=['--stdin','-b','1','-v',voice,'-s','156','--stdout'];
    const options={cwd:installation.cwd,env:{},shell:false,windowsHide:true,encoding:'buffer',
      signal,timeout:15000,maxBuffer:maxBytes,killSignal:'SIGKILL'};
    const bytes=await new Promise((resolve,reject)=>{
      const child=run(installation.file,args,options,(error,output)=>error?reject(unavailable()):resolve(output));
      child.stdin.once('error',()=>{child.kill('SIGKILL');reject(unavailable())});
      child.stdin.end(input,'utf8');
    });
    signal.throwIfAborted();
    return wave(bytes);
  }
  return {available,speak};
}
